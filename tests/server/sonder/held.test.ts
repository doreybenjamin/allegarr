import { describe, expect, it } from 'vitest';
import { upsertInstance } from '../../../src/server/arr/instances.js';
import { upsertIntegration } from '../../../src/server/integrations/store.js';
import { adoptHeld } from '../../../src/server/sonder/adopt.js';
import { readCatalog } from '../../../src/server/sonder/catalog.js';
import { KEY, dbWithAccount } from '../auth/helpers.js';

/** Nothing in `titles`: the library read keeps only what has a file. */
async function world() {
  const db = await dbWithAccount();
  upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
  upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', apiKey: 'SONARR-KEY' });
  upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
  const state = { calls: [] as string[], sonarrDown: false };
  const silo = { id: 7, title: 'Silo', year: 2023, tmdbId: 20, tvdbId: 88, qualityProfileId: 2, seasons: [{ seasonNumber: 1 }], statistics: { episodeFileCount: 0, sizeOnDisk: 0 } };
  const fetchImpl = (async (input: string) => {
    const url = new URL(String(input));
    if (url.hostname === 'api.themoviedb.org') {
      const films = url.pathname.endsWith('/movie');
      const results = films
        ? [{ id: 30, title: 'Empty', release_date: '2020-01-01' }]
        : [{ id: 20, name: 'Silo', first_air_date: '2023-01-01' }, { id: 21, name: 'No number', first_air_date: '2023-01-01' }, { id: 22, name: 'Missing', first_air_date: '2023-01-01' }];
      return Response.json({ page: 1, total_pages: 1, results });
    }
    state.calls.push(url.pathname);
    if (url.hostname === 'sonarr' && state.sonarrDown) throw new TypeError('fetch failed');
    if (url.pathname === '/api/v3/series') return Response.json([silo, { ...silo, id: 9, title: 'No number', tmdbId: 0 }]);
    if (url.pathname === '/api/v3/movie') return Response.json([{ id: 3, title: 'Empty', year: 2020, tmdbId: 30, qualityProfileId: 4, hasFile: false, sizeOnDisk: 0 }]);
    if (url.pathname === '/api/v3/series/7') return Response.json(silo);
    return new Response('missing', { status: 404 });
  }) as unknown as typeof fetch;
  return { db, fetchImpl, state };
}

describe('titles Radarr or Sonarr hold without a file', () => {
  it('are marked as held in the catalogue, though the library read does not keep them', async () => {
    const { db, fetchImpl } = await world();
    const catalog = await readCatalog(db, KEY, 'apple-tv', fetchImpl);
    expect(catalog.series.map((t) => [t.title, t.inLibrary])).toEqual([['Missing', false], ['No number', true], ['Silo', true]]);
    expect(catalog.movies.map((t) => t.inLibrary)).toEqual([true]);
  });

  it('are read once for a few minutes, and again on request', async () => {
    const { db, fetchImpl, state } = await world();
    await readCatalog(db, KEY, 'apple-tv', fetchImpl);
    await readCatalog(db, KEY, 'apple-tv', fetchImpl);
    expect(state.calls.filter((p) => p === '/api/v3/series')).toHaveLength(1);
    await readCatalog(db, KEY, 'apple-tv', fetchImpl, true);
    expect(state.calls.filter((p) => p === '/api/v3/series')).toHaveLength(2);
  });

  it('are followed like the others', async () => {
    const { db, fetchImpl } = await world();
    const catalog = await readCatalog(db, KEY, 'apple-tv', fetchImpl);
    await adoptHeld(db, KEY, { ...catalog, movies: [], series: catalog.series.filter((t) => t.title === 'Silo') }, fetchImpl, new Date());
    expect(db.prepare('SELECT tmdb_id, arr_id FROM sonder_items').all()).toEqual([{ tmdb_id: 20, arr_id: 7 }]);
  });

  it('leaves the catalogue readable when a service does not answer', async () => {
    const { db, fetchImpl, state } = await world();
    state.sonarrDown = true;
    const catalog = await readCatalog(db, KEY, 'apple-tv', fetchImpl);
    expect(catalog.series.every((t) => !t.inLibrary)).toBe(true);
    expect(catalog.movies[0]?.inLibrary).toBe(true);
  });
});
