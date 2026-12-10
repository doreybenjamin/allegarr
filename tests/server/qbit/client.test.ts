import { describe, expect, it } from 'vitest';
import { ArrError } from '../../../src/server/arr/http.js';
import { createQbitClient } from '../../../src/server/qbit/client.js';

const CFG = { url: 'http://qbittorrent:8080', username: 'admin', password: 'S3CRET pass&=' };

interface Seen {
  method: string;
  path: string;
  headers: Headers;
  body: string | null;
}

/** A qBittorrent that accepts CFG, hands out a session cookie and answers the routes given. */
function fakeQbit(routes: Record<string, (seen: Seen) => Response> = {}, opts: { loginStatus?: number; loginBody?: string; cookie?: string | null } = {}) {
  const calls: Seen[] = [];
  const impl = (async (input: string, init: RequestInit = {}) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, '');
    const seen: Seen = { method: init.method ?? 'GET', path, headers: new Headers(init.headers), body: init.body ? String(init.body) : null };
    calls.push(seen);
    if (path === '/api/v2/auth/login') {
      const cookie = opts.cookie === undefined ? 'SID=abc123' : opts.cookie;
      return new Response(opts.loginBody ?? 'Ok.', { status: opts.loginStatus ?? 200, headers: cookie ? { 'set-cookie': `${cookie}; HttpOnly; path=/` } : {} });
    }
    const route = routes[`${seen.method} ${path.split('?')[0]}`];
    return route ? route(seen) : new Response('Not Found', { status: 404 });
  }) as unknown as typeof fetch;
  return { fetch: impl, calls };
}

const text = (body: string, status = 200) => new Response(body, { status });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('qBittorrent client', () => {
  it('signs in with a form body and a Referer of the same origin, then sends the cookie', async () => {
    const q = fakeQbit({ 'GET /api/v2/app/version': () => text('v5.0.2') });
    expect(await createQbitClient(CFG, q.fetch).version()).toBe('v5.0.2');
    const [login, version] = q.calls;
    expect(login).toMatchObject({ method: 'POST', path: '/api/v2/auth/login' });
    expect(login!.headers.get('referer')).toBe('http://qbittorrent:8080');
    expect(new URLSearchParams(login!.body!).get('username')).toBe('admin');
    expect(new URLSearchParams(login!.body!).get('password')).toBe('S3CRET pass&=');
    expect(version!.headers.get('cookie')).toBe('SID=abc123');
    expect(version!.headers.get('referer')).toBe('http://qbittorrent:8080');
    // The password travels in the body only.
    expect(q.calls.every((c) => !c.path.includes('S3CRET'))).toBe(true);
  });

  it('signs in once for several calls', async () => {
    const q = fakeQbit({ 'GET /api/v2/app/version': () => text('v5.0.2') });
    const client = createQbitClient(CFG, q.fetch);
    await client.version();
    await client.version();
    expect(q.calls.filter((c) => c.path === '/api/v2/auth/login')).toHaveLength(1);
  });

  it.each([
    ['a 200 that says Fails.', { loginBody: 'Fails.' }],
    ['a 401', { loginStatus: 401, loginBody: '' }],
    ['a 403 (banned address)', { loginStatus: 403, loginBody: '' }],
  ])('refuses the sign-in on %s, without the password in the error', async (_name, opts) => {
    const q = fakeQbit({}, opts);
    const err = await createQbitClient(CFG, q.fetch).version().catch((e) => e);
    expect(err).toBeInstanceOf(ArrError);
    expect(err.kind).toBe('unauthorized');
    expect(err.message).not.toContain('S3CRET');
    expect(q.calls).toHaveLength(1);
  });

  it('works without a cookie when qBittorrent lets this address in without one', async () => {
    const q = fakeQbit({ 'GET /api/v2/app/version': () => text('v5.0.2') }, { cookie: null });
    expect(await createQbitClient(CFG, q.fetch).version()).toBe('v5.0.2');
    expect(q.calls[1]!.headers.get('cookie')).toBeNull();
  });

  it('signs in again once when the session has expired (403)', async () => {
    let answers = 0;
    const q = fakeQbit({ 'GET /api/v2/app/version': () => (answers++ === 1 ? text('Forbidden', 403) : text('v5.0.2')) });
    const client = createQbitClient(CFG, q.fetch);
    await client.version();
    expect(await client.version()).toBe('v5.0.2');
    expect(q.calls.filter((c) => c.path === '/api/v2/auth/login')).toHaveLength(2);
  });

  it('gives up when the session is refused twice', async () => {
    const q = fakeQbit({ 'GET /api/v2/app/version': () => text('Forbidden', 403) });
    await expect(createQbitClient(CFG, q.fetch).version()).rejects.toMatchObject({ kind: 'unauthorized' });
  });

  it('reads the free space of the default save path, in bytes', async () => {
    const q = fakeQbit({ 'GET /api/v2/sync/maindata': () => json({ rid: 1, full_update: true, torrents: {}, server_state: { free_space_on_disk: 123_456_789_012 } }) });
    expect(await createQbitClient(CFG, q.fetch).freeSpaceBytes()).toBe(123_456_789_012);
    expect(q.calls[1]!.path).toBe('/api/v2/sync/maindata?rid=0');
  });

  it.each([{}, { server_state: {} }, { server_state: { free_space_on_disk: 'lots' } }, { server_state: { free_space_on_disk: -1 } }])(
    'refuses a maindata without a usable free space: %j',
    async (body) => {
      const q = fakeQbit({ 'GET /api/v2/sync/maindata': () => json(body) });
      await expect(createQbitClient(CFG, q.fetch).freeSpaceBytes()).rejects.toMatchObject({ kind: 'http', message: 'Unexpected response' });
    },
  );

  it('reports a refused request (Host header or CSRF check) as unauthorized', async () => {
    const q = fakeQbit({ 'GET /api/v2/app/version': () => text('Unauthorized', 401) });
    await expect(createQbitClient(CFG, q.fetch).version()).rejects.toMatchObject({ kind: 'unauthorized', status: 401 });
  });

  it('never puts the password or the host in a network error', async () => {
    const boom = (async () => {
      throw new TypeError('connect ECONNREFUSED qbittorrent S3CRET');
    }) as unknown as typeof fetch;
    const err = await createQbitClient(CFG, boom).version().catch((e) => e);
    expect(err).toMatchObject({ kind: 'unreachable', message: 'Unreachable' });
  });

  it('only ever sends GET, and POST for the sign-in, when it only reads', async () => {
    const q = fakeQbit({ 'GET /api/v2/app/version': () => text('v5'), 'GET /api/v2/sync/maindata': () => json({ server_state: { free_space_on_disk: 1 } }) });
    const client = createQbitClient(CFG, q.fetch);
    await client.version();
    await client.freeSpaceBytes();
    expect(q.calls.filter((c) => c.method !== 'GET').map((c) => c.path)).toEqual(['/api/v2/auth/login']);
    expect(Object.keys(client).filter((k) => /delete|remove/i.test(k))).toEqual(['removeTorrent']);
  });
});

describe('qBittorrent torrents', () => {
  const T = (over: Record<string, unknown> = {}) => ({
    hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    name: 'Film.2160p',
    size: 42 * 1024 ** 3,
    progress: 1,
    seeding_time: 31 * 86_400,
    completion_on: 1_700_000_000,
    ratio: 1.42,
    category: 'radarr',
    tracker: 'https://tracker.example/announce/PASSKEY123',
    state: 'stalledUP',
    ...over,
  });

  it('lists the torrents with what cleaning needs, the tracker as a host only', async () => {
    const q = fakeQbit({ 'GET /api/v2/torrents/info': () => json([T(), T({ hash: 'B'.repeat(40), tracker: '', ratio: -1 }), { hash: 'bad' }]) });
    const list = await createQbitClient(CFG, q.fetch).listTorrents();
    expect(list).toEqual([
      { hash: 'a'.repeat(40), name: 'Film.2160p', sizeBytes: 42 * 1024 ** 3, complete: true, seedingSeconds: 31 * 86_400, completedAt: 1_700_000_000, ratio: 1.42, category: 'radarr', trackerHost: 'tracker.example' },
      { hash: 'b'.repeat(40), name: 'Film.2160p', sizeBytes: 42 * 1024 ** 3, complete: true, seedingSeconds: 31 * 86_400, completedAt: 1_700_000_000, ratio: null, category: 'radarr', trackerHost: null },
    ]);
    expect(JSON.stringify(list)).not.toContain('PASSKEY');
  });

  it('reads one torrent by its hash', async () => {
    const q = fakeQbit({ 'GET /api/v2/torrents/info': () => json([T()]) });
    expect((await createQbitClient(CFG, q.fetch).getTorrent('A'.repeat(40)))?.hash).toBe('a'.repeat(40));
    expect(q.calls[1]!.path).toBe(`/api/v2/torrents/info?hashes=${'a'.repeat(40)}`);
  });

  it('removes exactly one torrent, by POST, keeping or deleting its files as asked', async () => {
    const q = fakeQbit({ 'POST /api/v2/torrents/delete': () => text('', 200) });
    const client = createQbitClient(CFG, q.fetch);
    await client.removeTorrent('A'.repeat(40), { deleteFiles: false });
    await client.removeTorrent('c'.repeat(64), { deleteFiles: true });
    const removes = q.calls.filter((c) => c.path === '/api/v2/torrents/delete');
    expect(removes.map((c) => Object.fromEntries(new URLSearchParams(c.body!)))).toEqual([
      { hashes: 'a'.repeat(40), deleteFiles: 'false' },
      { hashes: 'c'.repeat(64), deleteFiles: 'true' },
    ]);
  });

  it.each(['all', `${'a'.repeat(40)}|${'b'.repeat(40)}`, 'xyz', '', 'a'.repeat(39)])('never sends anything but one hash: %s', async (hash) => {
    const q = fakeQbit({ 'POST /api/v2/torrents/delete': () => text('', 200) });
    await expect(createQbitClient(CFG, q.fetch).removeTorrent(hash, { deleteFiles: false })).rejects.toThrow();
    expect(q.calls).toHaveLength(0);
  });
});
