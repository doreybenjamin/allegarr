import { describe, expect, it } from 'vitest';
import { call, loginCookie, makeApp } from './helpers.js';

const DAY = 86_400;
const OLD = 'a'.repeat(40);
const YOUNG = 'b'.repeat(40);
const OTHER = 'c'.repeat(40);

/** A qBittorrent with three torrents: one old enough, one too young, one of another category. Records removals. */
function qbit(opts: { down?: boolean } = {}) {
  const removed: Record<string, string>[] = [];
  let torrents = [
    { hash: OLD, name: '<b>Old</b>.2160p', size: 40 * 1024 ** 3, progress: 1, seeding_time: 40 * DAY, completion_on: 1_700_000_000, ratio: 2.1, category: 'radarr', tracker: 'https://t.example/announce/PASSKEY' },
    { hash: YOUNG, name: 'Young', size: 1, progress: 1, seeding_time: 3 * DAY, completion_on: 1, ratio: 0.2, category: 'sonarr', tracker: '' },
    { hash: OTHER, name: 'Linux.iso', size: 1, progress: 1, seeding_time: 400 * DAY, completion_on: 1, ratio: 9, category: 'linux', tracker: '' },
  ];
  const fetchImpl = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (opts.down) throw new TypeError('connect ECONNREFUSED');
    if (url.pathname === '/api/v2/auth/login') return new Response('Ok.', { headers: { 'set-cookie': 'SID=1; path=/' } });
    if (url.pathname === '/api/v2/torrents/info') {
      const hashes = url.searchParams.get('hashes');
      return new Response(JSON.stringify(hashes ? torrents.filter((t) => t.hash === hashes) : torrents));
    }
    if (url.pathname === '/api/v2/torrents/delete' && init.method === 'POST') {
      const form = Object.fromEntries(new URLSearchParams(String(init.body)));
      removed.push(form);
      torrents = torrents.filter((t) => t.hash !== form.hashes);
      return new Response('', { status: 200 });
    }
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl, removed };
}

async function signedIn(fetchImpl: typeof fetch, connect = true) {
  const { app, db } = await makeApp({ fetchImpl });
  const cookie = await loginCookie(app);
  if (connect) await call(app, 'PUT', '/api/integrations/qbittorrent', { cookie, body: { baseUrl: 'http://qbittorrent:8080', username: 'admin', secret: 'pw' } });
  return { app, db, cookie };
}

describe('GET /api/cleanup', () => {
  it('says so when qBittorrent is not connected', async () => {
    const q = qbit();
    const { app, cookie } = await signedIn(q.fetchImpl, false);
    expect(await (await call(app, 'GET', '/api/cleanup', { cookie })).json()).toMatchObject({ status: 'unconfigured', torrents: [] });
  });

  it('lists the torrents of the chosen categories that seeded long enough, without the passkey', async () => {
    const q = qbit();
    const { app, cookie } = await signedIn(q.fetchImpl);
    const body = await (await call(app, 'GET', '/api/cleanup', { cookie })).json();
    expect(body).toMatchObject({ status: 'ok', seedMinDays: 30, categories: ['radarr', 'sonarr'], error: null });
    expect(body.torrents).toEqual([{ hash: OLD, name: '<b>Old</b>.2160p', category: 'radarr', sizeBytes: 40 * 1024 ** 3, seedingDays: 40, ratio: 2.1, trackerHost: 't.example' }]);
    expect(JSON.stringify(body)).not.toContain('PASSKEY');
    expect(q.removed).toEqual([]);
  });

  it('answers with a reason when qBittorrent does not answer', async () => {
    const { app, cookie } = await signedIn(qbit({ down: true }).fetchImpl);
    expect(await (await call(app, 'GET', '/api/cleanup', { cookie })).json()).toMatchObject({ status: 'error', torrents: [], error: 'Unreachable' });
  });
});

describe('POST /api/cleanup/:hash/remove', () => {
  it('removes one torrent ready to clean, its files only when asked, and journals it', async () => {
    const q = qbit();
    const { app, db, cookie } = await signedIn(q.fetchImpl);
    const res = await call(app, 'POST', `/api/cleanup/${OLD.toUpperCase()}/remove`, { cookie, body: { deleteFiles: false } });
    expect(res.status).toBe(200);
    expect(q.removed).toEqual([{ hashes: OLD, deleteFiles: 'false' }]);
    const row = db.prepare("SELECT details FROM audit_log WHERE event = 'torrent_removed'").get() as { details: string };
    expect(JSON.parse(row.details)).toEqual({ name: '<b>Old</b>.2160p', deleteFiles: 0 });
  });

  it('refuses a torrent that is not ready: too young, another category, or gone', async () => {
    const q = qbit();
    const { app, cookie } = await signedIn(q.fetchImpl);
    for (const hash of [YOUNG, OTHER, 'd'.repeat(40)]) {
      const res = await call(app, 'POST', `/api/cleanup/${hash}/remove`, { cookie, body: { deleteFiles: true } });
      expect(res.status, hash).toBe(409);
      expect((await res.json()).error.code).toBe('NOT_READY');
    }
    expect(q.removed).toEqual([]);
  });

  it('refuses anything that is not one hash, a body naming more, and another origin', async () => {
    const q = qbit();
    const { app, cookie } = await signedIn(q.fetchImpl);
    expect((await call(app, 'POST', '/api/cleanup/all/remove', { cookie, body: { deleteFiles: false } })).status).toBe(404);
    expect((await call(app, 'POST', `/api/cleanup/${OLD}|${YOUNG}/remove`, { cookie, body: { deleteFiles: false } })).status).toBe(404);
    expect((await call(app, 'POST', `/api/cleanup/${OLD}/remove`, { cookie, body: { deleteFiles: false, hashes: [YOUNG] } })).status).toBe(400);
    expect((await call(app, 'POST', `/api/cleanup/${OLD}/remove`, { cookie, body: {} })).status).toBe(400);
    expect((await call(app, 'POST', `/api/cleanup/${OLD}/remove`, { cookie, body: { deleteFiles: false }, headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect(q.removed).toEqual([]);
  });

  it('refuses when qBittorrent is not connected', async () => {
    const q = qbit();
    const { app, cookie } = await signedIn(q.fetchImpl, false);
    expect((await call(app, 'POST', `/api/cleanup/${OLD}/remove`, { cookie, body: { deleteFiles: false } })).status).toBe(409);
  });
});

describe('the download of a replacement under way', () => {
  // Waiting for the user has no time limit: its download can seed long enough to look ready to clean.
  async function waiting() {
    const q = qbit();
    const signed = await signedIn(q.fetchImpl);
    signed.db
      .prepare("INSERT INTO replacements (title_key, service, ref, title, candidate, state, old_size_bytes, download_id, created_at, updated_at) VALUES ('radarr:1', 'radarr', '{}', 't', '{}', 'needs_confirmation', 1, ?, 'x', 'x')")
      .run(OLD.toUpperCase());
    return { q, ...signed };
  }

  it('is never listed', async () => {
    const { app, cookie } = await waiting();
    expect((await (await call(app, 'GET', '/api/cleanup', { cookie })).json()).torrents).toEqual([]);
  });

  it('is never removed, even when asked for by its hash', async () => {
    const { q, app, cookie } = await waiting();
    const res = await call(app, 'POST', `/api/cleanup/${OLD}/remove`, { cookie, body: { deleteFiles: true } });
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('NOT_READY');
    expect(q.removed).toEqual([]);
  });
});
