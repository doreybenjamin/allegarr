import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/server/http/app.js';
import { getClientIp } from '../../../src/server/http/security.js';
import { dbWithAccount } from '../auth/helpers.js';
import { call, KEY, loginCookie, makeApp, ORIGIN, PASSWORD, requiredDeps, T0, type Res } from './helpers.js';

afterEach(() => vi.restoreAllMocks());

type HeaderReader = { req: { header: (name: string) => string | undefined } };
const remoteFromHeader = (c: HeaderReader) => c.req.header('x-test-remote');

describe('session cookie', () => {
  it('is HttpOnly, Secure, SameSite=Strict, host-bound and lasts 30 days', async () => {
    const { app } = await makeApp();
    const res = await call(app, 'POST', '/api/auth/login', { body: { username: 'admin', password: PASSWORD } });
    expect(res.status).toBe(200);
    const raw = res.headers.get('set-cookie')!;
    expect(raw).toMatch(/^__Host-allegarr_session=[A-Za-z0-9_-]{43};/);
    expect(raw).toContain('HttpOnly');
    expect(raw).toContain('Secure');
    expect(raw).toContain('SameSite=Strict');
    expect(raw).toContain('Path=/');
    expect(raw).toContain('Max-Age=2592000');
    expect(raw).not.toMatch(/Domain=/i);
  });

  it('is not accepted under another name', async () => {
    const { app } = await makeApp();
    const cookie = await loginCookie(app);
    expect((await call(app, 'GET', '/api/auth/me', { cookie: cookie.replace('__Host-', '') })).status).toBe(401);
  });

  it('stops working after the idle expiry', async () => {
    let now = T0;
    const { app } = await makeApp({ now: () => now });
    const cookie = await loginCookie(app);
    expect((await call(app, 'GET', '/api/auth/me', { cookie })).status).toBe(200);
    now = new Date(T0.getTime() + 8 * 86_400_000);
    expect((await call(app, 'GET', '/api/auth/me', { cookie })).status).toBe(401);
  });
});

describe('Origin check', () => {
  it('refuses a mutating request with a different or missing Origin, even with a valid session', async () => {
    const { app } = await makeApp();
    const cookie = await loginCookie(app);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      for (const origin of ['https://evil.example', 'https://allegarr.example.com.evil.example', 'http://allegarr.example.com', 'null', undefined]) {
        const headers: Record<string, string> = { Cookie: cookie };
        if (origin) headers.Origin = origin;
        const res = (await app.request('/api/auth/sessions/1', { method, headers })) as Res;
        expect(res.status, `${method} ${origin}`).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN_ORIGIN');
      }
    }
    expect((await call(app, 'GET', '/api/auth/me', { cookie })).status).toBe(200);
  });

  it('applies to public routes, before any processing', async () => {
    const { app, db } = await makeApp();
    const res = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'wrong wrong wrong' }),
    });
    expect(res.status).toBe(403);
    expect(db.prepare('SELECT COUNT(*) n FROM login_attempts').get()).toEqual({ n: 0 });
  });

  it('runs before the session check', async () => {
    const { app } = await makeApp();
    const res = await app.request('/api/settings', { method: 'PATCH', headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
  });

  it('does not ask reads for an Origin', async () => {
    const { app } = await makeApp();
    expect((await app.request('/health')).status).toBe(200);
  });
});

describe('security headers', () => {
  const CSP =
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

  it('are sent on every kind of response', async () => {
    const { app } = await makeApp();
    const cookie = await loginCookie(app);
    const responses = [
      await app.request('/health'),
      await app.request('/api/settings'), // 401
      await app.request('/api/settings', { method: 'PATCH', headers: { Origin: 'https://evil.example' } }), // 403
      await call(app, 'GET', '/api/settings', { cookie }), // 200
      await call(app, 'GET', '/api/nope', { cookie }), // 404
      await call(app, 'PATCH', '/api/settings', { cookie, body: { batchSize: 'x' } }), // 400
      await app.request('/not-an-api-path'), // 404 outside /api
    ];
    expect(responses.map((r) => r.status)).toEqual([200, 401, 403, 200, 404, 400, 404]);
    for (const res of responses) {
      expect(res.headers.get('content-security-policy')).toBe(CSP);
      expect(res.headers.get('content-security-policy')).not.toContain('unsafe-inline');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');
      expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin');
      expect(res.headers.get('x-frame-options')).toBe('DENY');
      expect(res.headers.get('server')).toBeNull();
      expect(res.headers.get('x-powered-by')).toBeNull();
    }
    for (const res of responses.slice(1, 6)) expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

describe('route protection', () => {
  it('answers 401, not 404, for an unknown API path without a session, and 404 with one', async () => {
    const { app } = await makeApp();
    expect((await call(app, 'GET', '/api/nothing-here')).status).toBe(401);
    expect((await call(app, 'POST', '/api/nothing-here')).status).toBe(401);
    const cookie = await loginCookie(app);
    const res = await call(app, 'GET', '/api/nothing-here', { cookie });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe('NOT_FOUND');
  });

  it('matches the public routes exactly', async () => {
    const { app } = await makeApp();
    for (const path of ['/api/setup/status/', '/api/setup/status/x', '/api/auth/login/', '/api/auth/login']) {
      expect((await call(app, 'GET', path)).status, path).toBe(401);
    }
  });
});

describe('client address', () => {
  const trusted = ['10.0.0.0/8', '172.16.0.0/12', 'fd00::/8', '::1'];

  it('walks X-Forwarded-For from the right, skipping trusted proxies', () => {
    expect(getClientIp('10.0.0.1', '198.51.100.5', trusted)).toBe('198.51.100.5');
    expect(getClientIp('10.0.0.1', '198.51.100.5, 10.0.0.2, 172.16.3.4', trusted)).toBe('198.51.100.5');
    // A spoofed left-hand entry is never reached: the first untrusted one from the right wins.
    expect(getClientIp('10.0.0.1', '6.6.6.6, 198.51.100.5, 10.0.0.2', trusted)).toBe('198.51.100.5');
  });

  it('reads a hop written with a port, as some proxies do', () => {
    expect(getClientIp('10.0.0.1', '198.51.100.5:4711', trusted)).toBe('198.51.100.5');
    expect(getClientIp('10.0.0.1', '[2001:db8::7]:443', trusted)).toBe('2001:db8::7');
    expect(getClientIp('10.0.0.1', '[2001:db8::7]', trusted)).toBe('2001:db8::7');
  });

  it('ignores X-Forwarded-For when the socket peer is not trusted', () => {
    expect(getClientIp('203.0.113.50', '198.51.100.5', trusted)).toBe('203.0.113.50');
    expect(getClientIp('203.0.113.50', '10.0.0.1', [])).toBe('203.0.113.50');
  });

  it('handles IPv6 and IPv4-mapped IPv6', () => {
    expect(getClientIp('::ffff:10.0.0.1', '198.51.100.5', trusted)).toBe('198.51.100.5');
    expect(getClientIp('::ffff:203.0.113.50', '198.51.100.5', trusted)).toBe('203.0.113.50');
    expect(getClientIp('::1', '2001:db8::7', trusted)).toBe('2001:db8::7');
    expect(getClientIp('fd00::5', '2001:db8::7, fd00::9', trusted)).toBe('2001:db8::7');
    expect(getClientIp('10.0.0.1', '::ffff:198.51.100.5', trusted)).toBe('198.51.100.5');
    expect(getClientIp('10.0.0.1', '198.51.100.5', ['::ffff:10.0.0.0/104'])).toBe('198.51.100.5');
  });

  it('does not guess when the header is malformed or absent', () => {
    expect(getClientIp('10.0.0.1', undefined, trusted)).toBe('10.0.0.1');
    expect(getClientIp('10.0.0.1', 'garbage', trusted)).toBe('10.0.0.1');
    expect(getClientIp('10.0.0.1', '198.51.100.5, , 10.0.0.2', trusted)).toBe('10.0.0.1');
    expect(getClientIp(undefined, '198.51.100.5', trusted)).toBe('unknown');
  });

  it('refuses invalid trusted proxy entries at start-up without leaking them', async () => {
    const db = await dbWithAccount();
    for (const bad of ['not-an-ip', '10.0.0.0/33', '10.0.0.0/x', '::1/129', '10.0.0.1/8/8', '']) {
      let message = '';
      try {
        createApp({ db, encryptionKey: KEY, publicOrigin: ORIGIN, trustedProxies: ['127.0.0.1', bad], ...requiredDeps(db) });
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message, bad).toMatch(/^Invalid trusted proxy entry at position 2/);
      if (bad) expect(message).not.toContain(bad);
    }
  });

  it('records the real client address only behind a trusted proxy', async () => {
    const { app } = await makeApp({ trustedProxies: ['10.0.0.0/8'], getRemoteAddress: remoteFromHeader });
    const viaProxy = await loginCookie(app, { 'x-test-remote': '10.0.0.1', 'X-Forwarded-For': '198.51.100.5' });
    await loginCookie(app, { 'x-test-remote': '203.0.113.50', 'X-Forwarded-For': '1.2.3.4' });
    const res = await (await call(app, 'GET', '/api/auth/sessions', { cookie: viaProxy })).json();
    expect(res.sessions.map((s: { ip: string }) => s.ip).sort()).toEqual(['198.51.100.5', '203.0.113.50']);
  });

  it('counts login failures per real address, not per proxy', async () => {
    const { app, db } = await makeApp({ trustedProxies: ['10.0.0.0/8'], getRemoteAddress: remoteFromHeader });
    await call(app, 'POST', '/api/auth/login', {
      body: { username: 'admin', password: 'wrong wrong wrong' },
      headers: { 'x-test-remote': '10.0.0.1', 'X-Forwarded-For': '198.51.100.5' },
    });
    expect(db.prepare("SELECT identifier FROM login_attempts WHERE scope = 'ip'").all()).toEqual([{ identifier: '198.51.100.5' }]);
  });

  it('works when the connection address is unavailable', async () => {
    const db = await dbWithAccount();
    const app = createApp({ db, encryptionKey: KEY, publicOrigin: ORIGIN, trustedProxies: [], now: () => T0, ...requiredDeps(db) });
    const res = await call(app as never, 'POST', '/api/auth/login', { body: { username: 'admin', password: PASSWORD } });
    expect(res.status).toBe(200);
  });
});

describe('request bodies and errors', () => {
  it('refuses a body above 64 KiB', async () => {
    const { app } = await makeApp();
    const res = await call(app, 'POST', '/api/auth/login', { body: { username: 'admin', password: 'x'.repeat(70_000) } });
    expect(res.status).toBe(413);
    expect((await res.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('answers validation failures with the field', async () => {
    const { app } = await makeApp();
    const res = await call(app, 'POST', '/api/auth/login', { body: { username: 'admin' } });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatchObject({ code: 'VALIDATION', field: 'password' });
    expect(typeof body.error.message).toBe('string');
    const bad = (await app.request('/api/auth/login', { method: 'POST', headers: { Origin: ORIGIN }, body: '{nope' })) as Res;
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe('VALIDATION');
  });

  it('answers an unexpected error with a generic 500 and logs only the class and route', async () => {
    const { app, db } = await makeApp();
    const cookie = await loginCookie(app);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.close();
    const res = await call(app, 'PATCH', '/api/settings', { cookie, body: { batchSize: 10 } });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { code: 'INTERNAL', message: 'An internal error occurred.' } });
    expect(res.headers.get('content-security-policy')).toBeTruthy();
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain('TypeError');
    expect(logged).toContain('/api/settings');
    expect(logged).not.toContain(cookie.split('=')[1]);
    expect(logged).not.toContain('batchSize');
  });
});

describe('health', () => {
  it('returns only the status', async () => {
    const { app } = await makeApp();
    expect(await (await app.request('/health')).json()).toEqual({ status: 'ok' });
  });
});

describe('api keys', () => {
  it('are never returned, in connections, settings, audit, sessions or errors', async () => {
    const SECRET = 'sekret-API-key-0123456789';
    const { app, db } = await makeApp({ fetchImpl: (async () => new Response('{"version":"5.0"}', { status: 200 })) as unknown as typeof fetch });
    const cookie = await loginCookie(app);
    const seen: string[] = [];
    const record = async (res: Response) => void seen.push(await res.text());

    await record(await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'http://radarr:7878', apiKey: SECRET } }));
    await record(await call(app, 'GET', '/api/connections', { cookie }));
    await record(await call(app, 'POST', '/api/connections/radarr/test', { cookie }));
    await record(await call(app, 'POST', '/api/connections/radarr/test', { cookie, body: { baseUrl: 'http://other:7878', apiKey: SECRET } }));
    await record(await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'http://other:7878' } })); // error
    await record(await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'http://radarr:7878', apiKey: `bad ${SECRET}` } })); // error
    await record(await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'http://x:1', apiKey: SECRET, [SECRET]: SECRET } })); // validation
    await record(await call(app, 'GET', '/api/settings', { cookie }));
    await record(await call(app, 'GET', '/api/audit?limit=500', { cookie }));
    await record(await call(app, 'GET', '/api/auth/sessions', { cookie }));
    await record(await call(app, 'GET', '/api/auth/me', { cookie }));

    expect(seen).toHaveLength(11);
    for (const body of seen) expect(body).not.toContain(SECRET);
    expect(JSON.stringify(db.prepare('SELECT * FROM arr_instances').all())).not.toContain(SECRET);
  });
});
