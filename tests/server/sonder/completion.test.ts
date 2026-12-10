import { describe, expect, it } from 'vitest';
import { upsertInstance } from '../../../src/server/arr/instances.js';
import { upsertIntegration } from '../../../src/server/integrations/store.js';
import { readCompletion } from '../../../src/server/sonder/completion.js';
import { updateSettings } from '../../../src/server/settings.js';
import { KEY, dbWithAccount } from '../auth/helpers.js';

const GiB = 1024 ** 3;

function tmdb(networks: Record<string, { movies: number[]; series: number[] }>, failing: string[] = []) {
  return (async (input: string) => {
    const url = new URL(String(input));
    const films = url.pathname.endsWith('/discover/movie');
    const id = films ? url.searchParams.get('with_watch_providers') : url.searchParams.get('with_networks');
    const key = [...Object.keys(networks)].find((k) => (k === 'apple-tv' ? (films ? '350' : '2552') : films ? '8' : '213') === id)!;
    if (failing.includes(key)) return new Response('no', { status: 500 });
    const ids = films ? networks[key]!.movies : networks[key]!.series;
    return Response.json({ page: 1, total_pages: 1, results: ids.map((n) => ({ id: n, title: `T${n}`, name: `T${n}`, release_date: '2020-01-01', first_air_date: '2020-01-01' })) });
  }) as unknown as typeof fetch;
}

async function world() {
  const db = await dbWithAccount();
  upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
  updateSettings(db, { completionNetworks: ['apple-tv', 'netflix'] });
  const title = db.prepare(`INSERT INTO titles (key, service, ref, title, size_bytes, tmdb_id) VALUES (?, ?, ?, ?, ?, ?)`);
  title.run('radarr:movie:1', 'radarr', '{"kind":"movie","movieId":1}', 'Film 1', 4 * GiB, 1);
  title.run('radarr:movie:2', 'radarr', '{"kind":"movie","movieId":2}', 'Film 2', 0, 2);
  title.run('sonarr:season:7:1', 'sonarr', '{"kind":"season","seriesId":7,"seasonNumber":1}', 'Series 100 S1', 10 * GiB, 100);
  title.run('sonarr:season:7:2', 'sonarr', '{"kind":"season","seriesId":7,"seasonNumber":2}', 'Series 100 S2', 6 * GiB, 100);
  return db;
}

describe('readCompletion', () => {
  it('counts what each followed network holds, queues and lacks, and the space it takes', async () => {
    const db = await world();
    const at = new Date().toISOString();
    const item = db.prepare(
      `INSERT INTO sonder_items (network_id, kind, tmdb_id, title, service, arr_id, quality_profile_id, status, created_at, updated_at) VALUES ('apple-tv', 'movie', 3, 'T3', 'radarr', 3, 4, 'estimated', ?, ?)`,
    );
    item.run(at, at);
    db.prepare(`INSERT INTO sonder_units (item_id, season_number, status, size_bytes) VALUES (1, NULL, 'estimated', ?)`).run(2 * GiB);
    const fetchImpl = tmdb({ 'apple-tv': { movies: [1, 2, 3, 4], series: [100, 101] }, netflix: { movies: [9], series: [] } });
    const result = await readCompletion(db, KEY, fetchImpl);
    expect(result.tmdb).toBe('ok');
    expect(result.networks.map((n) => n.id)).toEqual(['apple-tv', 'netflix']);
    const apple = result.networks[0]!;
    expect(apple.movies).toEqual({ total: 4, held: 1, queued: 2, heldBytes: 4 * GiB });
    expect(apple.series).toEqual({ total: 2, held: 1, queued: 0, heldBytes: 16 * GiB });
    expect(apple.estimatedBytes).toBe(2 * GiB);
    expect(apple.estimatedTitles).toBe(1);
    expect(apple.pendingTitles).toBe(0);
    // The torrent keeps seeding next to the library copy for the days the cleanup waits.
    expect(apple.seedBytes).toBe(2 * GiB);
    expect(apple.seedDays).toBe(30);
    expect(result.networks[1]!.movies).toEqual({ total: 1, held: 0, queued: 0, heldBytes: 0 });
    // The titles behind "held", one each, with the id of their service.
    expect(apple.library.map((l) => [l.kind, l.tmdbId, l.arrId, l.title, l.profileId])).toEqual([['movie', 1, 1, 'T1', null], ['series', 100, 7, 'T100', null]]);
    expect(result.networks[1]!.library).toEqual([]);
  });

  it('gives a library title the profile its service lists, and leaves out one already followed there', async () => {
    const db = await world();
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
    const base = tmdb({ 'apple-tv': { movies: [1], series: [] }, netflix: { movies: [1], series: [] } });
    const fetchImpl = (async (input: string) => {
      const url = new URL(String(input));
      if (url.hostname === 'radarr') return Response.json([{ id: 1, title: 'Film 1', tmdbId: 1, hasFile: true, qualityProfileId: 4 }]);
      return base(input);
    }) as unknown as typeof fetch;
    const at = new Date().toISOString();
    db.prepare(`INSERT INTO sonder_items (network_id, kind, tmdb_id, title, service, arr_id, quality_profile_id, status, created_at, updated_at) VALUES ('apple-tv', 'movie', 1, 'T1', 'radarr', 1, 4, 'estimated', ?, ?)`).run(at, at);
    const [apple, netflix] = (await readCompletion(db, KEY, fetchImpl)).networks;
    expect(apple!.library).toEqual([]);
    expect(netflix!.library.map((l) => [l.arrId, l.profileId])).toEqual([[1, 4]]);
  });

  it('gives each network the logo TMDB shows for it, and reads without one when TMDB gives none', async () => {
    const db = await world();
    const base = tmdb({ 'apple-tv': { movies: [1], series: [] }, netflix: { movies: [], series: [] } });
    const fetchImpl = (async (input: string) => {
      if (new URL(String(input)).pathname.endsWith('/watch/providers/movie')) {
        return Response.json({ results: [{ provider_id: 350, logo_path: '/apple.png' }, { provider_id: 8, logo_path: 'https://elsewhere/x.png' }] });
      }
      return base(input);
    }) as unknown as typeof fetch;
    expect((await readCompletion(db, KEY, fetchImpl)).networks.map((n) => n.logo)).toEqual(['/apple.png', null]);
    const without = await readCompletion(db, KEY, (async (input: string) => (String(input).includes('/watch/providers/') ? new Response('no', { status: 500 }) : base(input))) as unknown as typeof fetch);
    expect(without.networks.map((n) => [n.logo, n.error])).toEqual([[null, null], [null, null]]);
  });

  it('does not hold the networks back while the logos are read', async () => {
    const db = await world();
    const base = tmdb({ 'apple-tv': { movies: [1], series: [] }, netflix: { movies: [], series: [] } });
    let release = (): void => undefined;
    const asked = new Promise<void>((resolve) => (release = resolve));
    // The logos answer only once a network has been asked for: read one after the other, this would never end.
    const fetchImpl = (async (input: string) => {
      if (String(input).includes('/watch/providers/')) {
        await asked;
        return Response.json({ results: [{ provider_id: 350, logo_path: '/apple.png' }] });
      }
      release();
      return base(input);
    }) as unknown as typeof fetch;
    expect((await readCompletion(db, KEY, fetchImpl)).networks[0]!.logo).toBe('/apple.png');
  });

  it('counts no seed copy when the setting is off', async () => {
    const db = await world();
    updateSettings(db, { completionSeedCopy: false });
    const result = await readCompletion(db, KEY, tmdb({ 'apple-tv': { movies: [1], series: [] }, netflix: { movies: [], series: [] } }));
    expect(result.networks[0]).toMatchObject({ seedBytes: 0, seedDays: 0 });
  });

  it('keeps the other networks when one cannot be read, and follows none by default', async () => {
    const db = await world();
    const fetchImpl = tmdb({ 'apple-tv': { movies: [1], series: [] }, netflix: { movies: [9], series: [] } }, ['netflix']);
    const result = await readCompletion(db, KEY, fetchImpl);
    expect(result.networks[0]!.error).toBeNull();
    expect(result.networks[1]!.error).toMatch(/TMDB/);
    updateSettings(db, { completionNetworks: [] });
    expect((await readCompletion(db, KEY, fetchImpl)).networks).toEqual([]);
  });

  it('says TMDB is missing without calling it', async () => {
    const db = await dbWithAccount();
    updateSettings(db, { completionNetworks: ['apple-tv'] });
    const result = await readCompletion(db, KEY, (async () => Promise.reject(new Error('no call'))) as unknown as typeof fetch);
    expect(result).toEqual({ tmdb: 'unconfigured', networks: [] });
  });
});

describe('estimate counts', () => {
  it('counts a title without any version apart, and a launched release at its own size', async () => {
    const db = await world();
    const at = new Date().toISOString();
    const item = db.prepare(`INSERT INTO sonder_items (id, network_id, kind, tmdb_id, title, service, arr_id, quality_profile_id, status, created_at, updated_at) VALUES (?, 'apple-tv', 'movie', ?, 'T', 'radarr', ?, 4, ?, ?, ?)`);
    item.run(1, 3, 3, 'estimated', at, at);
    item.run(2, 4, 4, 'estimated', at, at);
    item.run(3, 5, 5, 'error', at, at);
    const unit = db.prepare(`INSERT INTO sonder_units (id, item_id, season_number, status, size_bytes) VALUES (?, ?, NULL, ?, ?)`);
    unit.run(1, 1, 'estimated', 2 * GiB);
    unit.run(2, 2, 'none', 0);
    unit.run(3, 3, 'error', null);
    db.prepare(`INSERT INTO sonder_choices (unit_id, position, release_json, grabbed_at) VALUES (1, 0, ?, NULL), (1, 1, ?, ?)`).run(JSON.stringify({ sizeBytes: 2 * GiB }), JSON.stringify({ sizeBytes: 7 * GiB }), at);
    const apple = (await readCompletion(db, KEY, tmdb({ 'apple-tv': { movies: [3, 4, 5], series: [] }, netflix: { movies: [], series: [] } }))).networks[0]!;
    expect(apple).toMatchObject({ estimatedBytes: 7 * GiB, seedBytes: 7 * GiB, estimatedTitles: 1, unpricedTitles: 2, pendingTitles: 0 });
  });
});
