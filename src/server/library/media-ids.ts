/** External ids used to match Radarr/Sonarr titles to Tautulli, Plex and Trakt. Never a title string. */

export interface MediaIds {
  tmdbId: number | null;
  imdbId: string | null;
  tvdbId: number | null;
}

export const emptyIds = (): MediaIds => ({ tmdbId: null, imdbId: null, tvdbId: null });

export const hasAnyId = (ids: MediaIds): boolean => ids.tmdbId != null || ids.tvdbId != null || !!ids.imdbId;

/** `tt123` from `tt123`, `123`, `imdb://tt123`. Anything else is dropped. */
export function normalizeImdb(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim().toLowerCase().replace(/^imdb:\/\//, '');
  if (!t) return null;
  const id = t.startsWith('tt') ? t : /^\d+$/.test(t) ? `tt${t}` : t;
  return /^tt\d+$/.test(id) ? id : null;
}

function takeNamed(ids: MediaIds, key: string, value: unknown): void {
  if (value == null || value === '') return;
  const k = key.toLowerCase().replace(/_/g, '');
  if ((k === 'imdb' || k === 'imdbid') && !ids.imdbId) ids.imdbId = normalizeImdb(String(value));
  if (k === 'tmdb' || k === 'tmdbid') {
    const n = Number(value);
    if (ids.tmdbId == null && Number.isInteger(n) && n > 0) ids.tmdbId = n;
  }
  if (k === 'tvdb' || k === 'tvdbid') {
    const n = Number(value);
    if (ids.tvdbId == null && Number.isInteger(n) && n > 0) ids.tvdbId = n;
  }
}

function takeGuid(ids: MediaIds, raw: string): void {
  const plex = /com\.plexapp\.agents\.(themoviedb|thetvdb|imdb):\/\/([^/?#]+)/i.exec(raw);
  if (plex) {
    const kind = plex[1]!.toLowerCase();
    takeNamed(ids, kind === 'themoviedb' ? 'tmdb' : kind === 'thetvdb' ? 'tvdb' : 'imdb', plex[2]);
  }
  const m = /(?:imdb|tmdb|tvdb):\/\/[^\s"'<>?,#]+/i.exec(raw);
  const token = (m?.[0] ?? (/^(imdb|tmdb|tvdb):\/\/.+/i.test(raw) ? raw : '')).trim();
  if (!token) return;
  const [kind, value] = token.split('://');
  if (!value) return;
  takeNamed(ids, kind!.toLowerCase(), value.split(/[/?#]/)[0]);
}

/** Walks a JSON value and keeps the first imdb/tmdb/tvdb guid or named field of each kind. */
export function parseMediaIds(value: unknown): MediaIds {
  const ids = emptyIds();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') takeGuid(ids, v);
    else if (Array.isArray(v)) for (const item of v) walk(item);
    else if (v && typeof v === 'object') {
      for (const [k, item] of Object.entries(v as Record<string, unknown>)) {
        takeNamed(ids, k, item);
        walk(item);
      }
    }
  };
  walk(value);
  return ids;
}

/** IDs as Radarr and Sonarr put them on a film or a series. */
export function arrMediaIds(row: { tmdbId?: unknown; imdbId?: unknown; tvdbId?: unknown }): MediaIds {
  return parseMediaIds({ tmdbId: row.tmdbId, imdbId: row.imdbId, tvdbId: row.tvdbId });
}

export function mergeIds(a: MediaIds, b: MediaIds): MediaIds {
  return { tmdbId: a.tmdbId ?? b.tmdbId, imdbId: a.imdbId ?? b.imdbId, tvdbId: a.tvdbId ?? b.tvdbId };
}

/**
 * Same work when both sides share a tmdb id, else a tvdb id, else an imdb id.
 * Two different tmdb ids never match even if the imdb id is the same.
 */
export function idsMatch(a: MediaIds, b: MediaIds): boolean {
  if (a.tmdbId != null && b.tmdbId != null) return a.tmdbId === b.tmdbId;
  if (a.tvdbId != null && b.tvdbId != null) return a.tvdbId === b.tvdbId;
  if (a.imdbId && b.imdbId) return a.imdbId === b.imdbId;
  return false;
}
