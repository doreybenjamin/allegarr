import { describe, expect, it } from 'vitest';
import { upsertInstance } from '../../../src/server/arr/instances.js';
import { upsertIntegration } from '../../../src/server/integrations/store.js';
import { addSelection } from '../../../src/server/sonder/add.js';
import { KEY, dbWithAccount } from '../auth/helpers.js';

const movie = (id: number, title: string) => ({ id, title, release_date: '2024-01-01', name: title });

function world(opts: { failSecond?: boolean } = {}) {
  const posts: unknown[] = [];
  let moviesPosted = 0;
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === 'api.themoviedb.org') {
      const names = url.pathname.endsWith('/movie') ? [movie(10, 'Witness'), movie(11, 'Suite')] : [];
      return Response.json({ page: 1, total_pages: 1, results: names });
    }
    if (url.pathname.endsWith('/qualityprofile')) return Response.json([{ id: 4, name: 'HD' }, { id: 5, name: 'Light' }]);
    if (url.pathname.endsWith('/rootfolder')) return Response.json([{ path: '/data/films', accessible: true }]);
    if (url.pathname.endsWith('/tag')) return Response.json([{ id: 1, label: '4k' }, { id: 2, label: 'fr' }]);
    if (url.pathname.endsWith('/movie/lookup')) return Response.json([{ tmdbId: 10, title: 'Witness', year: 2024 }, { tmdbId: 11, title: 'Suite', year: 2025 }]);
    if (url.pathname === '/api/v3/movie' && init?.method === 'POST') {
      moviesPosted += 1;
      posts.push(JSON.parse(String(init.body)));
      if (opts.failSecond && moviesPosted === 2) return new Response('no', { status: 500 });
      const body = posts.at(-1) as { tmdbId: number };
      return Response.json({ id: 100 + body.tmdbId });
    }
    if (url.pathname === '/api/v3/movie') return Response.json([]);
    return new Response('missing', { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl, posts };
}

const pick = (ids: number[], qualityProfileId = 4) => ({ rootFolder: '/data/films', items: ids.map((tmdbId) => ({ tmdbId, qualityProfileId })) });

describe('addSelection', () => {
  it('adds a series with monitoring and search off', async () => {
    const db = await dbWithAccount();
    upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', apiKey: 'SONARR-KEY' });
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    const posts: unknown[] = [];
    const fetchImpl = (async (input: string, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === 'api.themoviedb.org') {
        const results = url.pathname.endsWith('/tv') ? [{ id: 20, name: 'Silo', first_air_date: '2023-05-01' }] : [];
        return Response.json({ page: 1, total_pages: 1, results });
      }
      if (url.pathname.endsWith('/qualityprofile')) return Response.json([{ id: 2, name: 'HD' }]);
      if (url.pathname.endsWith('/rootfolder')) return Response.json([{ path: '/tv', accessible: true }]);
      if (url.pathname.endsWith('/tag')) return Response.json([{ id: 3, label: 'anime' }]);
      if (url.pathname.endsWith('/series/lookup')) return Response.json([{ tmdbId: 20, tvdbId: 88, title: 'Silo', year: 2023, seasons: [{ seasonNumber: 0 }, { seasonNumber: 1 }] }]);
      if (url.pathname === '/api/v3/series' && init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return Response.json({ id: 9 });
      }
      if (url.pathname === '/api/v3/series') return Response.json([]);
      return new Response('missing', { status: 404 });
    }) as unknown as typeof fetch;
    const { added, skipped } = await addSelection(db, KEY, { networkId: 'apple-tv', series: { rootFolder: '/tv', tags: [3], items: [{ tmdbId: 20, qualityProfileId: 2 }] } }, fetchImpl);
    expect(added).toEqual([{ kind: 'series', tmdbId: 20, title: 'Silo' }]);
    expect(skipped).toEqual([]);
    expect(posts[0]).toMatchObject({
      tvdbId: 88,
      monitored: false,
      tags: [3],
      seasonFolder: true,
      addOptions: { searchForMissingEpisodes: false, searchForCutoffUnmetEpisodes: false, monitor: 'none' },
      seasons: [{ seasonNumber: 1, monitored: false }],
    });
    expect(db.prepare('SELECT season_number FROM sonder_units').all()).toEqual([{ season_number: 1 }]);
  });

  it('adds one film with search and monitoring off, no tag unless asked', async () => {
    const db = await dbWithAccount();
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    const ok = world();
    const { added } = await addSelection(db, KEY, { networkId: 'apple-tv', movies: pick([10]) }, ok.fetchImpl);
    expect(added).toEqual([{ kind: 'movie', tmdbId: 10, title: 'Witness' }]);
    expect(ok.posts[0]).toMatchObject({ tmdbId: 10, monitored: false, minimumAvailability: 'released', addOptions: { searchForMovie: false }, tags: [], qualityProfileId: 4, rootFolderPath: '/data/films' });
    expect(JSON.stringify(ok.posts[0])).not.toContain('RADARR-KEY');
    const row = db.prepare('SELECT status, arr_id FROM sonder_items').get() as { status: string; arr_id: number };
    expect(row).toEqual({ status: 'added', arr_id: 110 });
    expect((db.prepare('SELECT status FROM sonder_units').get() as { status: string }).status).toBe('pending');
  });

  it('goes on with the next titles when one fails, and names the one that failed', async () => {
    const db = await dbWithAccount();
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    const failing = world({ failSecond: true });
    const { added, skipped } = await addSelection(db, KEY, { networkId: 'apple-tv', movies: pick([10, 11]) }, failing.fetchImpl);
    expect(added.map((a) => a.tmdbId)).toEqual([10]);
    expect(skipped).toEqual([{ kind: 'movie', tmdbId: 11, title: 'Suite', reason: expect.stringMatching(/./) }]);
    expect(db.prepare('SELECT tmdb_id FROM sonder_items').all()).toEqual([{ tmdb_id: 10 }]);
  });

  it('follows a series Sonarr already holds without adding it again, and adds the ones behind it', async () => {
    const db = await dbWithAccount();
    upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', apiKey: 'SONARR-KEY' });
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    const posts: { tvdbId: number }[] = [];
    const fetchImpl = (async (input: string, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === 'api.themoviedb.org') {
        const results = url.pathname.endsWith('/tv') ? [{ id: 20, name: 'Silo', first_air_date: '2023-05-01' }, { id: 21, name: 'Severance', first_air_date: '2022-02-01' }] : [];
        return Response.json({ page: 1, total_pages: 1, results });
      }
      if (url.pathname.endsWith('/qualityprofile')) return Response.json([{ id: 2, name: 'HD' }]);
      if (url.pathname.endsWith('/rootfolder')) return Response.json([{ path: '/tv', accessible: true }]);
      if (url.pathname.endsWith('/tag')) return Response.json([]);
      if (url.pathname.endsWith('/series/lookup')) {
        return Response.json([
          { tmdbId: 20, tvdbId: 88, title: 'Silo', seasons: [{ seasonNumber: 1 }] },
          { tmdbId: 21, tvdbId: 89, title: 'Severance', seasons: [{ seasonNumber: 1 }] },
        ]);
      }
      if (url.pathname === '/api/v3/series' && init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return Response.json({ id: 9 });
      }
      if (url.pathname === '/api/v3/series') return Response.json(url.searchParams.get('tvdbId') === '88' ? [{ id: 1, title: 'Silo', qualityProfileId: 7 }] : []);
      return new Response('missing', { status: 404 });
    }) as unknown as typeof fetch;
    const { added, skipped } = await addSelection(db, KEY, { networkId: 'apple-tv', series: { rootFolder: '/tv', items: [{ tmdbId: 20, qualityProfileId: 2 }, { tmdbId: 21, qualityProfileId: 2 }] } }, fetchImpl);
    expect(added).toEqual([{ kind: 'series', tmdbId: 20, title: 'Silo' }, { kind: 'series', tmdbId: 21, title: 'Severance' }]);
    expect(skipped).toEqual([]);
    // The one already there keeps the profile Sonarr gives it, not the one checked here.
    expect(db.prepare('SELECT tmdb_id, quality_profile_id FROM sonder_items ORDER BY tmdb_id').all()).toEqual([{ tmdb_id: 20, quality_profile_id: 7 }, { tmdb_id: 21, quality_profile_id: 2 }]);
    // Only the one Sonarr lacked is posted; the other is tracked with the id Sonarr gave it, and gets its estimate.
    expect(posts.map((p) => p.tvdbId)).toEqual([89]);
    expect(db.prepare('SELECT tmdb_id, arr_id FROM sonder_items ORDER BY tmdb_id').all()).toEqual([{ tmdb_id: 20, arr_id: 1 }, { tmdb_id: 21, arr_id: 9 }]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM sonder_units WHERE item_id = (SELECT id FROM sonder_items WHERE tmdb_id = 20)').get()).toEqual({ n: 1 });
  });

  it('stops asking a service that does not answer, and says the rest was not tried', async () => {
    const db = await dbWithAccount();
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    const ok = world();
    let lookups = 0;
    const fetchImpl = (async (input: string, init?: RequestInit) => {
      if (new URL(String(input)).pathname.endsWith('/movie/lookup')) {
        lookups += 1;
        throw new TypeError('fetch failed');
      }
      return ok.fetchImpl(input, init);
    }) as unknown as typeof fetch;
    const { added, skipped } = await addSelection(db, KEY, { networkId: 'apple-tv', movies: pick([10, 11]) }, fetchImpl);
    expect(added).toEqual([]);
    expect(lookups).toBe(1);
    expect(skipped.map((s) => s.tmdbId)).toEqual([10, 11]);
    expect(skipped[1]?.reason).toMatch(/not tried/i);
  });

  it('keeps the cover, the popularity and the rating of what it adds', async () => {
    const db = await dbWithAccount();
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    const ok = world();
    const fetchImpl = (async (input: string, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === 'api.themoviedb.org' && url.pathname.endsWith('/movie')) {
        return Response.json({ page: 1, total_pages: 1, results: [{ ...movie(10, 'Witness'), poster_path: '/tem.jpg', popularity: 42.5, vote_average: 7.26, vote_count: 310 }] });
      }
      return ok.fetchImpl(input, init);
    }) as unknown as typeof fetch;
    await addSelection(db, KEY, { networkId: 'apple-tv', movies: pick([10]) }, fetchImpl);
    expect(db.prepare('SELECT poster, popularity, rating, votes FROM sonder_items').get()).toEqual({ poster: '/tem.jpg', popularity: 42.5, rating: 7.3, votes: 310 });
  });

  it('refuses a title that is not on the network, and asks Radarr nothing but its list', async () => {
    const db = await dbWithAccount();
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    const calls: string[] = [];
    const fetchImpl = (async (input: string) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('themoviedb')) return Response.json({ page: 1, total_pages: 1, results: [] });
      return new Response('no', { status: 500 });
    }) as unknown as typeof fetch;
    await expect(addSelection(db, KEY, { networkId: 'apple-tv', movies: pick([99]) }, fetchImpl)).rejects.toThrow(/network shown/);
    expect(calls.filter((u) => u.includes('radarr'))).toEqual(['http://radarr:7878/api/v3/movie']);
  });

  it('refuses a second confirmation while one is running, and a selection above the limit with its own code', async () => {
    const db = await dbWithAccount();
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    const ok = world();
    const request = { networkId: 'apple-tv', movies: pick([10]) };
    const first = addSelection(db, KEY, request, ok.fetchImpl);
    await expect(addSelection(db, KEY, request, ok.fetchImpl)).rejects.toMatchObject({ code: 'BUSY' });
    await first;
    expect(ok.posts).toHaveLength(1);
    const many = Array.from({ length: 81 }, (_, i) => i + 1);
    await expect(addSelection(db, KEY, { networkId: 'apple-tv', movies: { rootFolder: '/data/films', items: many.map((tmdbId) => ({ tmdbId, qualityProfileId: 4 })) } }, ok.fetchImpl)).rejects.toMatchObject({ code: 'TOO_MANY' });
  });

  it('adds each film with the profile chosen for it', async () => {
    const db = await dbWithAccount();
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    const ok = world();
    await addSelection(
      db,
      KEY,
      { networkId: 'apple-tv', movies: { rootFolder: '/data/films', items: [{ tmdbId: 10, qualityProfileId: 4 }, { tmdbId: 11, qualityProfileId: 5 }] } },
      ok.fetchImpl,
    );
    expect(ok.posts.map((p) => (p as { tmdbId: number; qualityProfileId: number }).qualityProfileId)).toEqual([4, 5]);
    expect(db.prepare('SELECT tmdb_id, quality_profile_id FROM sonder_items ORDER BY tmdb_id').all()).toEqual([
      { tmdb_id: 10, quality_profile_id: 4 },
      { tmdb_id: 11, quality_profile_id: 5 },
    ]);
  });

  it('refuses the whole selection, before any add, when one title has a profile the service does not list', async () => {
    const db = await dbWithAccount();
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    const ok = world();
    await expect(
      addSelection(db, KEY, { networkId: 'apple-tv', movies: { rootFolder: '/data/films', items: [{ tmdbId: 10, qualityProfileId: 4 }, { tmdbId: 11, qualityProfileId: 99 }] } }, ok.fetchImpl),
    ).rejects.toThrow(/profil/);
    expect(ok.posts).toHaveLength(0);
  });

  it('refuses the whole selection, before any add, when a tag is not one the service lists', async () => {
    const db = await dbWithAccount();
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    const ok = world();
    await expect(addSelection(db, KEY, { networkId: 'apple-tv', movies: { ...pick([10]), tags: [1, 99] } }, ok.fetchImpl)).rejects.toThrow(/tag/);
    expect(ok.posts).toHaveLength(0);
    await addSelection(db, KEY, { networkId: 'apple-tv', movies: { ...pick([10]), tags: [1, 2] } }, ok.fetchImpl);
    expect(ok.posts[0]).toMatchObject({ tags: [1, 2] });
  });
});
