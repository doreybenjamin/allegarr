import { describe, expect, it } from 'vitest';
import { upsertInstance } from '../../../src/server/arr/instances.js';
import { readItemTags, setItemTags } from '../../../src/server/sonder/tags.js';
import { KEY, T0, dbWithAccount } from '../auth/helpers.js';

async function world(service: 'radarr' | 'sonarr' = 'sonarr') {
  const db = await dbWithAccount();
  upsertInstance(db, KEY, { service, baseUrl: `http://${service}:80`, apiKey: 'ARR-KEY' });
  const at = T0.toISOString();
  db.prepare(
    `INSERT INTO sonder_items (network_id, kind, tmdb_id, title, year, service, arr_id, quality_profile_id, status, created_at, updated_at)
     VALUES ('apple-tv', ?, 20, 'Silo', 2023, ?, 9, 2, 'added', ?, ?)`,
  ).run(service === 'radarr' ? 'movie' : 'series', service, at, at);
  const itemId = Number((db.prepare('SELECT id FROM sonder_items').get() as { id: number }).id);
  const puts: { path: string; body: Record<string, unknown> }[] = [];
  let gone = false;
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/v3/tag') return Response.json([{ id: 3, label: 'anime' }, { id: 7, label: 'fr' }]);
    const path = service === 'radarr' ? '/api/v3/movie/9' : '/api/v3/series/9';
    if (url.pathname === path && init?.method === 'PUT') {
      puts.push({ path: url.pathname, body: JSON.parse(String(init.body)) });
      return Response.json({ id: 9 });
    }
    if (url.pathname === path) return gone ? new Response('no', { status: 404 }) : Response.json({ id: 9, title: 'Silo', monitored: false, tags: [3], seasons: [{ seasonNumber: 1 }] });
    return new Response('missing', { status: 404 });
  }) as unknown as typeof fetch;
  return { db, itemId, puts, fetchImpl, vanish: () => (gone = true) };
}

describe('item tags', () => {
  it('reads the tags the service has and the ones the title carries', async () => {
    const { db, itemId, fetchImpl } = await world();
    expect(await readItemTags(db, KEY, itemId, fetchImpl)).toEqual({ available: [{ id: 3, label: 'anime' }, { id: 7, label: 'fr' }], current: [3] });
  });

  it('replaces the tags of one title in Sonarr and keeps the rest of it as it was, and journals it', async () => {
    const { db, itemId, puts, fetchImpl } = await world();
    const result = await setItemTags(db, KEY, itemId, [7, 3, 7], fetchImpl, T0);
    expect(result.current).toEqual([3, 7]);
    expect(puts).toEqual([{ path: '/api/v3/series/9', body: { id: 9, title: 'Silo', monitored: false, tags: [3, 7], seasons: [{ seasonNumber: 1 }] } }]);
    expect((db.prepare(`SELECT event FROM audit_log WHERE event = 'sonder_tags_changed'`).all() as unknown[]).length).toBe(1);
  });

  it('does the same for a film in Radarr, and can clear every tag', async () => {
    const { db, itemId, puts, fetchImpl } = await world('radarr');
    await setItemTags(db, KEY, itemId, [], fetchImpl, T0);
    expect(puts[0]).toMatchObject({ path: '/api/v3/movie/9', body: { tags: [] } });
  });

  it('refuses a tag the service does not list, before changing anything', async () => {
    const { db, itemId, puts, fetchImpl } = await world();
    await expect(setItemTags(db, KEY, itemId, [3, 99], fetchImpl, T0)).rejects.toThrow(/tag/);
    expect(puts).toEqual([]);
  });

  it('says so when the title is gone from the service, or from Allegarr', async () => {
    const { db, itemId, fetchImpl, vanish } = await world();
    vanish();
    await expect(readItemTags(db, KEY, itemId, fetchImpl)).rejects.toThrow(/no longer in Sonarr/);
    await expect(readItemTags(db, KEY, 999, fetchImpl)).rejects.toThrow(/no longer exists/);
  });
});
