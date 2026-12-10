import { seriesTitleOf } from '../arr/season-title.js';
import type { Db } from '../db/index.js';
import { EPISODE_KEY_LIKE } from './sync.js';
import type { CleanupLibraryItem } from './cleanup-match.js';
import { emptyIds, normalizeImdb, type MediaIds } from './media-ids.js';

interface TitleRow {
  key: string;
  service: 'radarr' | 'sonarr';
  ref: string;
  title: string;
  size_bytes: number | null;
  tmdb_id: number | null;
  imdb_id: string | null;
  tvdb_id: number | null;
}

const idsOf = (row: TitleRow): MediaIds => ({
  tmdbId: row.tmdb_id,
  imdbId: normalizeImdb(row.imdb_id),
  tvdbId: row.tvdb_id,
});

/** Films stay one row; Sonarr seasons of the same series become one series with the summed size. */
export function libraryCleanupItems(db: Db): CleanupLibraryItem[] {
  const rows = db
    .prepare(
      `SELECT key, service, ref, title, size_bytes, tmdb_id, imdb_id, tvdb_id FROM titles
       WHERE key NOT LIKE ? ORDER BY title`,
    )
    .all(EPISODE_KEY_LIKE) as TitleRow[];
  const movies: CleanupLibraryItem[] = [];
  const series = new Map<number, CleanupLibraryItem>();
  for (const row of rows) {
    const ref = JSON.parse(row.ref) as { kind?: string; movieId?: number; seriesId?: number };
    if (row.service === 'radarr' && ref.kind === 'movie' && typeof ref.movieId === 'number') {
      movies.push({
        id: `radarr:movie:${ref.movieId}`,
        service: 'radarr',
        kind: 'movie',
        title: row.title,
        sizeBytes: row.size_bytes ?? 0,
        ids: idsOf(row),
        titleKeys: [row.key],
      });
      continue;
    }
    if (row.service === 'sonarr' && typeof ref.seriesId === 'number') {
      const id = `sonarr:series:${ref.seriesId}`;
      const existing = series.get(ref.seriesId);
      if (existing) {
        existing.sizeBytes += row.size_bytes ?? 0;
        existing.titleKeys.push(row.key);
        existing.ids = {
          tmdbId: existing.ids.tmdbId ?? idsOf(row).tmdbId,
          imdbId: existing.ids.imdbId ?? idsOf(row).imdbId,
          tvdbId: existing.ids.tvdbId ?? idsOf(row).tvdbId,
        };
      } else {
        series.set(ref.seriesId, {
          id,
          service: 'sonarr',
          kind: 'series',
          title: seriesTitleOf(row.title),
          sizeBytes: row.size_bytes ?? 0,
          ids: idsOf(row),
          titleKeys: [row.key],
        });
      }
    }
  }
  return [...movies, ...series.values()];
}

export function emptyMediaIds(): MediaIds {
  return emptyIds();
}
