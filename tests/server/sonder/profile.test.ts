import { describe, expect, it } from 'vitest';
import { upsertInstance } from '../../../src/server/arr/instances.js';
import { setItemProfile } from '../../../src/server/sonder/profile.js';
import { KEY, T0, dbWithAccount } from '../auth/helpers.js';

async function world(grabbed = false, title: Record<string, unknown> = { id: 3, tmdbId: 20, hasFile: false, monitored: false, qualityProfileId: 4 }) {
  const db = await dbWithAccount();
  upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:80', apiKey: 'ARR-KEY' });
  const at = T0.toISOString();
  db.prepare(`INSERT INTO sonder_items (id, network_id, kind, tmdb_id, title, service, arr_id, quality_profile_id, status, created_at, updated_at) VALUES (1, 'apple-tv', 'movie', 20, 'CODA', 'radarr', 3, 4, 'estimated', ?, ?)`).run(at, at);
  db.prepare(`INSERT INTO sonder_units (id, item_id, season_number, status, size_bytes) VALUES (1, 1, NULL, 'estimated', 100)`).run();
  db.prepare(`INSERT INTO sonder_choices (unit_id, position, release_json, grabbed_at) VALUES (1, 0, '{}', ?)`).run(grabbed ? at : null);
  const puts: Record<string, unknown>[] = [];
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/v3/qualityprofile') return Response.json([{ id: 4, name: 'HD-1080p' }, { id: 5, name: 'Ultra-HD' }]);
    if (url.pathname === '/api/v3/rootfolder' || url.pathname === '/api/v3/tag') return Response.json([]);
    if (url.pathname === '/api/v3/queue') return Response.json({ totalRecords: 0, records: [] });
    if (url.pathname === '/api/v3/movie/3' && init?.method === 'PUT') {
      puts.push(JSON.parse(String(init.body)));
      return Response.json({ id: 3 });
    }
    if (url.pathname === '/api/v3/movie/3') return Response.json(title);
    return new Response('missing', { status: 404 });
  }) as unknown as typeof fetch;
  return { db, puts, set: (id: number) => setItemProfile(db, KEY, 1, id, { fetchImpl, now: T0 }) };
}

describe('setItemProfile', () => {
  it('writes the profile to the title, keeps the rest, and puts it back in the estimate queue', async () => {
    const { db, puts, set } = await world();
    await set(5);
    expect(puts).toEqual([{ id: 3, tmdbId: 20, hasFile: false, monitored: false, qualityProfileId: 5 }]);
    expect(db.prepare('SELECT quality_profile_id, status FROM sonder_items').get()).toEqual({ quality_profile_id: 5, status: 'added' });
    expect(db.prepare('SELECT status, size_bytes FROM sonder_units').get()).toEqual({ status: 'pending', size_bytes: null });
    expect(db.prepare('SELECT COUNT(*) AS n FROM sonder_choices').get()).toEqual({ n: 0 });
    const entry = db.prepare("SELECT details FROM audit_log WHERE event = 'sonder_profile_changed'").get() as { details: string };
    expect(JSON.parse(entry.details)).toMatchObject({ title: 'CODA', profile: 'Ultra-HD' });
  });

  it('refuses a profile the service does not list', async () => {
    const { puts, set } = await world();
    await expect(set(9)).rejects.toThrow(/profil/i);
    expect(puts).toEqual([]);
  });

  it('refuses once something is downloaded', async () => {
    for (const w of [await world(true), await world(false, { id: 3, tmdbId: 20, hasFile: true })]) {
      await expect(w.set(5)).rejects.toThrow(/download/i);
      expect(w.puts).toEqual([]);
    }
  });
});
