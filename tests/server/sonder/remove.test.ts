import { describe, expect, it } from 'vitest';
import { upsertInstance } from '../../../src/server/arr/instances.js';
import { removeItem } from '../../../src/server/sonder/remove.js';
import { KEY, T0, dbWithAccount } from '../auth/helpers.js';

interface World {
  grabbed?: boolean;
  kind?: 'movie' | 'series';
  /** What the service answers for the title; null: it is gone. */
  title?: Record<string, unknown> | null;
  queue?: Record<string, unknown>[];
}

async function world({ grabbed = false, kind = 'series', title, queue = [] }: World = {}) {
  const db = await dbWithAccount();
  const service = kind === 'movie' ? 'radarr' : 'sonarr';
  upsertInstance(db, KEY, { service, baseUrl: `http://${service}:80`, apiKey: 'ARR-KEY' });
  const at = T0.toISOString();
  db.prepare(`INSERT INTO sonder_items (id, network_id, kind, tmdb_id, tvdb_id, title, service, arr_id, quality_profile_id, status, created_at, updated_at) VALUES (1, 'apple-tv', ?, 20, ?, 'Silo', ?, 3, 2, 'estimated', ?, ?)`).run(kind, kind === 'series' ? 500 : null, service, at, at);
  db.prepare(`INSERT INTO sonder_units (id, item_id, season_number, status, size_bytes) VALUES (1, 1, ?, 'estimated', 100)`).run(kind === 'series' ? 1 : null);
  db.prepare(`INSERT INTO sonder_choices (unit_id, position, release_json, grabbed_at) VALUES (1, 0, '{}', ?)`).run(grabbed ? at : null);
  const empty = kind === 'movie' ? { id: 3, tmdbId: 20, hasFile: false } : { id: 3, tvdbId: 500, statistics: { episodeFileCount: 0 } };
  const body = title === undefined ? empty : title;
  const deletes: string[] = [];
  const path = `/api/v3/${kind === 'movie' ? 'movie' : 'series'}/3`;
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/v3/system/status') return Response.json({ version: '5' });
    if (url.pathname === '/api/v3/queue') return Response.json({ totalRecords: queue.length, records: queue });
    if (url.pathname === path && init?.method === 'DELETE') {
      deletes.push(url.search);
      return new Response(null, { status: 200 });
    }
    if (url.pathname === path) return body === null ? new Response('no', { status: 404 }) : Response.json(body);
    return new Response('missing', { status: 404 });
  }) as unknown as typeof fetch;
  const remove = (id = 1) => removeItem(db, KEY, id, { fetchImpl, now: T0 });
  const left = () => (db.prepare('SELECT (SELECT COUNT(*) FROM sonder_items) + (SELECT COUNT(*) FROM sonder_units) + (SELECT COUNT(*) FROM sonder_choices) AS n').get() as { n: number }).n;
  return { db, deletes, remove, left };
}

describe('removeItem', () => {
  it('takes a series with nothing downloaded out of the list and out of Sonarr, keeping files and adding no exclusion, and journals it', async () => {
    const { db, deletes, remove, left } = await world();
    await remove();
    expect(deletes).toEqual(['?deleteFiles=false&addImportListExclusion=false']);
    expect(left()).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM sonder_known').get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'sonder_removed'").get()).toEqual({ n: 1 });
  });

  it('does the same for a film in Radarr', async () => {
    const { deletes, remove, left } = await world({ kind: 'movie' });
    await remove();
    expect(deletes).toEqual(['?deleteFiles=false&addImportExclusion=false']);
    expect(left()).toBe(0);
  });

  it.each([
    ['a film with a file', { kind: 'movie' as const, title: { id: 3, tmdbId: 20, hasFile: true } }],
    ['a film whose file state is not said', { kind: 'movie' as const, title: { id: 3, tmdbId: 20 } }],
    ['a series with episodes', { title: { id: 3, tvdbId: 500, statistics: { episodeFileCount: 2 } } }],
    ['a series without statistics', { title: { id: 3, tvdbId: 500 } }],
    ['a title in the download queue', { queue: [{ seriesId: 3, downloadId: 'abc' }] }],
    ['a queued record without a download id', { kind: 'movie' as const, queue: [{ movieId: 3 }] }],
    ['a release launched from Completion', { grabbed: true }],
  ])('refuses %s', async (_label, options) => {
    const { deletes, remove, left } = await world(options);
    await expect(remove()).rejects.toThrow(/download/i);
    expect(deletes).toEqual([]);
    expect(left()).toBe(3);
  });

  it('only drops the title from the list when the service no longer has it, or the id now names another title', async () => {
    for (const title of [null, { id: 3, tvdbId: 999, statistics: { episodeFileCount: 0 } }]) {
      const { deletes, remove, left } = await world({ title });
      await remove();
      expect(deletes).toEqual([]);
      expect(left()).toBe(0);
    }
  });

  it('refuses an unknown title', async () => {
    const { remove } = await world();
    await expect(remove(99)).rejects.toThrow(/no longer exists/);
  });
});
