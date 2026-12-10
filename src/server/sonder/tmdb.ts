import { readJsonBody } from '../arr/http.js';
import { mapPool } from '../library/read-cache.js';
import type { IntegrationCredentials } from '../integrations/store.js';
import type { SonderCatalogTitle } from '../../shared/types.js';
import { SonderError } from './errors.js';
import { DEFAULT_TMDB_LANGUAGE, type TmdbLanguage } from '../../shared/tmdb-languages.js';
import { type Network } from './networks.js';
import { DEFAULT_TMDB_REGION, type TmdbRegion } from '../../shared/tmdb-regions.js';

/** Pages read per list. Beyond that the catalogue says it is cut short. */
export const MAX_PAGES = 15;
const PAGE_CONCURRENCY = 4;
const TMDB_TIMEOUT_MS = 20_000;
const TMDB_MAX_BYTES = 4 * 1024 * 1024;

interface Listed {
  titles: SonderCatalogTitle[];
  truncated: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A v4 read token is a JWT. A v3 key goes in the query. */
const bearer = (secret: string) => secret.split('.').length === 3;

function endpoint(cfg: IntegrationCredentials, path: string, params: Record<string, string>): { url: string; headers: Record<string, string> } {
  const url = new URL(`${cfg.url}/3/${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (bearer(cfg.secret)) headers.Authorization = `Bearer ${cfg.secret}`;
  else url.searchParams.set('api_key', cfg.secret);
  return { url: url.toString(), headers };
}

async function getJson(cfg: IntegrationCredentials, path: string, params: Record<string, string>, fetchImpl: typeof fetch): Promise<unknown> {
  const { url, headers } = endpoint(cfg, path, params);
  let response: Response;
  try {
    // The key is on this URL. A redirect would send it elsewhere, and the URL must never reach an error message.
    response = await fetchImpl(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(TMDB_TIMEOUT_MS) });
  } catch (e) {
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new SonderError('TMDB', 'TMDB did not respond in time.');
    throw new SonderError('TMDB', 'TMDB is unreachable.');
  }
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => undefined);
    throw new SonderError('TMDB', 'TMDB returned a redirect.');
  }
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => undefined);
    throw new SonderError('TMDB', 'API key rejected.');
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new SonderError('TMDB', 'TMDB did not respond.');
  }
  try {
    return await readJsonBody(response, TMDB_MAX_BYTES);
  } catch (e) {
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new SonderError('TMDB', 'TMDB did not respond in time.');
    throw new SonderError('TMDB', 'Unexpected response from TMDB.');
  }
}

/** A cover is a plain file name on TMDB's image host: nothing that could point elsewhere. */
export const POSTER_PATH = /^\/[A-Za-z0-9_-]{1,64}\.(?:jpg|png)$/;

const finite = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

const yearOf = (date: unknown): number | null => {
  if (typeof date !== 'string' || date.length < 4) return null;
  const year = Number(date.slice(0, 4));
  return Number.isInteger(year) && year > 0 ? year : null;
};

function pageTitles(body: unknown, titleKey: 'title' | 'name', dateKey: 'release_date' | 'first_air_date'): { titles: SonderCatalogTitle[]; pages: number } {
  if (!isRecord(body) || !Array.isArray(body.results)) throw new SonderError('TMDB', 'Unexpected response from TMDB.');
  const pages = typeof body.total_pages === 'number' && body.total_pages > 0 ? body.total_pages : 1;
  const titles: SonderCatalogTitle[] = [];
  for (const raw of body.results) {
    if (!isRecord(raw) || typeof raw.id !== 'number' || !Number.isInteger(raw.id) || raw.id <= 0) continue;
    const title = raw[titleKey];
    if (typeof title !== 'string' || !title.trim()) continue;
    titles.push({
      tmdbId: raw.id,
      title: title.trim(),
      year: yearOf(raw[dateKey]),
      inLibrary: false,
      tracked: false,
      poster: typeof raw.poster_path === 'string' && POSTER_PATH.test(raw.poster_path) ? raw.poster_path : null,
      popularity: finite(raw.popularity),
      rating: Math.round(finite(raw.vote_average) * 10) / 10,
      votes: Math.trunc(finite(raw.vote_count)),
    });
  }
  return { titles, pages };
}

async function listAll(
  cfg: IntegrationCredentials,
  path: string,
  params: Record<string, string>,
  titleKey: 'title' | 'name',
  dateKey: 'release_date' | 'first_air_date',
  fetchImpl: typeof fetch,
): Promise<Listed> {
  const titles: SonderCatalogTitle[] = [];
  const seen = new Set<number>();
  const readPage = async (page: number) => pageTitles(await getJson(cfg, path, { ...params, page: String(page) }, fetchImpl), titleKey, dateKey);
  // The first page says how many there are; the others follow a few at a time, kept in page order.
  const first = await readPage(1);
  const pages = first.pages;
  const rest = await mapPool(
    Array.from({ length: Math.max(0, Math.min(pages, MAX_PAGES) - 1) }, (_, i) => i + 2),
    PAGE_CONCURRENCY,
    readPage,
  );
  for (const parsed of [first, ...rest]) {
    for (const title of parsed.titles) {
      if (seen.has(title.tmdbId)) continue;
      seen.add(title.tmdbId);
      titles.push(title);
    }
  }
  titles.sort((a, b) => a.title.localeCompare(b.title, 'en') || (a.year ?? 0) - (b.year ?? 0));
  return { titles, truncated: pages > MAX_PAGES };
}

/** Asks TMDB who it is. The version Allegarr can report is the API generation, never a secret. */
export async function tmdbVersion(cfg: IntegrationCredentials, fetchImpl?: typeof fetch): Promise<string | null> {
  const body = await getJson(cfg, 'configuration', {}, fetchImpl ?? fetch);
  if (!isRecord(body) || !isRecord(body.images) || typeof body.images.base_url !== 'string') throw new SonderError('TMDB', 'Unexpected response from TMDB.');
  return '3';
}

export async function discoverNetwork(
  cfg: IntegrationCredentials,
  network: Network,
  fetchImpl: typeof fetch = fetch,
  language: TmdbLanguage = DEFAULT_TMDB_LANGUAGE,
  region: TmdbRegion = DEFAULT_TMDB_REGION,
): Promise<{ movies: Listed; series: Listed }> {
  const common = { language, include_adult: 'false' };
  const [movies, series] = await Promise.all([
    listAll(cfg, 'discover/movie', { ...common, sort_by: 'title.asc', with_watch_providers: network.movieProviderIds.join('|'), watch_region: region }, 'title', 'release_date', fetchImpl),
    listAll(cfg, 'discover/tv', { ...common, sort_by: 'name.asc', with_networks: network.tvNetworkIds.join('|') }, 'name', 'first_air_date', fetchImpl),
  ]);
  return { movies, series };
}

/** The logo of each film provider in the region, by its number. A path that is not a plain file name is left out. */
export async function providerLogos(cfg: IntegrationCredentials, fetchImpl: typeof fetch = fetch, region: TmdbRegion = DEFAULT_TMDB_REGION): Promise<Map<number, string>> {
  const body = await getJson(cfg, 'watch/providers/movie', { watch_region: region }, fetchImpl);
  if (!isRecord(body) || !Array.isArray(body.results)) throw new SonderError('TMDB', 'Unexpected response from TMDB.');
  const logos = new Map<number, string>();
  for (const raw of body.results) {
    if (isRecord(raw) && typeof raw.provider_id === 'number' && typeof raw.logo_path === 'string' && POSTER_PATH.test(raw.logo_path)) logos.set(raw.provider_id, raw.logo_path);
  }
  return logos;
}

const POSTER_HOST = 'https://image.tmdb.org/t/p/w154';
const POSTER_MAX_BYTES = 2 * 1024 * 1024;

/** One cover from TMDB's public image host. The host is fixed and the path has been checked, so nothing else can be asked. */
export async function fetchPoster(path: string, fetchImpl: typeof fetch = fetch): Promise<{ bytes: Uint8Array; type: string }> {
  if (!POSTER_PATH.test(path)) throw new SonderError('NOT_FOUND', 'Unknown cover.');
  let response: Response;
  try {
    response = await fetchImpl(`${POSTER_HOST}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(TMDB_TIMEOUT_MS) });
  } catch {
    throw new SonderError('TMDB', 'The cover could not be read.');
  }
  const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!response.ok || (type !== 'image/jpeg' && type !== 'image/png')) {
    await response.body?.cancel().catch(() => undefined);
    throw new SonderError('TMDB', 'The cover could not be read.');
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > POSTER_MAX_BYTES) throw new SonderError('TMDB', 'The cover could not be read.');
  return { bytes, type };
}
