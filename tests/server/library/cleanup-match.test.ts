import { describe, expect, it } from 'vitest';
import { idsMatch, normalizeImdb, parseMediaIds } from '../../../src/server/library/media-ids.js';
import { countingUsers, isPoorRating, isWatched, neededWatchers, ratedMatches, retainedUsers, watchedMatches, type CleanupLibraryItem } from '../../../src/server/library/cleanup-match.js';

const film = (id: number, ids: CleanupLibraryItem['ids']): CleanupLibraryItem => ({
  id: `radarr:movie:${id}`,
  service: 'radarr',
  kind: 'movie',
  title: `Film ${id}`,
  sizeBytes: 10,
  ids,
  titleKeys: [`radarr:movie:${id}`],
});

describe('media ids', () => {
  it('reads imdb, tmdb and tvdb guids out of a nested payload', () => {
    expect(parseMediaIds({ guid: 'plex://movie/abc', Guid: [{ id: 'tmdb://272' }, { id: 'imdb://tt0372784' }] })).toEqual({
      tmdbId: 272,
      imdbId: 'tt0372784',
      tvdbId: null,
    });
    expect(parseMediaIds('com.plexapp.agents.thetvdb://121361/6/1?lang=en')).toEqual({ tmdbId: null, imdbId: null, tvdbId: 121361 });
    expect(parseMediaIds({ movie: { ids: { tmdb: 272, imdb: 'tt0372784', tvdb: 0 } } })).toEqual({ tmdbId: 272, imdbId: 'tt0372784', tvdbId: null });
    expect(parseMediaIds('com.plexapp.agents.themoviedb://1375646?lang=en')).toEqual({ tmdbId: 1375646, imdbId: null, tvdbId: null });
  });

  it('normalises imdb ids and matches tmdb before imdb', () => {
    expect(normalizeImdb('0372784')).toBe('tt0372784');
    expect(idsMatch({ tmdbId: 1, imdbId: 'tt1', tvdbId: null }, { tmdbId: 1, imdbId: 'tt9', tvdbId: null })).toBe(true);
    expect(idsMatch({ tmdbId: 1, imdbId: 'tt1', tvdbId: null }, { tmdbId: 2, imdbId: 'tt1', tvdbId: null })).toBe(false);
    expect(idsMatch({ tmdbId: null, imdbId: 'tt1', tvdbId: null }, { tmdbId: null, imdbId: 'tt1', tvdbId: null })).toBe(true);
  });
});

describe('watch rules', () => {
  it('keeps active users with history and drops local, archived and silent accounts', () => {
    const users = retainedUsers([
      { user_id: 1, username: 'Ada', is_active: 1, keep_history: 1, is_archived: 0 },
      { user_id: 2, username: 'Bob', is_active: 1, keep_history: 1 },
      { user_id: 0, username: 'Local', is_active: 1, keep_history: 1 },
      { user_id: 3, username: 'Old', is_active: 1, keep_history: 1, is_archived: 1 },
      { user_id: 4, username: 'Mute', is_active: 1, keep_history: 0 },
    ]);
    expect(users.map((u) => u.userId)).toEqual([1, 2]);
  });

  it('asks for every retained account except one, and still one when there is only one account', () => {
    expect(neededWatchers(0)).toBe(0);
    expect(neededWatchers(1)).toBe(1);
    expect(neededWatchers(4)).toBe(3);
  });

  it('counts every retained account until the user picks a subset', () => {
    const retained = [
      { userId: 1, name: 'Ada' },
      { userId: 2, name: 'Bob' },
      { userId: 3, name: 'Chloé' },
    ];
    expect(countingUsers(retained, []).map((u) => u.userId)).toEqual([1, 2, 3]);
    expect(countingUsers(retained, [1, 3]).map((u) => u.userId)).toEqual([1, 3]);
    expect(countingUsers(retained, [1, 2, 3]).map((u) => u.userId)).toEqual([1, 2, 3]);
    expect(countingUsers(retained, [2, 99]).map((u) => u.userId)).toEqual([2]);
    expect(countingUsers(retained, [99])).toEqual([]);
  });

  it('lists a film watched by almost every chosen account, not every Tautulli account', () => {
    const library = [film(1, { tmdbId: 10, imdbId: null, tvdbId: null })];
    const retained = [
      { userId: 1, name: 'Ada' },
      { userId: 2, name: 'Bob' },
      { userId: 3, name: 'Chloé' },
    ];
    const rows = [
      { userId: 1, media: 'movie' as const, ids: { tmdbId: 10, imdbId: null, tvdbId: null } },
      { userId: 2, media: 'movie' as const, ids: { tmdbId: 10, imdbId: null, tvdbId: null } },
    ];
    const chosen = countingUsers(retained, [1, 3]);
    expect(watchedMatches(library, chosen, rows).map((m) => m.watchers.map((w) => w.name))).toEqual([['Ada']]);
  });

  it('treats watched_status 1 as watched, else the percent', () => {
    expect(isWatched({ watched_status: 1, percent_complete: 10 }, 85)).toBe(true);
    expect(isWatched({ percent_complete: 85 }, 85)).toBe(true);
    expect(isWatched({ percent_complete: 84 }, 85)).toBe(false);
  });

  it('lists a film watched by almost every retained account', () => {
    const library = [film(1, { tmdbId: 10, imdbId: null, tvdbId: null }), film(2, { tmdbId: 20, imdbId: null, tvdbId: null })];
    const users = [
      { userId: 1, name: 'Ada' },
      { userId: 2, name: 'Bob' },
      { userId: 3, name: 'Chloé' },
    ];
    const rows = [
      { userId: 1, media: 'movie' as const, ids: { tmdbId: 10, imdbId: null, tvdbId: null } },
      { userId: 2, media: 'movie' as const, ids: { tmdbId: 10, imdbId: null, tvdbId: null } },
      { userId: 1, media: 'movie' as const, ids: { tmdbId: 20, imdbId: null, tvdbId: null } },
    ];
    expect(watchedMatches(library, users, rows).map((m) => m.item.id)).toEqual(['radarr:movie:1']);
    expect(watchedMatches(library, users, rows)[0]?.watchers.map((w) => w.name)).toEqual(['Ada', 'Bob']);
  });

  it('uses an explicit watcher minimum in place of almost all', () => {
    const library = [film(1, { tmdbId: 10, imdbId: null, tvdbId: null }), film(2, { tmdbId: 20, imdbId: null, tvdbId: null })];
    const users = [
      { userId: 1, name: 'Ada' },
      { userId: 2, name: 'Bob' },
      { userId: 3, name: 'Chloé' },
    ];
    const rows = [
      { userId: 1, media: 'movie' as const, ids: { tmdbId: 10, imdbId: null, tvdbId: null } },
      { userId: 2, media: 'movie' as const, ids: { tmdbId: 10, imdbId: null, tvdbId: null } },
      { userId: 1, media: 'movie' as const, ids: { tmdbId: 20, imdbId: null, tvdbId: null } },
    ];
    expect(watchedMatches(library, users, rows, 1).map((m) => m.item.id)).toEqual(['radarr:movie:1', 'radarr:movie:2']);
    expect(watchedMatches(library, users, rows, 3).map((m) => m.item.id)).toEqual([]);
  });
});

describe('matching a large history', () => {
  it('matches 40 000 plays against 4 000 titles without scanning the library for each play', () => {
    const library = Array.from({ length: 4000 }, (_, i) => film(i, { tmdbId: i + 1, imdbId: null, tvdbId: null }));
    const users = [1, 2].map((userId) => ({ userId, name: `u${userId}` }));
    const rows = Array.from({ length: 40_000 }, (_, i) => ({ userId: (Math.floor(i / 5000) % 2) + 1, media: 'movie' as const, ids: { tmdbId: (i * 7) % 5000, imdbId: null, tvdbId: null } }));
    const started = performance.now();
    const matches = watchedMatches(library, users, rows, 2);
    expect(performance.now() - started).toBeLessThan(300);
    expect(matches.length).toBeGreaterThan(0);
  });

  it('keeps the first library title when two share an id, and still falls back to tvdb then imdb', () => {
    const first = film(1, { tmdbId: 5, imdbId: null, tvdbId: null });
    const second = film(2, { tmdbId: 5, imdbId: null, tvdbId: null });
    const byImdb = film(3, { tmdbId: null, imdbId: 'tt3', tvdbId: null });
    const users = [{ userId: 1, name: 'Ada' }];
    const rows = [
      { userId: 1, media: 'movie' as const, ids: { tmdbId: 5, imdbId: null, tvdbId: null } },
      { userId: 1, media: 'movie' as const, ids: { tmdbId: null, imdbId: 'tt3', tvdbId: null } },
      { userId: 1, media: 'movie' as const, ids: { tmdbId: 6, imdbId: 'tt3', tvdbId: null } },
    ];
    const ids = watchedMatches([first, second, byImdb], users, rows, 1).map((m) => m.item.id);
    expect(ids).toEqual([first.id, byImdb.id]);
  });
});

describe('poor ratings', () => {
  it('keeps a rating above 0 and at most the chosen maximum', () => {
    expect(isPoorRating(0, 4)).toBe(false);
    expect(isPoorRating(4, 4)).toBe(true);
    expect(isPoorRating(5, 4)).toBe(false);
  });

  it('lists a title when Plex or Trakt is at or under the maximum', () => {
    const library = [film(1, { tmdbId: 10, imdbId: null, tvdbId: null }), film(2, { tmdbId: 20, imdbId: null, tvdbId: null })];
    const matches = ratedMatches(
      library,
      [
        { source: 'plex', rating: 3, ids: { tmdbId: 10, imdbId: null, tvdbId: null } },
        { source: 'trakt', rating: 8, ids: { tmdbId: 20, imdbId: null, tvdbId: null } },
        { source: 'trakt', rating: 2, ids: { tmdbId: 10, imdbId: null, tvdbId: null } },
      ],
      4,
    );
    expect(matches).toEqual([
      expect.objectContaining({ item: expect.objectContaining({ id: 'radarr:movie:1' }), plexRating: 3, traktRating: 2 }),
    ]);
  });
});
