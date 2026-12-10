import { checkApiKey, normalizeBaseUrl } from './arr/instances.js';
import type { Service } from './arr/types.js';
import type { IntegrationService } from '../shared/types.js';

export interface EnvArr {
  baseUrl: string;
  apiKey: string;
}

export interface EnvIntegration {
  baseUrl: string;
  username: string;
  secret: string;
}

export interface EnvCredentials {
  arr: Partial<Record<Service, EnvArr>>;
  integrations: Partial<Record<IntegrationService, EnvIntegration>>;
}

export const EMPTY_ENV_CREDENTIALS: EnvCredentials = { arr: {}, integrations: {} };

const byDb = new WeakMap<object, EnvCredentials>();

/** Attaches credentials taken from the environment to this database. Unbound databases use the saved rows only. */
export function bindEnvCredentials(db: object, credentials: EnvCredentials): void {
  byDb.set(db, credentials);
}

export function envFor(db: object): EnvCredentials {
  return byDb.get(db) ?? EMPTY_ENV_CREDENTIALS;
}

const present = (env: NodeJS.ProcessEnv, name: string): string | null => {
  const value = env[name]?.trim();
  return value ? value : null;
};

/** Both set, or both empty. The message names the variables, never their values. */
function pair(env: NodeJS.ProcessEnv, urlName: string, secretName: string): { url: string; secret: string } | null {
  const url = present(env, urlName);
  const secret = present(env, secretName);
  if (!url && !secret) return null;
  if (!url || !secret) throw new Error(`${urlName} and ${secretName} must both be set, or both left empty`);
  return { url, secret };
}

function arrOf(env: NodeJS.ProcessEnv, service: Service, urlName: string, secretName: string): EnvArr | null {
  const found = pair(env, urlName, secretName);
  if (!found) return null;
  return { baseUrl: normalizeBaseUrl(found.url), apiKey: checkApiKey(found.secret) };
}

function integrationOf(
  env: NodeJS.ProcessEnv,
  urlName: string,
  secretName: string,
  options: { usernameName?: string; fixedUrl?: string; password?: boolean } = {},
): EnvIntegration | null {
  if (options.fixedUrl) {
    const secret = present(env, secretName);
    const username = options.usernameName ? present(env, options.usernameName) : null;
    if (!secret && !username) return null;
    if (!secret || (options.usernameName && !username)) {
      const names = options.usernameName ? `${options.usernameName} and ${secretName}` : secretName;
      throw new Error(`${names} must be set together, or left empty`);
    }
    return { baseUrl: options.fixedUrl, username: username ?? '', secret: options.password ? secret : checkApiKey(secret) };
  }
  const found = pair(env, urlName, secretName);
  if (!found && !options.usernameName) return null;
  const username = options.usernameName ? present(env, options.usernameName) : null;
  if (options.usernameName && found && !username) throw new Error(`${options.usernameName}, ${urlName} and ${secretName} must all be set, or all left empty`);
  if (options.usernameName && username && !found) throw new Error(`${options.usernameName}, ${urlName} and ${secretName} must all be set, or all left empty`);
  if (!found) return null;
  return {
    baseUrl: normalizeBaseUrl(found.url),
    username: username ?? '',
    secret: options.password ? found.secret : checkApiKey(found.secret),
  };
}

/** Service credentials supplied by the environment. They override the database and are never written back. */
export function parseEnvCredentials(env: NodeJS.ProcessEnv): EnvCredentials {
  const arr: EnvCredentials['arr'] = {};
  const radarr = arrOf(env, 'radarr', 'ALLEGARR_RADARR_URL', 'ALLEGARR_RADARR_API_KEY');
  const sonarr = arrOf(env, 'sonarr', 'ALLEGARR_SONARR_URL', 'ALLEGARR_SONARR_API_KEY');
  if (radarr) arr.radarr = radarr;
  if (sonarr) arr.sonarr = sonarr;
  const integrations: EnvCredentials['integrations'] = {};
  const qbittorrent = integrationOf(env, 'ALLEGARR_QBITTORRENT_URL', 'ALLEGARR_QBITTORRENT_PASSWORD', {
    usernameName: 'ALLEGARR_QBITTORRENT_USERNAME',
    password: true,
  });
  const prowlarr = integrationOf(env, 'ALLEGARR_PROWLARR_URL', 'ALLEGARR_PROWLARR_API_KEY');
  const tautulli = integrationOf(env, 'ALLEGARR_TAUTULLI_URL', 'ALLEGARR_TAUTULLI_API_KEY');
  const plex = integrationOf(env, 'ALLEGARR_PLEX_URL', 'ALLEGARR_PLEX_TOKEN');
  const trakt = integrationOf(env, 'ALLEGARR_TRAKT_URL', 'ALLEGARR_TRAKT_CLIENT_SECRET', {
    usernameName: 'ALLEGARR_TRAKT_CLIENT_ID',
    fixedUrl: 'https://api.trakt.tv',
  });
  const tmdb = integrationOf(env, 'ALLEGARR_TMDB_URL', 'ALLEGARR_TMDB_API_KEY', { fixedUrl: 'https://api.themoviedb.org' });
  if (qbittorrent) integrations.qbittorrent = qbittorrent;
  if (prowlarr) integrations.prowlarr = prowlarr;
  if (tautulli) integrations.tautulli = tautulli;
  if (plex) integrations.plex = plex;
  if (trakt) integrations.trakt = trakt;
  if (tmdb) integrations.tmdb = tmdb;
  return { arr, integrations };
}
