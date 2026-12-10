import { hasAnyId, idsMatch, type MediaIds } from './media-ids.js';

/** A title as Allegarr stores it, collapsed to a film or a whole series for library cleanup. */
export interface CleanupLibraryItem {
  id: string;
  service: 'radarr' | 'sonarr';
  kind: 'movie' | 'series';
  title: string;
  sizeBytes: number;
  ids: MediaIds;
  titleKeys: string[];
}

export interface CleanupUser {
  userId: number;
  name: string;
}

export interface WatchRow {
  userId: number;
  media: 'movie' | 'show';
  ids: MediaIds;
}

export interface RatingRow {
  source: 'plex' | 'trakt';
  rating: number;
  ids: MediaIds;
  media?: 'movie' | 'show';
}

export interface CleanupMatch {
  item: CleanupLibraryItem;
  watchers: CleanupUser[];
  plexRating: number | null;
  traktRating: number | null;
}

const truthy = (v: unknown): boolean => v === 1 || v === true || v === '1';

/** Active users who keep history: guests without history and archived accounts are left out. user 0 is Plex's local account. */
export function retainedUsers(
  users: Array<{ user_id?: unknown; username?: unknown; friendly_name?: unknown; is_active?: unknown; keep_history?: unknown; is_archived?: unknown; deleted_user?: unknown }>,
): CleanupUser[] {
  const out: CleanupUser[] = [];
  for (const u of users) {
    const userId = Number(u.user_id);
    if (!Number.isInteger(userId) || userId === 0) continue;
    if (!truthy(u.is_active) || !truthy(u.keep_history) || truthy(u.is_archived) || truthy(u.deleted_user)) continue;
    const name = String(u.friendly_name || u.username || userId);
    out.push({ userId, name });
  }
  return out;
}

/** Almost all: every retained account except one. A single account still has to have watched. */
export const neededWatchers = (retained: number): number => (retained <= 0 ? 0 : Math.max(1, retained - 1));

/**
 * Which retained Tautulli accounts count as “watched”. An empty stored list is the default: every retained
 * account, including ones that appear later. Ids that are no longer retained are ignored.
 */
export function countingUsers(retained: CleanupUser[], selectedIds: number[]): CleanupUser[] {
  if (selectedIds.length === 0) return retained;
  const wanted = new Set(selectedIds);
  const chosen = retained.filter((u) => wanted.has(u.userId));
  return chosen.length === retained.length ? retained : chosen;
}

/** Tautulli marks a play watched at `watched_status === 1` when present; otherwise the percent the user chose. */
export function isWatched(row: { percent_complete?: unknown; watched_status?: unknown }, minPercent: number): boolean {
  if (row.watched_status === 1 || row.watched_status === '1') return true;
  const p = Number(row.percent_complete);
  return Number.isFinite(p) && p >= minPercent;
}

const kindOf = (media: 'movie' | 'show'): CleanupLibraryItem['kind'] => (media === 'movie' ? 'movie' : 'series');

/** Library positions by external id, so a play or a rating finds its title without scanning the whole library. */
interface LibraryIndex {
  library: CleanupLibraryItem[];
  tmdb: Map<number, number[]>;
  tvdb: Map<number, number[]>;
  imdb: Map<string, number[]>;
}

function indexLibrary(library: CleanupLibraryItem[]): LibraryIndex {
  const index: LibraryIndex = { library, tmdb: new Map(), tvdb: new Map(), imdb: new Map() };
  const add = <K>(map: Map<K, number[]>, key: K | null, position: number) => {
    if (key == null) return;
    const list = map.get(key);
    if (list) list.push(position);
    else map.set(key, [position]);
  };
  library.forEach((item, position) => {
    add(index.tmdb, item.ids.tmdbId, position);
    add(index.tvdb, item.ids.tvdbId, position);
    add(index.imdb, item.ids.imdbId || null, position);
  });
  return index;
}

/** The first library title (in library order) that `idsMatch` accepts; a match always shares at least one id value. */
function findItem(index: LibraryIndex, ids: MediaIds, kind?: CleanupLibraryItem['kind']): CleanupLibraryItem | undefined {
  if (!hasAnyId(ids)) return undefined;
  let best: number | undefined;
  const scan = (positions: number[] | undefined) => {
    for (const position of positions ?? []) {
      if (best !== undefined && position >= best) return;
      const item = index.library[position]!;
      if ((!kind || item.kind === kind) && idsMatch(item.ids, ids)) {
        best = position;
        return;
      }
    }
  };
  if (ids.tmdbId != null) scan(index.tmdb.get(ids.tmdbId));
  if (ids.tvdbId != null) scan(index.tvdb.get(ids.tvdbId));
  if (ids.imdbId) scan(index.imdb.get(ids.imdbId));
  return best === undefined ? undefined : index.library[best];
}

export function watchedMatches(
  library: CleanupLibraryItem[],
  users: CleanupUser[],
  rows: WatchRow[],
  minWatchers = neededWatchers(users.length),
): CleanupMatch[] {
  const need = minWatchers;
  if (need === 0) return [];
  const byUser = new Map<number, CleanupUser>(users.map((u) => [u.userId, u]));
  const index = indexLibrary(library);
  const watchers = new Map<string, Map<number, CleanupUser>>();
  for (const row of rows) {
    const user = byUser.get(row.userId);
    const item = findItem(index, row.ids, kindOf(row.media));
    if (!user || !item) continue;
    const set = watchers.get(item.id) ?? new Map();
    set.set(user.userId, user);
    watchers.set(item.id, set);
  }
  return library.flatMap((item) => {
    const seen = [...(watchers.get(item.id)?.values() ?? [])];
    return seen.length >= need ? [{ item, watchers: seen, plexRating: null, traktRating: null }] : [];
  });
}

/** A personal rating of 0 is "not rated". The user chooses the maximum that still counts as poor. */
export const isPoorRating = (rating: number, max: number): boolean => rating > 0 && rating <= max;

export function ratedMatches(library: CleanupLibraryItem[], ratings: RatingRow[], max: number): CleanupMatch[] {
  const plex = new Map<string, number>();
  const trakt = new Map<string, number>();
  const index = indexLibrary(library);
  for (const row of ratings) {
    if (!isPoorRating(row.rating, max)) continue;
    const item = findItem(index, row.ids, row.media ? kindOf(row.media) : undefined);
    if (!item) continue;
    const bag = row.source === 'plex' ? plex : trakt;
    const prev = bag.get(item.id);
    if (prev == null || row.rating < prev) bag.set(item.id, row.rating);
  }
  return library.flatMap((item) => {
    const plexRating = plex.get(item.id) ?? null;
    const traktRating = trakt.get(item.id) ?? null;
    return plexRating != null || traktRating != null ? [{ item, watchers: [], plexRating, traktRating }] : [];
  });
}
