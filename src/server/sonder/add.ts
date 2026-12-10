import { audit } from '../auth/audit.js';
import { ArrError, arrJson, unexpectedResponse } from '../arr/http.js';
import { readInstanceCredentials } from '../arr/instances.js';
import type { Db } from '../db/index.js';
import type { Service } from '../arr/types.js';
import type { SonderAddedView, SonderAddResult, SonderCatalogTitle, SonderSkippedView } from '../../shared/types.js';
import { readCatalog } from './catalog.js';
import { SonderError } from './errors.js';
import { knownChoice, knownTags, serviceOptions } from './options.js';

/** One confirmation, and no more than this: each title is its own call to Radarr or Sonarr. */
export const MAX_TITLES = 80;

export interface AddItem {
  tmdbId: number;
  qualityProfileId: number;
}

/** The titles checked for one service: one root folder for the side, one profile for each title. */
export interface AddSide {
  rootFolder: string;
  /** Tags the service already has, put on every title of the side. */
  tags?: number[];
  items: AddItem[];
}

export interface AddRequest {
  networkId: string;
  movies?: AddSide;
  series?: AddSide;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

const idOf = (body: unknown): number => {
  if (!isRecord(body) || typeof body.id !== 'number' || !Number.isInteger(body.id) || body.id <= 0) throw unexpectedResponse();
  return body.id;
};

/**
 * Adds the checked titles, one Arr call each, with search and monitoring off.
 * A title the service already holds is followed, not added again. One it refuses (unknown, an error) is left out and named, and the next ones go on.
 * A service that does not answer stops its side: the titles not tried are named too.
 */
export async function addSelection(db: Db, key: Buffer, request: AddRequest, fetchImpl?: typeof fetch, now = new Date()): Promise<SonderAddResult> {
  // One confirmation at a time: a second click or tab would race the first on the same titles.
  if (adding) throw new SonderError('BUSY', 'An add is already in progress. Wait for it to finish.');
  adding = true;
  try {
    return await addChecked(db, key, request, fetchImpl, now);
  } finally {
    adding = false;
  }
}

let adding = false;

async function addChecked(db: Db, key: Buffer, request: AddRequest, fetchImpl: typeof fetch | undefined, now: Date): Promise<SonderAddResult> {
  const movies = request.movies?.items.map((i) => i.tmdbId) ?? [];
  const series = request.series?.items.map((i) => i.tmdbId) ?? [];
  const total = movies.length + series.length;
  if (total === 0) throw new SonderError('EMPTY_SELECTION', 'Check at least one title.');
  if (total > MAX_TITLES) throw new SonderError('TOO_MANY', `At most ${MAX_TITLES} titles at a time.`);
  if (new Set(movies).size !== movies.length || new Set(series).size !== series.length) throw new SonderError('UNKNOWN_TITLE', 'A title appears twice in the selection.');

  const catalog = await readCatalog(db, key, request.networkId, fetchImpl);
  const movieById = new Map(catalog.movies.map((t) => [t.tmdbId, t]));
  const seriesById = new Map(catalog.series.map((t) => [t.tmdbId, t]));
  for (const id of movies) assertListed(movieById.get(id));
  for (const id of series) assertListed(seriesById.get(id));

  // Both sides are checked before the first add: a profile, folder or tag the service does not list stops everything.
  const sides: Array<{ service: Service; side: AddSide; cfg: ArrCfg; add: (cfg: ArrCfg, item: AddItem, rootFolder: string, tags: number[]) => Promise<Created> }> = [];
  if (request.movies && movies.length > 0) {
    sides.push({ service: 'radarr', side: request.movies, cfg: await checkedSide(db, key, 'radarr', request.movies, fetchImpl), add: (cfg, item, root, tags) => addMovie(cfg, item, root, tags, fetchImpl) });
  }
  if (request.series && series.length > 0) {
    sides.push({ service: 'sonarr', side: request.series, cfg: await checkedSide(db, key, 'sonarr', request.series, fetchImpl), add: (cfg, item, root, tags) => addSeries(cfg, item, root, tags, fetchImpl) });
  }
  const result: SonderAddResult = { added: [], skipped: [] };
  for (const { service, side, cfg, add } of sides) {
    await addKind(db, service, request.networkId, side, service === 'radarr' ? movieById : seriesById, cfg, now, result, add);
  }
  return result;
}

function assertListed(title: SonderCatalogTitle | undefined): void {
  if (!title) throw new SonderError('UNKNOWN_TITLE', 'This title is not part of the network shown.');
  if (title.tracked) throw new SonderError('ALREADY_PRESENT', `${title.title} is already tracked.`);
}

type ArrCfg = { url: string; apiKey: string };
/** `profileId`: the one the service already gives a title it held. */
type Created = { arrId: number; title: string; year: number | null; tvdbId: number | null; seasons: number[]; profileId?: number };

/** The service's connection, once its folder and every chosen profile are ones it just listed. */
async function checkedSide(db: Db, key: Buffer, service: Service, side: AddSide, fetchImpl: typeof fetch | undefined): Promise<ArrCfg> {
  const cfg = readInstanceCredentials(db, key, service);
  if (!cfg) throw new SonderError('NO_CONNECTOR', service === 'radarr' ? 'Radarr is not connected.' : 'Sonarr is not connected.');
  const options = await serviceOptions(db, key, service, fetchImpl);
  if (!options || !side.items.every((item) => knownChoice(options, item.qualityProfileId, side.rootFolder))) {
    throw new SonderError('UNKNOWN_TITLE', 'The profile or folder is not one of the service’s.');
  }
  if (!knownTags(options, side.tags ?? [])) throw new SonderError('UNKNOWN_TITLE', 'A tag is not one of the service’s.');
  return cfg;
}

async function addKind(
  db: Db,
  service: Service,
  networkId: string,
  side: AddSide,
  listed: Map<number, SonderCatalogTitle>,
  cfg: ArrCfg,
  now: Date,
  result: SonderAddResult,
  addOne: (cfg: ArrCfg, item: AddItem, rootFolder: string, tags: number[]) => Promise<Created>,
): Promise<void> {
  const kind = service === 'radarr' ? 'movie' : 'series';
  const name = service === 'radarr' ? 'Radarr' : 'Sonarr';
  const skip = (item: AddItem, reason: string) => {
    const entry: SonderSkippedView = { kind, tmdbId: item.tmdbId, title: listed.get(item.tmdbId)?.title ?? String(item.tmdbId), reason };
    result.skipped.push(entry);
  };
  let down = false;
  for (const item of side.items) {
    if (down) {
      skip(item, `Not tried: ${name} is not responding.`);
      continue;
    }
    let created: Created;
    try {
      created = await addOne(cfg, item, side.rootFolder, side.tags ?? []);
    } catch (e) {
      if (e instanceof SonderError) {
        skip(item, e.message);
        continue;
      }
      if (!(e instanceof ArrError)) throw e;
      // A service that does not answer would answer none of the next ones either: ask no more.
      down = e.kind !== 'http';
      skip(item, e.message);
      continue;
    }
    const known = listed.get(item.tmdbId);
    remember(db, { networkId, service, tmdbId: item.tmdbId, ...created, profileId: created.profileId ?? item.qualityProfileId, poster: known?.poster ?? null, popularity: known?.popularity ?? 0, rating: known?.rating ?? 0, votes: known?.votes ?? 0 }, now);
    const done: SonderAddedView = { kind, tmdbId: item.tmdbId, title: created.title };
    result.added.push(done);
  }
}

export function remember(
  db: Db,
  row: { networkId: string; service: Service; tmdbId: number; arrId: number; title: string; year: number | null; tvdbId: number | null; seasons: number[]; profileId: number; poster: string | null; popularity: number; rating: number; votes: number },
  now: Date,
): void {
  const at = now.toISOString();
  const kind = row.service === 'radarr' ? 'movie' : 'series';
  db.transaction(() => {
    const item = db
      .prepare(
        `INSERT INTO sonder_items (network_id, kind, tmdb_id, tvdb_id, title, year, service, arr_id, quality_profile_id, status, error, poster, popularity, rating, votes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'added', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.networkId, kind, row.tmdbId, row.tvdbId, row.title, row.year, row.service, row.arrId, row.profileId, row.seasons.length === 0 && kind === 'series' ? 'No season to estimate.' : null, row.poster, row.popularity, row.rating, row.votes, at, at);
    const itemId = Number(item.lastInsertRowid);
    const insertUnit = db.prepare(`INSERT INTO sonder_units (item_id, season_number, status, size_bytes, error) VALUES (?, ?, ?, NULL, ?)`);
    if (kind === 'movie') insertUnit.run(itemId, null, 'pending', null);
    else if (row.seasons.length === 0) db.prepare(`UPDATE sonder_items SET status = 'error' WHERE id = ?`).run(itemId);
    else for (const season of row.seasons) insertUnit.run(itemId, season, 'pending', null);
    audit(db, 'sonder_added', { title: row.title, service: row.service, tmdbId: row.tmdbId }, now);
  })();
}

const profileOf = (title: Record<string, unknown>): { profileId?: number } => (typeof title.qualityProfileId === 'number' ? { profileId: title.qualityProfileId } : {});

/** The title the service already holds under this lookup, if any. */
async function held(cfg: ArrCfg, path: string, fetchImpl?: typeof fetch): Promise<Record<string, unknown> | null> {
  const raw = await arrJson(cfg, path, {}, fetchImpl);
  const first: unknown = Array.isArray(raw) ? raw[0] : undefined;
  return isRecord(first) ? first : null;
}

async function addMovie(cfg: ArrCfg, { tmdbId, qualityProfileId }: AddItem, rootFolder: string, tags: number[], fetchImpl?: typeof fetch): Promise<Created> {
  // A film Radarr already holds is not added again: it is followed, with the id Radarr gave it.
  const there = await held(cfg, `/api/v3/movie?tmdbId=${tmdbId}`, fetchImpl);
  if (there) {
    const name = typeof there.title === 'string' ? there.title.trim() : '';
    return { arrId: idOf(there), title: name || String(tmdbId), year: typeof there.year === 'number' ? there.year : null, tvdbId: null, seasons: [], ...profileOf(there) };
  }
  const looked = await arrJson(cfg, `/api/v3/movie/lookup?term=${encodeURIComponent(`tmdb:${tmdbId}`)}`, {}, fetchImpl);
  if (!Array.isArray(looked)) throw unexpectedResponse();
  const found = looked.find((m) => isRecord(m) && m.tmdbId === tmdbId);
  const title = isRecord(found) && typeof found.title === 'string' ? found.title.trim() : '';
  if (!title) throw new SonderError('UNKNOWN_TITLE', 'Radarr does not know this movie.');
  const year = isRecord(found) && typeof found.year === 'number' ? found.year : null;
  const created = await arrJson(
    cfg,
    '/api/v3/movie',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        tmdbId,
        ...(year != null ? { year } : {}),
        qualityProfileId,
        rootFolderPath: rootFolder,
        monitored: false,
        tags,
        minimumAvailability: 'released',
        addOptions: { searchForMovie: false },
      }),
    },
    fetchImpl,
  );
  return { arrId: idOf(created), title, year, tvdbId: null, seasons: [] };
}

async function addSeries(cfg: ArrCfg, { tmdbId, qualityProfileId }: AddItem, rootFolder: string, tags: number[], fetchImpl?: typeof fetch): Promise<Created> {
  const looked = await arrJson(cfg, `/api/v3/series/lookup?term=${encodeURIComponent(`tmdb:${tmdbId}`)}`, {}, fetchImpl);
  if (!Array.isArray(looked)) throw unexpectedResponse();
  const found = looked.find((s) => isRecord(s) && s.tmdbId === tmdbId);
  if (!isRecord(found) || typeof found.title !== 'string' || !found.title.trim() || typeof found.tvdbId !== 'number' || found.tvdbId <= 0) {
    throw new SonderError('UNKNOWN_TITLE', 'Sonarr does not know this series.');
  }
  const seasons = Array.isArray(found.seasons)
    ? found.seasons.flatMap((s) => (isRecord(s) && typeof s.seasonNumber === 'number' && s.seasonNumber >= 1 ? [s.seasonNumber] : []))
    : [];
  const year = typeof found.year === 'number' ? found.year : null;
  // A series Sonarr already holds is not added again: it is followed, with the id Sonarr gave it.
  const there = await held(cfg, `/api/v3/series?tvdbId=${found.tvdbId}`, fetchImpl);
  if (there) return { arrId: idOf(there), title: found.title.trim(), year, tvdbId: found.tvdbId, seasons, ...profileOf(there) };
  const created = await arrJson(
    cfg,
    '/api/v3/series',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: found.title.trim(),
        tvdbId: found.tvdbId,
        ...(year != null ? { year } : {}),
        seasons: seasons.map((seasonNumber) => ({ seasonNumber, monitored: false })),
        qualityProfileId,
        rootFolderPath: rootFolder,
        seasonFolder: true,
        monitored: false,
        tags,
        addOptions: { searchForMissingEpisodes: false, searchForCutoffUnmetEpisodes: false, monitor: 'none' },
      }),
    },
    fetchImpl,
  );
  return { arrId: idOf(created), title: found.title.trim(), year, tvdbId: found.tvdbId, seasons };
}
