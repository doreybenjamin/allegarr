import { describe, expect, it } from 'vitest';
import { upsertInstance } from '../../../src/server/arr/instances.js';
import type { Db } from '../../../src/server/db/index.js';
import { call, KEY, loginCookie, makeApp } from './helpers.js';

const GB = 1024 ** 3;

async function authed() {
  const made = await makeApp();
  return { ...made, cookie: await loginCookie(made.app) };
}

const batch = (db: Db, key: string, over: Record<string, unknown> = {}) =>
  Number(
    db
      .prepare('INSERT INTO scan_batches (key, planned, processed, found, errors, started_at, finished_at, service) VALUES (@key, 50, 50, 3, 1, @at, @at, @service)')
      .run({ key, at: '2026-11-05T02:00:00.000Z', service: null, ...over }).lastInsertRowid,
  );
const line = (db: Db, batchKey: string, title: string, kind: string, extra: Record<string, unknown> = {}) =>
  db
    .prepare("INSERT INTO scan_log (batch_key, title_key, title, service, at, kind, candidates, message) VALUES (@batchKey, 'radarr:movie:1', @title, 'radarr', '2026-11-06T02:10:00.000Z', @kind, @candidates, @message)")
    .run({ batchKey, title, kind, candidates: 0, message: null, ...extra });
const replacement = (db: Db, key: string, state: string, over: Record<string, unknown> = {}) =>
  db
    .prepare(
      `INSERT INTO replacements (title_key, service, candidate, state, ref, title, old_size_bytes, new_size_bytes, gain_bytes, created_at, updated_at)
       VALUES (@key, 'radarr', '{}', @state, '{"kind":"movie","movieId":1}', @title, @old, @new, @gain, '2026-11-06T02:00:00.000Z', '2026-11-06T03:00:00.000Z')`,
    )
    .run({ key, state, title: `T ${key}`, old: 50 * GB, new: 20 * GB, gain: 30 * GB, ...over });
const title = (db: Db, key: string, name: string, service = 'radarr') => {
  db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes, file_ids, scan_status) VALUES (?, ?, '{}', ?, ?, '[1]', 'ok')").run(key, service, name, 50 * GB);
  db.prepare("INSERT INTO candidates (title_key, guid, indexer_id, indexer, title, size_bytes, score, scanned_at) VALUES (?, 'g', 1, 'I', 'rel', ?, 100, 'x')").run(key, 10 * GB);
};

describe('GET /api/activity/batches', () => {
  it('lists the batches, latest first, paginated, with their kind and counters', async () => {
    const { app, db, cookie } = await authed();
    batch(db, '2026-11-04');
    batch(db, 'manual:2026-11-05T10:00:00.000Z', { service: 'sonarr' });
    batch(db, '2026-11-06');
    const res = await call(app, 'GET', '/api/activity/batches?limit=2', { cookie });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.total).toBe(3);
    expect(body.batches.map((b: { kind: string }) => b.kind)).toEqual(['night', 'manual']);
    expect(body.batches[1]).toMatchObject({ service: 'sonarr', planned: 50, processed: 50, found: 3, errors: 1 });
    expect(JSON.stringify(body)).not.toMatch(/manual:/);
    const next = await (await call(app, 'GET', '/api/activity/batches?limit=2&offset=2', { cookie })).json();
    expect(next.batches).toHaveLength(1);
  });

  it('validates the query', async () => {
    const { app, cookie } = await authed();
    for (const bad of ['limit=0', 'limit=201', 'limit=x', 'offset=-1', 'offset=x']) expect((await call(app, 'GET', `/api/activity/batches?${bad}`, { cookie })).status, bad).toBe(400);
  });
});

describe('GET /api/activity/batches/:id', () => {
  it('gives the batch with what the scan did with each title, in order', async () => {
    const { app, db, cookie } = await authed();
    const id = batch(db, '2026-11-06');
    line(db, '2026-11-06', 'Film A', 'found', { candidates: 2 });
    line(db, '2026-11-06', 'Film B', 'none');
    line(db, '2026-11-06', 'Film C', 'error', { message: '<b>Request timed out</b>' });
    line(db, '2026-11-06', 'Film D', 'gone');
    line(db, 'other', 'Not this batch', 'none');
    const body = await (await call(app, 'GET', `/api/activity/batches/${id}`, { cookie })).json();
    expect(body.batch).toMatchObject({ id, kind: 'night' });
    expect(body.entries.map((e: { title: string; result: string; candidates: number; message: string | null }) => [e.title, e.result, e.candidates, e.message])).toEqual([
      ['Film A', 'found', 2, null],
      ['Film B', 'none', 0, null],
      ['Film C', 'error', 0, '<b>Request timed out</b>'],
      ['Film D', 'gone', 0, null],
    ]);
    expect(Object.keys(body.entries[0]).sort()).toEqual(['at', 'candidates', 'id', 'message', 'result', 'service', 'title']);
  });

  it('has no lines for a batch older than the last 30, and answers 404 for an unknown or malformed id', async () => {
    const { app, db, cookie } = await authed();
    const id = batch(db, '2026-01-01');
    expect((await (await call(app, 'GET', `/api/activity/batches/${id}`, { cookie })).json()).entries).toEqual([]);
    expect((await call(app, 'GET', '/api/activity/batches/999', { cookie })).status).toBe(404);
    for (const bad of ['1,2', 'all', '1;2']) expect((await call(app, 'GET', `/api/activity/batches/${encodeURIComponent(bad)}`, { cookie })).status, bad).toBe(404);
  });
});

describe('GET /api/replacements, filtered and paginated', () => {
  it('filters by result and skips rows with an offset, newest first', async () => {
    const { app, db, cookie } = await authed();
    for (let i = 0; i < 4; i++) replacement(db, `radarr:movie:${i}`, 'replaced');
    replacement(db, 'radarr:movie:10', 'failed');
    replacement(db, 'radarr:movie:11', 'abandoned');
    replacement(db, 'radarr:movie:12', 'downloading');
    const get = async (q: string) => (await (await call(app, 'GET', `/api/replacements?${q}`, { cookie })).json()) as { titleKey: string; state: string }[];
    expect((await get('result=replaced')).map((r) => r.titleKey)).toEqual(['radarr:movie:3', 'radarr:movie:2', 'radarr:movie:1', 'radarr:movie:0']);
    expect((await get('result=replaced&limit=2&offset=1')).map((r) => r.titleKey)).toEqual(['radarr:movie:2', 'radarr:movie:1']);
    expect((await get('result=failed')).map((r) => r.state)).toEqual(['failed']);
    expect((await get('result=abandoned')).map((r) => r.state)).toEqual(['abandoned']);
    expect((await get('result=active')).map((r) => r.state)).toEqual(['downloading']);
    expect(await get('limit=50')).toHaveLength(7);
    expect((await call(app, 'GET', '/api/replacements?result=nope', { cookie })).status).toBe(400);
    expect((await call(app, 'GET', '/api/replacements?offset=x', { cookie })).status).toBe(400);
  });
});

describe('GET /api/candidates, searched', () => {
  it('filters by title, without accents or case, together with the service', async () => {
    const { app, db, cookie } = await authed();
    title(db, 'radarr:movie:1', 'Les Marées de fer (2021)');
    title(db, 'radarr:movie:2', 'Ombres sur Lisbonne');
    title(db, 'sonarr:season:1:1', 'Marée haute - Season 1', 'sonarr');
    const keys = async (q: string) => ((await (await call(app, 'GET', `/api/candidates?${q}`, { cookie })).json()).titles as { key: string }[]).map((t) => t.key).sort();
    expect(await keys('q=maree')).toEqual(['radarr:movie:1', 'sonarr:season:1:1']);
    expect(await keys('q=MARÉES')).toEqual(['radarr:movie:1']);
    expect(await keys('q=maree&service=sonarr')).toEqual(['sonarr:season:1:1']);
    expect(await keys('q=lisbonne')).toEqual(['radarr:movie:2']);
    expect(await keys('q=zzz')).toEqual([]);
    expect(await keys('q=')).toHaveLength(3);
    expect((await (await call(app, 'GET', '/api/candidates?q=maree&limit=1', { cookie })).json()).total).toBe(2);
    expect((await call(app, 'GET', `/api/candidates?q=${'a'.repeat(101)}`, { cookie })).status).toBe(400);
  });

  it('treats the search as text: a percent sign matches itself', async () => {
    const { app, db, cookie } = await authed();
    title(db, 'radarr:movie:1', '100% vrai');
    title(db, 'radarr:movie:2', 'Autre');
    const body = await (await call(app, 'GET', '/api/candidates?q=%25', { cookie })).json();
    expect(body.titles.map((t: { key: string }) => t.key)).toEqual(['radarr:movie:1']);
  });

  it('never calls a service: the app has no connector to call', async () => {
    const calls: string[] = [];
    const made = await makeApp({ fetchImpl: (async (url: string) => (calls.push(String(url)), new Response('{}'))) as unknown as typeof fetch });
    const cookie = await loginCookie(made.app);
    title(made.db, 'radarr:movie:1', 'Film');
    await call(made.app, 'GET', '/api/candidates?q=film&service=radarr', { cookie });
    expect(calls).toEqual([]);
  });
});

describe('GET /api/overview, gained and connections', () => {
  it('sums old minus new size of the successful replacements only', async () => {
    const { app, db, cookie } = await authed();
    replacement(db, 'radarr:movie:1', 'replaced');
    replacement(db, 'radarr:movie:2', 'replaced', { old: 30 * GB, new: 25 * GB });
    replacement(db, 'radarr:movie:3', 'failed');
    replacement(db, 'radarr:movie:4', 'abandoned');
    const body = await (await call(app, 'GET', '/api/overview', { cookie })).json();
    expect(body.gained).toEqual({ bytes: 35 * GB, count: 2 });
  });

  it('counts a heavier replaced row as nothing gained, never as a loss', async () => {
    const { app, db, cookie } = await authed();
    replacement(db, 'radarr:movie:1', 'replaced');
    replacement(db, 'radarr:movie:2', 'replaced', { old: 20 * GB, new: 30 * GB });
    const body = await (await call(app, 'GET', '/api/overview', { cookie })).json();
    expect(body.gained).toEqual({ bytes: 30 * GB, count: 2 });
  });

  it('tells how each service answers, with no address and no key', async () => {
    const { app, db, cookie } = await authed();
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr.private:7878', apiKey: 'SECRET-KEY' });
    db.prepare("UPDATE arr_instances SET last_contact_ok_at = '2026-11-07T01:00:00.000Z', version = '5.0.0' WHERE service = 'radarr'").run();
    const text = JSON.stringify(await (await call(app, 'GET', '/api/overview', { cookie })).json());
    expect(text).toContain('"status":"reachable"');
    expect(text).toContain('"status":"unconfigured"');
    expect(text).not.toMatch(/SECRET-KEY|radarr\.private/);
  });
});
