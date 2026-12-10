import { BlockList, isIP } from 'node:net';
import type { Db } from '../db/index.js';
import { audit } from '../auth/audit.js';
import { decryptSecret, encryptSecret } from '../auth/crypto.js';
import { envFor } from '../env-credentials.js';
import { trackContacts } from './health.js';
import { ArrError, fetchSystemStatus } from './http.js';
import { createRadarrConnector } from './radarr.js';
import { createSonarrConnector } from './sonarr.js';
import type { ConnectorProvider, Service } from './types.js';

export type InstanceErrorCode =
  | 'INVALID_URL'
  | 'INVALID_PUBLIC_URL'
  | 'API_KEY_REQUIRED'
  | 'REPLACEMENT_RUNNING'
  | 'NOT_CONFIGURED'
  | 'DECRYPT_FAILED'
  | 'INVALID_API_KEY'
  | 'USERNAME_REQUIRED'
  | 'ENV_DEFINED';

/** Expected failure of a connection operation. Messages are safe to show: they never carry the key. */
export class InstanceError extends Error {
  constructor(
    readonly code: InstanceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'InstanceError';
  }
}

export interface PublicArrInstance {
  service: Service;
  baseUrl: string;
  /** Where the browser reaches the service, when not at `baseUrl`. Only for links. */
  publicUrl: string | null;
  enabled: boolean;
  hasApiKey: true;
  /** Set when the address and the key come from the environment: the form cannot change them. */
  definedByEnv?: true;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
  version: string | null;
}

export interface InstanceOptions {
  now?: Date;
  /** Wired to the replacer once it exists. */
  isReplacementRunning?: (service: Service) => boolean;
  fetchImpl?: typeof fetch;
}

interface Row {
  service: Service;
  base_url: string;
  public_url: string | null;
  encrypted_api_key: string;
  enabled: number;
  last_tested_at: string | null;
  last_test_ok: number | null;
  last_test_error: string | null;
  version: string | null;
}

const getRow = (db: Db, service: Service) => db.prepare('SELECT * FROM arr_instances WHERE service = ?').get(service) as Row | undefined;

function toPublic(row: Row): PublicArrInstance {
  return {
    service: row.service,
    baseUrl: row.base_url,
    publicUrl: row.public_url,
    enabled: row.enabled === 1,
    hasApiKey: true,
    lastTestedAt: row.last_tested_at,
    lastTestOk: row.last_test_ok === null ? null : row.last_test_ok === 1,
    lastTestError: row.last_test_error,
    version: row.version,
  };
}

// Link-local addresses (169.254.0.0/16, fe80::/10) hold the metadata services of the clouds, which give out credentials. No *arr
// service lives there, so a connection can never point at them. Hosts are judged as typed: a name that resolves there is not caught.
const LINK_LOCAL = new BlockList();
LINK_LOCAL.addSubnet('169.254.0.0', 16, 'ipv4');
LINK_LOCAL.addSubnet('fe80::', 10, 'ipv6');
LINK_LOCAL.addAddress('fd00:ec2::254', 'ipv6'); // the IPv6 metadata address of AWS
const METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata', 'instance-data']);

function isForbiddenHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (METADATA_HOSTS.has(host)) return true;
  // An IPv4 address written as IPv6 (::ffff:a9fe:a9fe) is that IPv4 address.
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (mapped) {
    const hi = parseInt(mapped[1]!, 16);
    const lo = parseInt(mapped[2]!, 16);
    return LINK_LOCAL.check(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`, 'ipv4');
  }
  const family = isIP(host);
  return family !== 0 && LINK_LOCAL.check(host, family === 4 ? 'ipv4' : 'ipv6');
}

/** Only http(s), no credentials, query or fragment, never a cloud metadata address. Keeps a path prefix (reverse proxies), drops trailing slashes. */
export function normalizeBaseUrl(raw: string): string {
  const invalid = () => new InstanceError('INVALID_URL', 'Invalid address: enter an http or https URL without credentials or query parameters.');
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw invalid();
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw invalid();
  if (url.username || url.password || url.href.includes('?') || url.href.includes('#')) throw invalid();
  if (isForbiddenHost(url.hostname)) throw new InstanceError('INVALID_URL', 'Address rejected: a link-local or cloud metadata address cannot be a connection.');
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '')}`;
}

/** Printable ASCII without spaces: anything else cannot be an HTTP header value. */
export function checkApiKey(apiKey: string): string {
  if (!/^[!-~]+$/.test(apiKey)) throw new InstanceError('INVALID_API_KEY', 'The API key contains invalid characters.');
  return apiKey;
}

/** Where a key lives: it decrypts only for this service and the address it was saved for. */
export const instanceSecretContext = (service: Service, baseUrl: string) => `arr_instances:${service}:${baseUrl}`;

function decryptKey(row: Row, key: Buffer): string {
  try {
    return decryptSecret(row.encrypted_api_key, key, instanceSecretContext(row.service, row.base_url));
  } catch {
    throw new InstanceError('DECRYPT_FAILED', `The encryption key changed: re-enter the API key for ${row.service}.`);
  }
}

export function readInstanceCredentials(db: Db, key: Buffer, service: Service): { url: string; apiKey: string } | null {
  const fromEnv = envFor(db).arr[service];
  if (fromEnv) return { url: fromEnv.baseUrl, apiKey: fromEnv.apiKey };
  const row = getRow(db, service);
  if (!row || row.enabled !== 1) return null;
  return { url: row.base_url, apiKey: decryptKey(row, key) };
}

export const readPublicUrl = (db: Db, service: Service): string | null => getRow(db, service)?.public_url ?? null;

/** Empty clears it. The same shape as a connection address, said as its own field. */
function normalizePublicUrl(raw: string): string | null {
  if (!raw.trim()) return null;
  try {
    return normalizeBaseUrl(raw);
  } catch (e) {
    if (!(e instanceof InstanceError)) throw e;
    throw new InstanceError('INVALID_PUBLIC_URL', 'Invalid browser address: enter an http or https URL without credentials or query parameters.');
  }
}

const SERVICES: Service[] = ['radarr', 'sonarr'];

/**
 * Connectors for the enabled instances. Credentials are read on every call, so a change of address,
 * key or switch applies at once. An instance whose key cannot be decrypted is skipped (logged once
 * until it recovers, by class name only) without stopping the other.
 */
export function activeConnectors(db: Db, key: Buffer, options: { fetchImpl?: typeof fetch; log?: (line: string) => void; now?: () => Date } = {}): ConnectorProvider {
  const { fetchImpl, log = console.error, now = () => new Date() } = options;
  const reported = new Set<Service>();
  return () =>
    SERVICES.flatMap((service) => {
      try {
        const fromEnv = envFor(db).arr[service];
        const cfg = readInstanceCredentials(db, key, service);
        reported.delete(service);
        if (!cfg) return [];
        // An environment connection has no saved row to stamp. Every other call notes whether the service answered.
        const row = getRow(db, service);
        const tracked = fromEnv || !row ? (fetchImpl ?? fetch) : trackContacts(db, service, { baseUrl: cfg.url, encryptedKey: row.encrypted_api_key }, now, fetchImpl);
        return [service === 'radarr' ? createRadarrConnector(cfg, tracked) : createSonarrConnector(cfg, tracked)];
      } catch (e) {
        if (!(e instanceof InstanceError)) throw e;
        if (!reported.has(service)) {
          reported.add(service);
          log(`Connection ${service} skipped: ${e.constructor.name}`);
        }
        return [];
      }
    });
}

const ENV_LOCK = 'This connection is defined by the environment and cannot be changed here.';

export function listInstances(db: Db): PublicArrInstance[] {
  const rows = (db.prepare('SELECT * FROM arr_instances ORDER BY service').all() as Row[]).map(toPublic);
  for (const service of SERVICES) {
    const fromEnv = envFor(db).arr[service];
    if (!fromEnv) continue;
    const view: PublicArrInstance = {
      service,
      baseUrl: fromEnv.baseUrl,
      publicUrl: null,
      enabled: true,
      hasApiKey: true,
      lastTestedAt: null,
      lastTestOk: null,
      lastTestError: null,
      version: null,
      definedByEnv: true,
    };
    const index = rows.findIndex((row) => row.service === service);
    if (index >= 0) rows[index] = view;
    else rows.push(view);
  }
  return rows;
}

export function upsertInstance(
  db: Db,
  key: Buffer,
  input: { service: Service; baseUrl: string; publicUrl?: string; apiKey?: string; enabled?: boolean },
  options: InstanceOptions = {},
): PublicArrInstance {
  if (envFor(db).arr[input.service]) throw new InstanceError('ENV_DEFINED', 'This connection is defined by the environment and cannot be changed here.');
  const { now = new Date(), isReplacementRunning = () => false } = options;
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  if (isReplacementRunning(input.service)) {
    throw new InstanceError('REPLACEMENT_RUNNING', 'A replacement is running: the connection cannot be changed right now.');
  }
  const existing = getRow(db, input.service);
  const publicUrl = input.publicUrl === undefined ? (existing?.public_url ?? null) : normalizePublicUrl(input.publicUrl);
  const newKey = input.apiKey?.trim() || undefined;
  if (newKey) checkApiKey(newKey);
  if (!existing && !newKey) throw new InstanceError('API_KEY_REQUIRED', 'The API key is required.');

  const urlChanged = !!existing && existing.base_url !== baseUrl;
  // The saved key is never sent to a URL it was not saved for.
  if (urlChanged && !newKey) throw new InstanceError('API_KEY_REQUIRED', "The API key is required when the address changes.");
  const keyChanged = !!existing && !!newKey;
  const enabled = input.enabled ?? (existing ? existing.enabled === 1 : true);

  db.transaction(() => {
    if (!existing) {
      db.prepare('INSERT INTO arr_instances (service, base_url, encrypted_api_key, enabled, updated_at) VALUES (?, ?, ?, ?, ?)').run(
        input.service,
        baseUrl,
        encryptSecret(newKey!, key, instanceSecretContext(input.service, baseUrl)),
        enabled ? 1 : 0,
        now.toISOString(),
      );
    } else {
      // Titles may come from another instance after a URL change; candidates go with them (cascade).
      if (urlChanged) db.prepare('DELETE FROM titles WHERE service = ?').run(input.service);
      const resetTest = urlChanged || keyChanged;
      db.prepare(
        `UPDATE arr_instances SET base_url = ?, encrypted_api_key = ?, enabled = ?, updated_at = ?${
          resetTest ? ', last_tested_at = NULL, last_test_ok = NULL, last_test_error = NULL, version = NULL, last_contact_ok_at = NULL, last_contact_failed_at = NULL' : ''
        } WHERE service = ?`,
      ).run(baseUrl, newKey ? encryptSecret(newKey, key, instanceSecretContext(input.service, baseUrl)) : existing.encrypted_api_key, enabled ? 1 : 0, now.toISOString(), input.service);
    }
    db.prepare('UPDATE arr_instances SET public_url = ? WHERE service = ?').run(publicUrl, input.service);
    audit(db, 'connection_updated', { service: input.service, created: existing ? 0 : 1, urlChanged: urlChanged ? 1 : 0, keyChanged: keyChanged ? 1 : 0, enabled: enabled ? 1 : 0 }, now);
  })();

  return toPublic(getRow(db, input.service)!);
}

/**
 * With `override`, tests the typed values and saves nothing. Without, tests the saved values and saves the result.
 * Expected failures come back as `{ ok: false }`; only unusable input or a missing instance throws.
 */
export async function testInstance(
  db: Db,
  key: Buffer,
  service: Service,
  override?: { baseUrl: string; apiKey?: string },
  options: InstanceOptions = {},
): Promise<{ ok: boolean; version: string | null; error: string | null }> {
  const { now = new Date(), fetchImpl } = options;
  const fromEnv = envFor(db).arr[service];
  let cfg: { url: string; apiKey: string };
  // What the saved result may be stamped on: the row as read, in case it changes during the request.
  let tested: Row | undefined;
  if (override) {
    const url = normalizeBaseUrl(override.baseUrl);
    const typed = override.apiKey?.trim();
    if (typed) {
      cfg = { url, apiKey: checkApiKey(typed) };
    } else if (fromEnv && fromEnv.baseUrl === url) {
      cfg = { url, apiKey: fromEnv.apiKey };
    } else {
      const row = getRow(db, service);
      if (!row || row.base_url !== url) throw new InstanceError('API_KEY_REQUIRED', 'The API key is required.');
      cfg = { url, apiKey: decryptKey(row, key) };
    }
  } else if (fromEnv) {
    cfg = { url: fromEnv.baseUrl, apiKey: fromEnv.apiKey };
  } else {
    tested = getRow(db, service);
    if (!tested) throw new InstanceError('NOT_CONFIGURED', `${service} is not configured.`);
    cfg = { url: tested.base_url, apiKey: decryptKey(tested, key) };
  }

  let result: { ok: boolean; version: string | null; error: string | null };
  try {
    result = { ok: true, version: (await fetchSystemStatus(cfg, fetchImpl)).version, error: null };
  } catch (e) {
    result = { ok: false, version: null, error: e instanceof ArrError ? e.message : 'Test failed' };
  }

  if (tested) {
    // No effect if the url or key changed during the request.
    db.prepare(
      `UPDATE arr_instances SET last_tested_at = ?, last_test_ok = ?, last_test_error = ?, version = COALESCE(?, version), ${result.ok ? 'last_contact_ok_at' : 'last_contact_failed_at'} = ?
       WHERE service = ? AND base_url = ? AND encrypted_api_key = ?`,
    ).run(now.toISOString(), result.ok ? 1 : 0, result.error, result.version, now.toISOString(), service, tested.base_url, tested.encrypted_api_key);
  }
  return result;
}
