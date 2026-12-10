import type { Db } from '../db/index.js';
import { readIntegration, type IntegrationCredentials } from '../integrations/store.js';
import type { SonderCatalog, SonderCatalogTitle } from '../../shared/types.js';
import { cachedRead, cacheScope, expireRead, LIBRARY_READ_TTL_MS, LIBRARY_STALE_MS, secretFingerprint } from '../library/read-cache.js';
import { getSettings } from '../settings.js';
import { DEFAULT_TMDB_LANGUAGE, isTmdbLanguage } from '../../shared/tmdb-languages.js';
import { DEFAULT_TMDB_REGION, isTmdbRegion, type TmdbRegion } from '../../shared/tmdb-regions.js';
import { SonderError } from './errors.js';
import { readEmptyTitles, type EmptyTitle } from './held.js';
import { networkById } from './networks.js';
import { discoverNetwork, providerLogos } from './tmdb.js';

/** What the screen can say about TMDB without calling it. */
export function tmdbStatus(db: Db, key: Buffer): 'ok' | 'unconfigured' | 'disabled' {
  const row = db.prepare('SELECT enabled FROM integrations WHERE service = ?').get('tmdb') as { enabled: number } | undefined;
  if (!row) return 'unconfigured';
  if (row.enabled !== 1) return 'disabled';
  try {
    return readIntegration(db, key, 'tmdb') ? 'ok' : 'unconfigured';
  } catch {
    return 'unconfigured';
  }
}

export function tmdbCredentials(db: Db, key: Buffer): IntegrationCredentials {
  let creds: IntegrationCredentials | null;
  try {
    creds = readIntegration(db, key, 'tmdb');
  } catch {
    throw new SonderError('NOT_CONFIGURED', 'The TMDB key can no longer be read: re-enter it in Settings.');
  }
  if (!creds) throw new SonderError('NOT_CONFIGURED', 'TMDB is not connected.');
  return creds;
}

/** Logos barely change: one read a day. */
const LOGO_TTL_MS = 24 * 60 * 60 * 1000;

/** The logos of the providers, or none when TMDB does not give them: a network then shows its initial. */
/** The country the film catalogues are read for. */
const regionOf = (db: Db): TmdbRegion => {
  const stored = getSettings(db).completionRegion;
  return isTmdbRegion(stored) ? stored : DEFAULT_TMDB_REGION;
};

export async function readLogos(db: Db, key: Buffer, fetchImpl?: typeof fetch): Promise<Map<number, string>> {
  try {
    const cfg = tmdbCredentials(db, key);
    const region = regionOf(db);
    return await cachedRead(cacheScope(fetchImpl), `tmdb:logos:${secretFingerprint(`${cfg.url}\0${cfg.secret}`)}:${region}`, LOGO_TTL_MS, () => providerLogos(cfg, fetchImpl, region), Date.now, LIBRARY_STALE_MS);
  } catch (e) {
    if (e instanceof SonderError) return new Map();
    throw e;
  }
}

/** TMDB numbers are not shared between films and series: a film and a series can have the same one. */
interface Sets {
  movies: Set<number>;
  series: Set<number>;
}

/** The id Radarr or Sonarr gave a title, by TMDB number, or by name without one. For the link to its page. */
type ArrIds = Map<number | string, number>;

function arrIdsOf(db: Db, kind: 'movie' | 'series', empty: EmptyTitle[]): ArrIds {
  const ids: ArrIds = new Map();
  const put = (tmdbId: number | null, title: string, arrId: unknown) => {
    if (typeof arrId === 'number' && arrId > 0) ids.set(tmdbId != null && tmdbId > 0 ? tmdbId : nameKey(title), arrId);
  };
  const rows = db.prepare('SELECT ref, title, tmdb_id AS tmdbId FROM titles WHERE service = ?').all(kind === 'movie' ? 'radarr' : 'sonarr') as { ref: string; title: string; tmdbId: number | null }[];
  for (const row of rows) {
    const ref = JSON.parse(row.ref) as { movieId?: unknown; seriesId?: unknown };
    put(row.tmdbId, row.title, kind === 'movie' ? ref.movieId : ref.seriesId);
  }
  for (const t of empty) put(t.tmdbId, t.title, t.arrId);
  for (const row of db.prepare('SELECT tmdb_id AS tmdbId, title, arr_id AS arrId FROM sonder_items WHERE kind = ?').all(kind) as { tmdbId: number; title: string; arrId: number }[]) put(row.tmdbId, row.title, row.arrId);
  return ids;
}

const withArrIds = (titles: SonderCatalogTitle[], ids: ArrIds): SonderCatalogTitle[] =>
  titles.map((t) => {
    const arrId = t.inLibrary ? (ids.get(t.tmdbId) ?? ids.get(nameKey(t.title))) : undefined;
    return arrId ? { ...t, arrId } : t;
  });
const ownedTmdb = (db: Db, empty: { movies: EmptyTitle[]; series: EmptyTitle[] }): Sets & { names: { movies: Set<string>; series: Set<string> }; followed: Sets; hidden: Sets } => {
  const owned = {
    movies: new Set<number>(),
    series: new Set<number>(),
    names: { movies: new Set<string>(), series: new Set<string>() },
    followed: { movies: new Set<number>(), series: new Set<number>() },
    hidden: { movies: new Set<number>(), series: new Set<number>() },
  };
  for (const row of db.prepare('SELECT service, tmdb_id, title FROM titles').all() as { service: string; tmdb_id: number | null; title: string }[]) {
    const movie = row.service === 'radarr';
    if (row.tmdb_id != null && row.tmdb_id > 0) (movie ? owned.movies : owned.series).add(row.tmdb_id);
    // Without a TMDB number the title is all there is to go on.
    else (movie ? owned.names.movies : owned.names.series).add(nameKey(row.title));
  }

  for (const kind of ['movies', 'series'] as const) {
    for (const t of empty[kind]) {
      if (t.tmdbId != null) owned[kind].add(t.tmdbId);
      else owned.names[kind].add(nameKey(t.title));
    }
  }

  for (const row of db.prepare('SELECT kind, tmdb_id FROM sonder_items').all() as { kind: string; tmdb_id: number }[]) {
    (row.kind === 'movie' ? owned.movies : owned.series).add(row.tmdb_id);
    (row.kind === 'movie' ? owned.followed.movies : owned.followed.series).add(row.tmdb_id);
  }
  // Titles the user asked never to see again.
  for (const row of db.prepare('SELECT kind, tmdb_id FROM sonder_known').all() as { kind: string; tmdb_id: number }[]) {
    (row.kind === 'movie' ? owned.hidden.movies : owned.hidden.series).add(row.tmdb_id);
  }
  return owned;
};

export const nameKey = (title: string): string => title.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** `inLibrary`: Radarr or Sonarr holds it. `tracked`: Allegarr follows it. Hidden titles are left out. */
const markOwned = (titles: SonderCatalogTitle[], owned: Set<number>, names: Set<string>, followed: Set<number>, hidden: Set<number>): SonderCatalogTitle[] =>
  titles
    .filter((t) => !hidden.has(t.tmdbId))
    .map((t) => ({ ...t, inLibrary: owned.has(t.tmdbId) || names.has(nameKey(t.title)), tracked: followed.has(t.tmdbId) }));

/** Titles added before covers were kept get theirs from the catalogue. */
function fillPosters(db: Db, kind: 'movie' | 'series', titles: SonderCatalogTitle[]): void {
  const update = db.prepare('UPDATE sonder_items SET poster = ?, popularity = ?, rating = ?, votes = ? WHERE kind = ? AND tmdb_id = ? AND poster IS NULL');
  db.transaction(() => {
    for (const t of titles) if (t.poster) update.run(t.poster, t.popularity, t.rating, t.votes, kind, t.tmdbId);
  })();
}

/** Films and series of one network, with what Allegarr already keeps. */
/** With `fresh`, TMDB is asked again even if the last read is recent. The last read still answers if TMDB does not. */
export async function readCatalog(db: Db, key: Buffer, networkId: string, fetchImpl?: typeof fetch, fresh = false): Promise<SonderCatalog> {
  const network = networkById(networkId);
  if (!network) throw new SonderError('UNKNOWN_NETWORK', 'Unknown network.');
  const cfg = tmdbCredentials(db, key);
  // The network is read once for a few minutes: opening the page, then confirming an add, is one read. What the library holds is looked up each time.
  const stored = getSettings(db).tmdbLanguage;
  const language = isTmdbLanguage(stored) ? stored : DEFAULT_TMDB_LANGUAGE;
  const region = regionOf(db);
  const scope = cacheScope(fetchImpl);
  // Language and country are part of the key: the next read after a change asks TMDB again, and does not reuse the previous titles.
  const cacheKey = `tmdb:catalog:${secretFingerprint(`${cfg.url}\0${cfg.secret}`)}:${network.id}:${language}:${region}`;
  if (fresh) expireRead(scope, cacheKey);
  const found = await cachedRead(
    scope,
    cacheKey,
    LIBRARY_READ_TTL_MS,
    () => discoverNetwork(cfg, network, fetchImpl, language, region),
    Date.now,
    LIBRARY_STALE_MS,
  );
  const [emptyMovies, emptySeries] = await Promise.all([
    readEmptyTitles(db, key, 'radarr', fetchImpl, fresh),
    readEmptyTitles(db, key, 'sonarr', fetchImpl, fresh),
  ]);
  const owned = ownedTmdb(db, { movies: emptyMovies, series: emptySeries });
  fillPosters(db, 'movie', found.movies.titles);
  fillPosters(db, 'series', found.series.titles);
  return {
    networkId,
    truncated: found.movies.truncated || found.series.truncated,
    movies: withArrIds(markOwned(found.movies.titles, owned.movies, owned.names.movies, owned.followed.movies, owned.hidden.movies), arrIdsOf(db, 'movie', emptyMovies)),
    series: withArrIds(markOwned(found.series.titles, owned.series, owned.names.series, owned.followed.series, owned.hidden.series), arrIdsOf(db, 'series', emptySeries)),
  };
}
