import { describe, expect, it } from 'vitest';
import { call, loginCookie, makeApp } from './helpers.js';

/** A qBittorrent and a Prowlarr behind one fetch; counts the reads of the free space. */
function services(opts: { free?: unknown; down?: boolean } = {}) {
  const urls: string[] = [];
  const fetchImpl = (async (input: string) => {
    const url = String(input);
    urls.push(url);
    if (opts.down) throw new TypeError('connect ECONNREFUSED SECRET');
    if (url.endsWith('/api/v2/auth/login')) return new Response('Ok.', { headers: { 'set-cookie': 'SID=1; path=/' } });
    if (url.endsWith('/api/v2/app/version')) return new Response('v5.0.2');
    if (url.includes('/api/v2/sync/maindata')) return new Response(JSON.stringify({ server_state: { free_space_on_disk: opts.free ?? 5_000_000_000 } }));
    if (url.endsWith('/api/v1/system/status')) return new Response(JSON.stringify({ version: '1.30.2' }));
    if (url.endsWith('/api/v1/indexer'))
      return new Response(JSON.stringify([{ id: 1, name: '<b>Tracker</b>', enable: true, protocol: 'torrent', privacy: 'private', fields: [{ name: 'apikey', value: 'PASSKEY' }] }]));
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl, urls };
}

const QBIT = { baseUrl: 'http://qbittorrent:8080', username: 'admin', secret: 'P4SSWORD' };
const PROWLARR = { baseUrl: 'http://prowlarr:9696', secret: 'PROWLARR-KEY' };

async function signedIn(fetchImpl?: typeof fetch) {
  const { app, db } = await makeApp(fetchImpl ? { fetchImpl } : {});
  return { app, db, cookie: await loginCookie(app) };
}

describe('integrations routes', () => {
  it('saves, lists and tests an integration without ever returning its secret', async () => {
    const s = services();
    const { app, cookie } = await signedIn(s.fetchImpl);
    const saved = await call(app, 'PUT', '/api/integrations/qbittorrent', { cookie, body: QBIT });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ service: 'qbittorrent', username: 'admin', hasSecret: true });
    const test = await call(app, 'POST', '/api/integrations/qbittorrent/test', { cookie });
    expect(await test.json()).toEqual({ ok: true, version: 'v5.0.2', error: null });
    const list = await call(app, 'GET', '/api/integrations', { cookie });
    const text = JSON.stringify(await list.json());
    expect(text).toContain('v5.0.2');
    expect(text).not.toContain('P4SSWORD');
  });

  it('refuses an unknown service, an unknown field and a missing secret', async () => {
    const { app, cookie } = await signedIn();
    expect((await call(app, 'PUT', '/api/integrations/radarr', { cookie, body: PROWLARR })).status).toBe(404);
    expect((await call(app, 'PUT', '/api/integrations/prowlarr', { cookie, body: { ...PROWLARR, extra: 1 } })).status).toBe(400);
    const missing = await call(app, 'PUT', '/api/integrations/prowlarr', { cookie, body: { baseUrl: PROWLARR.baseUrl } });
    expect(missing.status).toBe(400);
    expect((await missing.json()).error.code).toBe('API_KEY_REQUIRED');
    const noUser = await call(app, 'PUT', '/api/integrations/qbittorrent', { cookie, body: { baseUrl: QBIT.baseUrl, secret: 'x' } });
    expect((await noUser.json()).error.code).toBe('USERNAME_REQUIRED');
  });

  it('refuses a change from another origin', async () => {
    const { app, cookie } = await signedIn();
    const res = await call(app, 'PUT', '/api/integrations/prowlarr', { cookie, body: PROWLARR, headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
  });
});

describe('GET /api/disk', () => {
  it('says so when qBittorrent is not connected or switched off, without calling anything', async () => {
    const s = services();
    const { app, cookie } = await signedIn(s.fetchImpl);
    expect(await (await call(app, 'GET', '/api/disk', { cookie })).json()).toEqual({ status: 'unconfigured', freeBytes: null, error: null });
    await call(app, 'PUT', '/api/integrations/qbittorrent', { cookie, body: { ...QBIT, enabled: false } });
    expect(await (await call(app, 'GET', '/api/disk', { cookie })).json()).toEqual({ status: 'disabled', freeBytes: null, error: null });
    expect(s.urls).toEqual([]);
  });

  it('reads the free space from qBittorrent and keeps it a minute', async () => {
    const s = services();
    const { app, cookie } = await signedIn(s.fetchImpl);
    await call(app, 'PUT', '/api/integrations/qbittorrent', { cookie, body: QBIT });
    const expected = { status: 'ok', freeBytes: 5_000_000_000, error: null };
    expect(await (await call(app, 'GET', '/api/disk', { cookie })).json()).toEqual(expected);
    expect(await (await call(app, 'GET', '/api/disk', { cookie })).json()).toEqual(expected);
    expect(s.urls.filter((u) => u.includes('maindata'))).toHaveLength(1);
    // A saved connection is read again at once.
    await call(app, 'PUT', '/api/integrations/qbittorrent', { cookie, body: { baseUrl: QBIT.baseUrl, username: 'admin' } });
    await call(app, 'GET', '/api/disk', { cookie });
    expect(s.urls.filter((u) => u.includes('maindata'))).toHaveLength(2);
  });

  it('never keeps the answer of a read that began before the connection changed', async () => {
    let release: () => void = () => undefined;
    let hold = false;
    const s = services();
    const slow = (async (input: string, init?: RequestInit) => {
      if (hold && String(input).includes('maindata')) await new Promise<void>((r) => (release = r));
      return s.fetchImpl(input, init);
    }) as unknown as typeof fetch;
    const { app, cookie } = await signedIn(slow);
    await call(app, 'PUT', '/api/integrations/qbittorrent', { cookie, body: QBIT });
    hold = true;
    const pending = call(app, 'GET', '/api/disk', { cookie });
    await new Promise((r) => setTimeout(r, 20));
    await call(app, 'PUT', '/api/integrations/qbittorrent', { cookie, body: { ...QBIT, baseUrl: 'http://qbittorrent-2:8080' } });
    hold = false;
    release();
    await pending;
    // The next read goes to the new connection instead of answering from the old one.
    await call(app, 'GET', '/api/disk', { cookie });
    expect(s.urls.filter((u) => u.includes('qbittorrent-2') && u.includes('maindata'))).toHaveLength(1);
  });

  it('answers with a short reason when qBittorrent cannot be reached', async () => {
    const { app, cookie } = await signedIn(services({ down: true }).fetchImpl);
    await call(app, 'PUT', '/api/integrations/qbittorrent', { cookie, body: QBIT });
    const res = await call(app, 'GET', '/api/disk', { cookie });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'error', freeBytes: null, error: 'Unreachable' });
  });
});

describe('GET /api/prowlarr/indexers', () => {
  it('lists the indexers of Prowlarr, never their settings', async () => {
    const s = services();
    const { app, cookie } = await signedIn(s.fetchImpl);
    expect(await (await call(app, 'GET', '/api/prowlarr/indexers', { cookie })).json()).toEqual({ status: 'unconfigured', indexers: [], error: null });
    await call(app, 'PUT', '/api/integrations/prowlarr', { cookie, body: PROWLARR });
    const body = await (await call(app, 'GET', '/api/prowlarr/indexers', { cookie })).json();
    expect(body).toEqual({ status: 'ok', indexers: [{ id: 1, name: '<b>Tracker</b>', enabled: true, protocol: 'torrent', privacy: 'private' }], error: null });
    expect(JSON.stringify(body)).not.toContain('PASSKEY');
  });
});
