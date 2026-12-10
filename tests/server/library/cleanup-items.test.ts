import { describe, expect, it } from 'vitest';
import { openDb } from '../../../src/server/db/index.js';
import { libraryCleanupItems } from '../../../src/server/library/cleanup-items.js';

describe('libraryCleanupItems', () => {
  it('keeps films as one row and collapses Sonarr seasons into one series', () => {
    const db = openDb(':memory:');
    db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes, tmdb_id, imdb_id, tvdb_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
      'radarr:movie:1', 'radarr', JSON.stringify({ kind: 'movie', movieId: 1 }), 'Colony (2026)', 10, 1375646, 'tt34385135', null,
    );
    db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes, tmdb_id, imdb_id, tvdb_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
      'sonarr:season:166:1', 'sonarr', JSON.stringify({ kind: 'season', seriesId: 166, seasonNumber: 1 }), 'The Dark Crystal: Age of Resistance - Season 1', 40, 71809, 'tt6905542', 361549,
    );
    db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes, tmdb_id) VALUES (?, ?, ?, ?, ?, ?)").run(
      'sonarr:season:166:2', 'sonarr', JSON.stringify({ kind: 'season', seriesId: 166, seasonNumber: 2 }), 'The Dark Crystal: Age of Resistance - Season 2', 30, null,
    );
    const items = libraryCleanupItems(db);
    expect(items).toEqual([
      expect.objectContaining({
        id: 'radarr:movie:1',
        kind: 'movie',
        title: 'Colony (2026)',
        sizeBytes: 10,
        ids: { tmdbId: 1375646, imdbId: 'tt34385135', tvdbId: null },
      }),
      expect.objectContaining({
        id: 'sonarr:series:166',
        kind: 'series',
        title: 'The Dark Crystal: Age of Resistance',
        sizeBytes: 70,
        ids: { tmdbId: 71809, imdbId: 'tt6905542', tvdbId: 361549 },
        titleKeys: ['sonarr:season:166:1', 'sonarr:season:166:2'],
      }),
    ]);
  });
});
