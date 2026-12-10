import { describe, expect, it } from 'vitest';
import { upsertInstance } from '../../../src/server/arr/instances.js';
import { syncProfiles } from '../../../src/server/sonder/sync-profiles.js';
import { KEY, dbWithAccount } from '../auth/helpers.js';

const BEFORE = '2020-01-01T00:00:00.000Z';

async function world(list: unknown[]) {
  const db = await dbWithAccount();
  upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', apiKey: 'SONARR-KEY' });
  const methods: string[] = [];
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    methods.push(init?.method ?? 'GET');
    return new URL(String(input)).pathname === '/api/v3/series' ? Response.json(list) : new Response('missing', { status: 404 });
  }) as unknown as typeof fetch;
  db.prepare(
    `INSERT INTO sonder_items (id, network_id, kind, tmdb_id, title, service, arr_id, quality_profile_id, status, created_at, updated_at) VALUES (1, 'apple-tv', 'series', 20, 'Silo', 'sonarr', 7, 9, 'estimated', ?, ?)`,
  ).run(BEFORE, BEFORE);
  db.prepare(`INSERT INTO sonder_units (id, item_id, season_number, status, size_bytes) VALUES (1, 1, 1, 'estimated', 100)`).run();
  db.prepare(`INSERT INTO sonder_choices (unit_id, position, release_json) VALUES (1, 0, '{}')`).run();
  const item = () => db.prepare('SELECT quality_profile_id AS profile, status FROM sonder_items').get();
  const unit = () => db.prepare('SELECT status, size_bytes AS size FROM sonder_units').get();
  const choices = () => (db.prepare('SELECT COUNT(*) AS n FROM sonder_choices').get() as { n: number }).n;
  return { db, fetchImpl, methods, item, unit, choices };
}

const silo = (over: Record<string, unknown> = {}) => ({ id: 7, title: 'Silo', tmdbId: 20, qualityProfileId: 6, statistics: { episodeFileCount: 0 }, ...over });

describe('syncProfiles', () => {
  it('takes the profile Sonarr gives a followed title, and estimates it again', async () => {
    const w = await world([silo()]);
    await syncProfiles(w.db, KEY, w.fetchImpl, new Date());
    expect(w.item()).toEqual({ profile: 6, status: 'added' });
    expect(w.unit()).toEqual({ status: 'pending', size: null });
    expect(w.choices()).toBe(0);
    expect(w.methods).toEqual(['GET']);
  });

  it('keeps the estimate when the profile is the same', async () => {
    const w = await world([silo({ qualityProfileId: 9 })]);
    await syncProfiles(w.db, KEY, w.fetchImpl, new Date());
    expect(w.item()).toEqual({ profile: 9, status: 'estimated' });
    expect(w.choices()).toBe(1);
  });

  it('only records the profile of a title with files or a launched release', async () => {
    const held = await world([silo({ statistics: { episodeFileCount: 3 } })]);
    await syncProfiles(held.db, KEY, held.fetchImpl, new Date());
    expect(held.item()).toEqual({ profile: 6, status: 'estimated' });
    expect(held.choices()).toBe(1);

    const launched = await world([silo()]);
    launched.db.prepare('UPDATE sonder_choices SET grabbed_at = ?').run(BEFORE);
    await syncProfiles(launched.db, KEY, launched.fetchImpl, new Date());
    expect(launched.item()).toEqual({ profile: 6, status: 'estimated' });
    expect(launched.choices()).toBe(1);
  });

  it('never goes back to a list read before the title last changed', async () => {
    const w = await world([silo()]);
    await syncProfiles(w.db, KEY, w.fetchImpl, new Date());
    // Changed since in Allegarr: the list kept for a few minutes still says 6.
    w.db.prepare('UPDATE sonder_items SET quality_profile_id = 10, updated_at = ?').run(new Date(Date.now() + 1000).toISOString());
    await syncProfiles(w.db, KEY, w.fetchImpl, new Date());
    expect(w.item()).toMatchObject({ profile: 10 });
  });

  it('changes nothing when the service does not answer or gives no profile', async () => {
    const w = await world([silo({ qualityProfileId: undefined })]);
    await syncProfiles(w.db, KEY, w.fetchImpl, new Date());
    expect(w.item()).toMatchObject({ profile: 9 });
    const down = await world([]);
    await syncProfiles(down.db, KEY, (async () => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch, new Date());
    expect(down.item()).toMatchObject({ profile: 9 });
  });
});
