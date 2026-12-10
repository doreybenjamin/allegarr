import { audit } from '../auth/audit.js';
import { decryptSecret, encryptSecret } from '../auth/crypto.js';
import { ArrError } from '../arr/http.js';
import { checkApiKey, InstanceError, normalizeBaseUrl } from '../arr/instances.js';
import { envFor } from '../env-credentials.js';
import type { Db } from '../db/index.js';
import { createPlexClient } from '../plex/client.js';
import { createProwlarrClient } from '../prowlarr/client.js';
import { createQbitClient } from '../qbit/client.js';
import { createTautulliClient } from '../tautulli/client.js';
import { SonderError } from '../sonder/errors.js';
import { tmdbVersion } from '../sonder/tmdb.js';
import { createTraktClient } from '../trakt/client.js';
import type { ConnectionTestResponse, IntegrationService, IntegrationView } from '../../shared/types.js';

// The connections to qBittorrent and Prowlarr: same rules as the ones to Radarr and Sonarr. The secret (a password for
// qBittorrent, a key for Prowlarr) is stored encrypted, never returned, and never sent to an address it was not saved for.

export const INTEGRATIONS: IntegrationService[] = ['qbittorrent', 'prowlarr', 'tautulli', 'plex', 'trakt', 'tmdb'];
const NAME: Record<IntegrationService, string> = {
  qbittorrent: 'qBittorrent',
  prowlarr: 'Prowlarr',
  tautulli: 'Tautulli',
  plex: 'Plex',
  trakt: 'Trakt',
  tmdb: 'TMDB',
};
const needsUsername = (service: IntegrationService) => service === 'qbittorrent' || service === 'trakt';
const typedAsPassword = (service: IntegrationService) => service === 'qbittorrent' || service === 'trakt';

interface Row {
  service: IntegrationService;
  base_url: string;
  username: string | null;
  encrypted_secret: string;
  enabled: number;
  last_tested_at: string | null;
  last_test_ok: number | null;
  last_test_error: string | null;
  version: string | null;
}

export interface IntegrationCredentials {
  url: string;
  /** Empty for a service that signs in with a key. */
  username: string;
  secret: string;
}

export interface IntegrationOptions {
  now?: Date;
  fetchImpl?: typeof fetch;
}

const getRow = (db: Db, service: IntegrationService) => db.prepare('SELECT * FROM integrations WHERE service = ?').get(service) as Row | undefined;

const toPublic = (row: Row): IntegrationView => ({
  service: row.service,
  baseUrl: row.base_url,
  username: row.username,
  enabled: row.enabled === 1,
  hasSecret: true,
  lastTestedAt: row.last_tested_at,
  lastTestOk: row.last_test_ok === null ? null : row.last_test_ok === 1,
  lastTestError: row.last_test_error,
  version: row.version,
});

const secretNoun = (service: IntegrationService) => (service === 'qbittorrent' ? 'The password' : service === 'trakt' ? 'The client secret' : 'The API key');
const secretRequired = (service: IntegrationService, why = '') => new InstanceError('API_KEY_REQUIRED', `${secretNoun(service)} is required${why}.`);

/** A typed secret, or undefined when nothing was typed. A password is kept as typed; a key must fit in a header. */
function typedSecret(service: IntegrationService, raw: string | undefined): string | undefined {
  if (typedAsPassword(service)) return raw ? raw : undefined;
  const key = raw?.trim();
  return key ? checkApiKey(key) : undefined;
}

function typedUsername(service: IntegrationService, raw: string | undefined): string | null {
  if (!needsUsername(service)) return null;
  const username = raw?.trim();
  if (!username) throw new InstanceError('USERNAME_REQUIRED', service === 'trakt' ? 'The client ID is required.' : 'The username is required.');
  return username;
}

/** Where a secret lives: it decrypts only for this service and the address it was saved for. */
export const integrationSecretContext = (service: IntegrationService, baseUrl: string) => `integrations:${service}:${baseUrl}`;

function decrypt(row: Row, key: Buffer): string {
  try {
    return decryptSecret(row.encrypted_secret, key, integrationSecretContext(row.service, row.base_url));
  } catch {
    throw new InstanceError('DECRYPT_FAILED', `The encryption key changed: re-enter ${needsUsername(row.service) ? 'the password' : 'the API key'} for ${NAME[row.service]}.`);
  }
}

function envView(service: IntegrationService, fromEnv: { baseUrl: string; username: string }): IntegrationView {
  return {
    service,
    baseUrl: fromEnv.baseUrl,
    username: fromEnv.username || null,
    enabled: true,
    hasSecret: true,
    definedByEnv: true,
    lastTestedAt: null,
    lastTestOk: null,
    lastTestError: null,
    version: null,
  };
}

export function listIntegrations(db: Db): IntegrationView[] {
  const rows = (db.prepare('SELECT * FROM integrations ORDER BY service').all() as Row[]).map(toPublic);
  for (const service of INTEGRATIONS) {
    const fromEnv = envFor(db).integrations[service];
    if (!fromEnv) continue;
    const view = envView(service, fromEnv);
    const index = rows.findIndex((row) => row.service === service);
    if (index >= 0) rows[index] = view;
    else rows.push(view);
  }
  return rows;
}

/** The credentials of an enabled integration; null when it is absent or switched off. An environment value wins. */
export function readIntegration(db: Db, key: Buffer, service: IntegrationService): IntegrationCredentials | null {
  const fromEnv = envFor(db).integrations[service];
  if (fromEnv) return { url: fromEnv.baseUrl, username: fromEnv.username, secret: fromEnv.secret };
  const row = getRow(db, service);
  if (!row || row.enabled !== 1) return null;
  return { url: row.base_url, username: row.username ?? '', secret: decrypt(row, key) };
}

export function upsertIntegration(
  db: Db,
  key: Buffer,
  input: { service: IntegrationService; baseUrl: string; username?: string | undefined; secret?: string | undefined; enabled?: boolean | undefined },
  options: IntegrationOptions = {},
): IntegrationView {
  if (envFor(db).integrations[input.service]) throw new InstanceError('ENV_DEFINED', 'This connection is defined by the environment and cannot be changed here.');
  const { now = new Date() } = options;
  const { service } = input;
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  const username = typedUsername(service, input.username);
  const secret = typedSecret(service, input.secret);
  const existing = getRow(db, service);
  if (!existing && !secret) throw secretRequired(service);

  const urlChanged = !!existing && existing.base_url !== baseUrl;
  // The saved secret is never sent to an address it was not saved for.
  if (urlChanged && !secret) throw secretRequired(service, ' when the address changes');
  const secretChanged = !!existing && !!secret;
  const enabled = input.enabled ?? (existing ? existing.enabled === 1 : true);

  db.transaction(() => {
    if (!existing) {
      db.prepare('INSERT INTO integrations (service, base_url, username, encrypted_secret, enabled, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        service,
        baseUrl,
        username,
        encryptSecret(secret!, key, integrationSecretContext(service, baseUrl)),
        enabled ? 1 : 0,
        now.toISOString(),
      );
    } else {
      const resetTest = urlChanged || secretChanged || existing.username !== username;
      db.prepare(
        `UPDATE integrations SET base_url = ?, username = ?, encrypted_secret = ?, enabled = ?, updated_at = ?${
          resetTest ? ', last_tested_at = NULL, last_test_ok = NULL, last_test_error = NULL, version = NULL' : ''
        } WHERE service = ?`,
      ).run(baseUrl, username, secret ? encryptSecret(secret, key, integrationSecretContext(service, baseUrl)) : existing.encrypted_secret, enabled ? 1 : 0, now.toISOString(), service);
    }
    audit(db, 'connection_updated', { service, created: existing ? 0 : 1, urlChanged: urlChanged ? 1 : 0, keyChanged: secretChanged ? 1 : 0, enabled: enabled ? 1 : 0 }, now);
  })();

  return toPublic(getRow(db, service)!);
}

/** Asks the service for its version: for qBittorrent that signs in first, which is the test. */
function readVersion(service: IntegrationService, cfg: IntegrationCredentials, fetchImpl?: typeof fetch): Promise<string | null> {
  if (service === 'qbittorrent') return createQbitClient({ url: cfg.url, username: cfg.username, password: cfg.secret }, fetchImpl).version();
  if (service === 'prowlarr') return createProwlarrClient({ url: cfg.url, apiKey: cfg.secret }, fetchImpl).version();
  if (service === 'tautulli') return createTautulliClient({ url: cfg.url, apiKey: cfg.secret }, fetchImpl).version();
  if (service === 'plex') return createPlexClient({ url: cfg.url, token: cfg.secret }, fetchImpl).version();
  if (service === 'tmdb') return tmdbVersion(cfg, fetchImpl);
  return createTraktClient(cfg.username, cfg.secret, fetchImpl).testClient();
}

/**
 * With `override`, tests the typed values and saves nothing. Without, tests the saved values and saves the result.
 * Expected failures come back as `{ ok: false }`; only unusable input or a missing integration throws.
 */
export async function testIntegration(
  db: Db,
  key: Buffer,
  service: IntegrationService,
  override?: { baseUrl: string; username?: string | undefined; secret?: string | undefined },
  options: IntegrationOptions = {},
): Promise<ConnectionTestResponse> {
  const { now = new Date(), fetchImpl } = options;
  const fromEnv = envFor(db).integrations[service];
  let cfg: IntegrationCredentials;
  // What the saved result may be stamped on: the row as read, in case it changes during the request.
  let tested: Row | undefined;
  if (override) {
    const url = normalizeBaseUrl(override.baseUrl);
    const typed = typedSecret(service, override.secret);
    if (typed) {
      cfg = { url, username: typedUsername(service, override.username) ?? '', secret: typed };
    } else if (fromEnv && fromEnv.baseUrl === url) {
      cfg = { url, username: fromEnv.username, secret: fromEnv.secret };
    } else {
      const row = getRow(db, service);
      if (!row || row.base_url !== url) throw secretRequired(service);
      cfg = { url, username: typedUsername(service, override.username) ?? row.username ?? '', secret: decrypt(row, key) };
    }
  } else if (fromEnv) {
    cfg = { url: fromEnv.baseUrl, username: fromEnv.username, secret: fromEnv.secret };
  } else {
    tested = getRow(db, service);
    if (!tested) throw new InstanceError('NOT_CONFIGURED', `${NAME[service]} is not configured.`);
    cfg = { url: tested.base_url, username: tested.username ?? '', secret: decrypt(tested, key) };
  }

  let result: ConnectionTestResponse;
  try {
    result = { ok: true, version: await readVersion(service, cfg, fetchImpl), error: null };
  } catch (e) {
    result = { ok: false, version: null, error: e instanceof ArrError || e instanceof SonderError ? e.message : 'Test failed' };
  }

  if (tested) {
    // No effect if the address or the secret changed during the request.
    db.prepare(
      `UPDATE integrations SET last_tested_at = ?, last_test_ok = ?, last_test_error = ?, version = COALESCE(?, version)
       WHERE service = ? AND base_url = ? AND encrypted_secret = ?`,
    ).run(now.toISOString(), result.ok ? 1 : 0, result.error, result.version, service, tested.base_url, tested.encrypted_secret);
  }
  return result;
}
