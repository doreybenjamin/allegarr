import { generateSync } from 'otplib';
import { describe, expect, it } from 'vitest';
import { openDb } from '../../../src/server/db/index.js';
import { getAccount } from '../../../src/server/auth/setup.js';
import { call, cookieOf, loginCookie, makeApp, PASSWORD, T0 } from './helpers.js';

const epoch = (d: Date) => Math.floor(d.getTime() / 1000);

const freshApp = () => makeApp({}, openDb(':memory:'));

describe('setup', () => {
  it('reports only whether setup is needed', async () => {
    const { app } = await freshApp();
    expect(await (await call(app, 'GET', '/api/setup/status')).json()).toEqual({ needsSetup: true });
    const done = await makeApp();
    expect(await (await call(done.app, 'GET', '/api/setup/status')).json()).toEqual({ needsSetup: false });
  });

  it('creates the account and starts a session', async () => {
    const { app, db } = await freshApp();
    const res = await call(app, 'POST', '/api/setup', { body: { username: 'admin', password: PASSWORD } });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('__Host-allegarr_session=');
    expect(getAccount(db)?.username).toBe('admin');
    expect((await call(app, 'GET', '/api/auth/me', { cookie: cookieOf(res) })).status).toBe(200);
    expect(await (await call(app, 'GET', '/api/setup/status')).json()).toEqual({ needsSetup: false });
  });

  it('refuses a weak password and a second setup', async () => {
    const { app, db } = await freshApp();
    const weak = await call(app, 'POST', '/api/setup', { body: { username: 'admin', password: 'short' } });
    expect(weak.status).toBe(400);
    expect((await weak.json()).error).toMatchObject({ code: 'VALIDATION', field: 'password' });
    expect(getAccount(db)?.password_hash).toBeUndefined();

    expect((await call(app, 'POST', '/api/setup', { body: { username: 'admin', password: PASSWORD } })).status).toBe(200);
    const again = await call(app, 'POST', '/api/setup', { body: { username: 'other', password: PASSWORD } });
    expect(again.status).toBe(403);
    expect((await again.json()).error.code).toBe('SETUP_CLOSED');
    expect(again.headers.get('set-cookie')).toBeNull();
    expect(getAccount(db)?.username).toBe('admin');
  });

  it('no longer accepts a setup token field', async () => {
    const { app } = await freshApp();
    const res = await call(app, 'POST', '/api/setup', { body: { setupToken: 'x', username: 'admin', password: PASSWORD } });
    expect(res.status).toBe(400);
  });

  it('writes nothing at all once the account exists', async () => {
    const { app, db } = await makeApp();
    const count = () => ({
      audit: (db.prepare('SELECT COUNT(*) n FROM audit_log').get() as { n: number }).n,
      attempts: (db.prepare('SELECT COUNT(*) n FROM login_attempts').get() as { n: number }).n,
    });
    const start = count();
    for (let i = 0; i < 20; i++) expect((await call(app, 'POST', '/api/setup', { body: { username: 'admin', password: PASSWORD } })).status).toBe(403);
    expect(count()).toEqual(start);
  });
});

describe('login and logout', () => {
  it('logs in, and the session reads back the account', async () => {
    const { app } = await makeApp();
    const cookie = await loginCookie(app);
    const me = await (await call(app, 'GET', '/api/auth/me', { cookie })).json();
    expect(me).toMatchObject({ username: 'admin', totpEnabled: false });
    expect(typeof me.sessionId).toBe('number');
  });

  it('answers the same 401 whatever the cause', async () => {
    const { app } = await makeApp();
    const unknown = await call(app, 'POST', '/api/auth/login', { body: { username: 'ghost', password: 'wrong wrong wrong' } });
    const wrong = await call(app, 'POST', '/api/auth/login', { body: { username: 'admin', password: 'wrong wrong wrong' } });
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    const a = await unknown.json();
    const b = await wrong.json();
    expect(a.error.code).toBe('INVALID_CREDENTIALS');
    // The delays of the two attempts differ (first failure: none, second: 2 s), the rest is identical.
    delete a.error.retryAfterSeconds;
    delete b.error.retryAfterSeconds;
    expect(a).toEqual(b);
    expect(wrong.headers.get('set-cookie')).toBeNull();
  });

  it('returns Retry-After once a delay applies, then locks', async () => {
    const { app } = await makeApp();
    const bad = () => call(app, 'POST', '/api/auth/login', { body: { username: 'admin', password: 'wrong wrong wrong' } });
    expect((await bad()).headers.get('retry-after')).toBeNull();
    const second = await bad();
    expect(second.headers.get('retry-after')).toBe('2');
    expect((await second.json()).error.retryAfterSeconds).toBe(2);
    // Attempts inside a delay are refused without counting.
    const blocked = await bad();
    expect(blocked.status).toBe(401);
    expect(blocked.headers.get('retry-after')).toBe('2');
  });

  it('requires the second-factor code once enabled', async () => {
    let now = T0;
    const { app } = await makeApp({ now: () => now });
    const cookie = await loginCookie(app);
    const begun = await (await call(app, 'POST', '/api/auth/totp/begin', { cookie, body: { confirmPassword: PASSWORD } })).json();
    const confirm = generateSync({ secret: begun.secret, epoch: epoch(T0) });
    expect((await call(app, 'POST', '/api/auth/totp/confirm', { cookie, body: { code: confirm } })).status).toBe(200);

    const without = await call(app, 'POST', '/api/auth/login', { body: { username: 'admin', password: PASSWORD } });
    expect(without.status).toBe(401);

    now = new Date(T0.getTime() + 3600_000);
    const code = generateSync({ secret: begun.secret, epoch: epoch(now) });
    const withCode = await call(app, 'POST', '/api/auth/login', { body: { username: 'admin', password: PASSWORD, code } });
    expect(withCode.status).toBe(200);
  });

  it('creates a new session at each login and drops the one it replaces', async () => {
    const { app } = await makeApp();
    const first = await loginCookie(app);
    const res = await call(app, 'POST', '/api/auth/login', { body: { username: 'admin', password: PASSWORD }, cookie: first });
    const second = cookieOf(res);
    expect(second).not.toBe(first);
    expect((await call(app, 'GET', '/api/auth/me', { cookie: first })).status).toBe(401);
    expect((await call(app, 'GET', '/api/auth/me', { cookie: second })).status).toBe(200);
  });

  it('logs out: the session is revoked and the cookie cleared', async () => {
    const { app } = await makeApp();
    const cookie = await loginCookie(app);
    const res = await call(app, 'POST', '/api/auth/logout', { cookie });
    expect(res.status).toBe(200);
    const set = res.headers.get('set-cookie')!;
    expect(set).toContain('__Host-allegarr_session=;');
    expect(set).toContain('Max-Age=0');
    expect((await call(app, 'GET', '/api/auth/me', { cookie })).status).toBe(401);
  });
});

describe('known browser', () => {
  it('gets its own cookie at sign-in, which lets it in while strangers hold the shared delay', async () => {
    let address = '203.0.113.9';
    const { app } = await makeApp({ getRemoteAddress: () => address });
    const first = await call(app, 'POST', '/api/auth/login', { body: { username: 'admin', password: PASSWORD } });
    const device = first.headers.getSetCookie().find((c) => c.startsWith('__Host-allegarr_device='))!;
    expect(device).toMatch(/HttpOnly/);
    expect(device).toMatch(/Secure/);
    expect(device).toMatch(/SameSite=Strict/);

    for (const stranger of ['198.51.100.1', '198.51.100.2']) {
      address = stranger;
      await call(app, 'POST', '/api/auth/login', { body: { username: 'admin', password: 'definitely wrong' } });
    }
    address = '203.0.113.9';
    const body = { username: 'admin', password: PASSWORD };
    expect((await call(app, 'POST', '/api/auth/login', { body })).status).toBe(401);
    expect((await call(app, 'POST', '/api/auth/login', { body, cookie: device.split(';')[0]! })).status).toBe(200);
  });
});

describe('sessions', () => {
  it('lists sessions, marks the current one, and revokes one or all', async () => {
    const { app } = await makeApp();
    const a = await loginCookie(app);
    const b = await loginCookie(app);
    const list = (await (await call(app, 'GET', '/api/auth/sessions', { cookie: b })).json()).sessions as { id: number; current: boolean }[];
    expect(list).toHaveLength(2);
    expect(list.filter((s) => s.current)).toHaveLength(1);
    const mine = list.find((s) => s.current)!;
    const other = list.find((s) => !s.current)!;
    expect(Object.keys(mine).sort()).toEqual(['createdAt', 'current', 'id', 'ip', 'lastSeenAt', 'userAgent']);

    expect((await call(app, 'DELETE', `/api/auth/sessions/${other.id}`, { cookie: b })).status).toBe(200);
    expect((await call(app, 'GET', '/api/auth/me', { cookie: a })).status).toBe(401);
    expect((await call(app, 'DELETE', `/api/auth/sessions/${other.id}`, { cookie: b })).status).toBe(404);
    expect((await call(app, 'DELETE', '/api/auth/sessions/abc', { cookie: b })).status).toBe(400);

    const all = await call(app, 'DELETE', '/api/auth/sessions', { cookie: b });
    expect(all.status).toBe(200);
    expect(all.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await call(app, 'GET', '/api/auth/me', { cookie: b })).status).toBe(401);
  });

  it('clears the cookie when the current session is revoked', async () => {
    const { app } = await makeApp();
    const cookie = await loginCookie(app);
    const me = await (await call(app, 'GET', '/api/auth/me', { cookie })).json();
    const res = await call(app, 'DELETE', `/api/auth/sessions/${me.sessionId}`, { cookie });
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
  });
});

describe('password change', () => {
  it('changes the password and closes every session', async () => {
    const { app } = await makeApp();
    const a = await loginCookie(app);
    const b = await loginCookie(app);
    const res = await call(app, 'POST', '/api/auth/password', { cookie: a, body: { current: PASSWORD, next: 'a brand new password' } });
    expect(res.status).toBe(200);
    expect((await call(app, 'GET', '/api/auth/me', { cookie: a })).status).toBe(401);
    expect((await call(app, 'GET', '/api/auth/me', { cookie: b })).status).toBe(401);
    const login = await call(app, 'POST', '/api/auth/login', { body: { username: 'admin', password: 'a brand new password' } });
    expect(login.status).toBe(200);
  });

  it('refuses a wrong current password and a weak new one', async () => {
    const { app } = await makeApp();
    const cookie = await loginCookie(app);
    const wrong = await call(app, 'POST', '/api/auth/password', { cookie, body: { current: 'not the password', next: 'a brand new password' } });
    expect(wrong.status).toBe(403);
    expect((await wrong.json()).error.code).toBe('INVALID_PASSWORD');
    const weak = await call(app, 'POST', '/api/auth/password', { cookie, body: { current: PASSWORD, next: 'short' } });
    expect(weak.status).toBe(400);
    expect((await weak.json()).error).toMatchObject({ code: 'VALIDATION', field: 'next' });
    expect((await call(app, 'GET', '/api/auth/me', { cookie })).status).toBe(200);
  });
});

describe('two-factor enrollment', () => {
  it('requires the current password to begin, so a stolen session cannot enroll its own factor', async () => {
    const { app, db } = await makeApp();
    const cookie = await loginCookie(app);
    const secretStored = () => (getAccount(db) as unknown as { encrypted_totp_secret: string | null }).encrypted_totp_secret;

    const missing = await call(app, 'POST', '/api/auth/totp/begin', { cookie, body: {} });
    expect(missing.status).toBe(400);
    expect((await missing.json()).error).toMatchObject({ code: 'VALIDATION', field: 'confirmPassword' });

    const wrong = await call(app, 'POST', '/api/auth/totp/begin', { cookie, body: { confirmPassword: 'not the password' } });
    expect(wrong.status).toBe(403);
    expect((await wrong.json()).error.code).toBe('INVALID_PASSWORD');
    expect(secretStored()).toBeNull();

    const ok = await call(app, 'POST', '/api/auth/totp/begin', { cookie, body: { confirmPassword: PASSWORD } });
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.uri).toMatch(/^otpauth:\/\/totp\//);
    expect(body.secret).toMatch(/^[A-Z2-7]+$/);
    expect(body.recoveryCodes).toHaveLength(10);
    expect(secretStored()).not.toBeNull();
  });

  it('closes every other session once the second factor is on, and keeps the one that turned it on', async () => {
    const { app } = await makeApp();
    const other = await loginCookie(app);
    const cookie = await loginCookie(app);
    const begun = await (await call(app, 'POST', '/api/auth/totp/begin', { cookie, body: { confirmPassword: PASSWORD } })).json();
    const code = generateSync({ secret: begun.secret, epoch: epoch(T0) });
    expect((await call(app, 'POST', '/api/auth/totp/confirm', { cookie, body: { code } })).status).toBe(200);
    expect((await call(app, 'GET', '/api/auth/me', { cookie })).status).toBe(200);
    // A session opened before, with the password alone, must not outlive the new protection.
    expect((await call(app, 'GET', '/api/auth/me', { cookie: other })).status).toBe(401);
  });

  it('confirms with a valid code, then disables with the password and a code', async () => {
    // A clock the test moves: wrong attempts are throttled.
    let now = T0;
    const { app } = await makeApp({ now: () => now });
    const cookie = await loginCookie(app);
    const begun = await (await call(app, 'POST', '/api/auth/totp/begin', { cookie, body: { confirmPassword: PASSWORD } })).json();

    const bad = await call(app, 'POST', '/api/auth/totp/confirm', { cookie, body: { code: '000000' } });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe('INVALID_CODE');

    const code = generateSync({ secret: begun.secret, epoch: epoch(T0) });
    expect((await call(app, 'POST', '/api/auth/totp/confirm', { cookie, body: { code } })).status).toBe(200);
    expect((await (await call(app, 'GET', '/api/auth/me', { cookie })).json()).totpEnabled).toBe(true);

    // Already enabled: starting again is refused.
    expect((await call(app, 'POST', '/api/auth/totp/begin', { cookie, body: { confirmPassword: PASSWORD } })).status).toBe(409);

    const wrong = await call(app, 'POST', '/api/auth/totp/disable', { cookie, body: { password: 'not the password', code: begun.recoveryCodes[0] } });
    expect(wrong.status).toBe(403);
    expect((await wrong.json()).error.code).toBe('INVALID_PASSWORD');
    // The password alone is not enough: a session and a password must not be able to drop the second factor.
    const noCode = await call(app, 'POST', '/api/auth/totp/disable', { cookie, body: { password: PASSWORD } });
    expect(noCode.status).toBe(400);
    const badCode = await call(app, 'POST', '/api/auth/totp/disable', { cookie, body: { password: PASSWORD, code: '000000' } });
    expect(badCode.status).toBe(403);
    expect((await badCode.json()).error.code).toBe('INVALID_CODE');
    expect((await (await call(app, 'GET', '/api/auth/me', { cookie })).json()).totpEnabled).toBe(true);
    // Past the delay set by the wrong attempts, a recovery code works too (the TOTP code of this step was just used to confirm).
    now = new Date(T0.getTime() + 60_000);
    expect((await call(app, 'POST', '/api/auth/totp/disable', { cookie, body: { password: PASSWORD, code: begun.recoveryCodes[0] } })).status).toBe(200);
    expect((await (await call(app, 'GET', '/api/auth/me', { cookie })).json()).totpEnabled).toBe(false);
  });
});
