import { describe, expect, it } from 'vitest';
import { upsertInstance } from '../../../src/server/arr/instances.js';
import { adoptHeld } from '../../../src/server/sonder/adopt.js';
import type { SonderCatalog } from '../../../src/shared/types.js';
import { KEY, dbWithAccount } from '../auth/helpers.js';

const title = (tmdbId: number, name: string, over: Partial<SonderCatalog['series'][number]> = {}) => ({ tmdbId, title: name, year: 2023, inLibrary: true, tracked: false, poster: '/p.jpg', popularity: 3, rating: 8, votes: 9, ...over });
const catalog = (over: Partial<SonderCatalog>): SonderCatalog => ({ networkId: 'apple-tv', truncated: false, movies: [], series: [], ...over });

async function world() {
  const db = await dbWithAccount();
  upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', apiKey: 'SONARR-KEY' });
  upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
  const row = db.prepare(`INSERT INTO titles (key, service, ref, title, size_bytes, tmdb_id) VALUES (?, ?, ?, ?, ?, ?)`);
  row.run('sonarr:season:7:1', 'sonarr', '{"kind":"season","seriesId":7,"seasonNumber":1}', 'Silo - Season 1', 0, null);
  row.run('sonarr:season:8:1', 'sonarr', '{"kind":"season","seriesId":8,"seasonNumber":1}', 'Complete - Season 1', 5, 21);
  row.run('radarr:movie:3', 'radarr', '{"kind":"movie","movieId":3}', 'Empty', 0, 30);
  const calls: string[] = [];
  const fetchImpl = (async (input: string) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.pathname === '/api/v3/series/7') return Response.json({ id: 7, title: 'Silo', year: 2023, tvdbId: 88, qualityProfileId: 2, seasons: [{ seasonNumber: 0 }, { seasonNumber: 1 }, { seasonNumber: 2 }] });
    if (url.pathname === '/api/v3/movie/3') return Response.json({ id: 3, title: 'Empty', year: 2020, qualityProfileId: 4 });
    return new Response('missing', { status: 404 });
  }) as unknown as typeof fetch;
  return { db, fetchImpl, calls };
}

describe('adoptHeld', () => {
  it('follows what Radarr or Sonarr holds without a file, however it got there', async () => {
    const { db, fetchImpl } = await world();
    const n = await adoptHeld(db, KEY, catalog({ movies: [title(30, 'Empty')], series: [title(20, 'Silo'), title(21, 'Complete')] }), fetchImpl, new Date());
    expect(n).toBe(2);
    expect(db.prepare('SELECT kind, tmdb_id, arr_id, quality_profile_id, network_id FROM sonder_items ORDER BY kind').all()).toEqual([
      { kind: 'movie', tmdb_id: 30, arr_id: 3, quality_profile_id: 4, network_id: 'apple-tv' },
      { kind: 'series', tmdb_id: 20, arr_id: 7, quality_profile_id: 2, network_id: 'apple-tv' },
    ]);
    expect(db.prepare(`SELECT season_number FROM sonder_units WHERE item_id = (SELECT id FROM sonder_items WHERE tmdb_id = 20) ORDER BY season_number`).all()).toEqual([{ season_number: 1 }, { season_number: 2 }]);
  });

  it('leaves alone a title already followed, one with a file, and one it cannot match', async () => {
    const { db, fetchImpl, calls } = await world();
    const n = await adoptHeld(db, KEY, catalog({ series: [title(20, 'Silo', { tracked: true }), title(21, 'Complete'), title(22, 'Unknown')] }), fetchImpl, new Date());
    expect(n).toBe(0);
    // Only the two lists: no title is asked about.
    expect(calls).toEqual(['/api/v3/movie', '/api/v3/series']);
  });

  it('does not fail the read when the service does not answer', async () => {
    const { db } = await world();
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await adoptHeld(db, KEY, catalog({ series: [title(20, 'Silo')] }), down, new Date())).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM sonder_items').get()).toEqual({ n: 0 });
  });
});
