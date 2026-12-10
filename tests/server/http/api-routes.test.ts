import { describe, expect, it } from 'vitest';
import { upsertInstance } from '../../../src/server/arr/instances.js';
import { call, loginCookie, makeApp, type Res } from './helpers.js';

const okFetch = (async () => new Response('{"version":"5.3.6"}', { status: 200 })) as unknown as typeof fetch;

async function authed(over: Parameters<typeof makeApp>[0] = {}) {
  const made = await makeApp(over);
  return { ...made, cookie: await loginCookie(made.app) };
}

const auditRows = (db: Awaited<ReturnType<typeof makeApp>>['db'], event: string) =>
  (db.prepare('SELECT details FROM audit_log WHERE event = ? ORDER BY id').all(event) as { details: string }[]).map((r) => JSON.parse(r.details));

describe('settings', () => {
  it('returns the defaults and applies a patch', async () => {
    const { app, cookie } = await authed();
    expect(await (await call(app, 'GET', '/api/settings', { cookie })).json()).toMatchObject({ minGainGb: 3, batchSize: 50, seasonPacksOnly: true });
    const res = await call(app, 'PATCH', '/api/settings', { cookie, body: { batchSize: 80, seasonPacksOnly: false } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ batchSize: 80, seasonPacksOnly: false, minGainGb: 3 });
    expect(await (await call(app, 'GET', '/api/settings', { cookie })).json()).toMatchObject({ batchSize: 80 });
  });

  it('answers 400 with the field for an out-of-range, mistyped or unknown value', async () => {
    const { app, cookie } = await authed();
    const range = await call(app, 'PATCH', '/api/settings', { cookie, body: { batchSize: 100000 } });
    expect(range.status).toBe(400);
    expect((await range.json()).error).toMatchObject({ code: 'VALIDATION', field: 'batchSize' });

    const type = await call(app, 'PATCH', '/api/settings', { cookie, body: { minGainGb: 'lots' } });
    expect(type.status).toBe(400);
    expect((await type.json()).error).toMatchObject({ code: 'VALIDATION', field: 'minGainGb' });

    const same = await call(app, 'PATCH', '/api/settings', { cookie, body: { windowStartHour: 3, windowEndHour: 3 } });
    expect(same.status).toBe(400);
    expect((await same.json()).error).toMatchObject({ code: 'VALIDATION', field: 'windowEndHour' });

    const unknown = await call(app, 'PATCH', '/api/settings', { cookie, body: { surprise: 1 } });
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).error.code).toBe('VALIDATION');
  });

  it('audits the names of the fields that changed, never the values', async () => {
    const { app, db, cookie } = await authed();
    await call(app, 'PATCH', '/api/settings', { cookie, body: { batchSize: 80, minGainGb: 7.5, seasonPacksOnly: true } });
    // seasonPacksOnly already true: not a change.
    expect(auditRows(db, 'settings_updated')).toEqual([{ fields: 'batchSize,minGainGb' }]);
    await call(app, 'PATCH', '/api/settings', { cookie, body: { batchSize: 80 } });
    await call(app, 'PATCH', '/api/settings', { cookie, body: { batchSize: 9999 } });
    expect(auditRows(db, 'settings_updated')).toHaveLength(1);
  });
});

describe('audit log', () => {
  it('lists events newest first, with a default of 100 and a maximum of 500', async () => {
    const { app, db, cookie } = await authed();
    const insert = db.prepare("INSERT INTO audit_log (at, event, details) VALUES ('2026-11-06T12:00:00.000Z', 'login_failure', '{\"ip\":\"1.2.3.4\"}')");
    for (let i = 0; i < 600; i++) insert.run();

    const def = await (await call(app, 'GET', '/api/audit', { cookie })).json();
    expect(def.events).toHaveLength(100);
    expect(def.events[0].id).toBeGreaterThan(def.events[1].id);
    expect(def.events[0]).toEqual({ id: expect.any(Number), at: '2026-11-06T12:00:00.000Z', event: 'login_failure', details: { ip: '1.2.3.4' } });
    expect((await (await call(app, 'GET', '/api/audit?limit=500', { cookie })).json()).events).toHaveLength(500);
    expect((await (await call(app, 'GET', '/api/audit?limit=7', { cookie })).json()).events).toHaveLength(7);
    for (const bad of ['501', '0', '-1', 'abc', '1.5']) {
      const res = await call(app, 'GET', `/api/audit?limit=${bad}`, { cookie });
      expect(res.status, bad).toBe(400);
      expect((await res.json()).error).toMatchObject({ code: 'VALIDATION', field: 'limit' });
    }
  });

  it('records logins and account changes without secrets', async () => {
    const { app, db, cookie } = await authed();
    await call(app, 'POST', '/api/auth/login', { body: { username: 'admin', password: 'wrong wrong wrong' } });
    const dump = JSON.stringify(await (await call(app, 'GET', '/api/audit?limit=500', { cookie })).json());
    expect(dump).toContain('login_success');
    expect(dump).toContain('login_failure');
    expect(dump).not.toContain('wrong wrong wrong');
  });
});

describe('connections', () => {
  it('saves a connection and lists it without its key', async () => {
    const { app, cookie } = await authed();
    expect(await (await call(app, 'GET', '/api/connections', { cookie })).json()).toEqual([]);
    const put = await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'http://radarr:7878/', apiKey: 'KEY123' } });
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ service: 'radarr', baseUrl: 'http://radarr:7878', enabled: true, hasApiKey: true });
    const list = await (await call(app, 'GET', '/api/connections', { cookie })).json();
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain('KEY123');
  });

  it('keeps the saved key when the field is left out', async () => {
    const { app, cookie } = await authed();
    await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'http://radarr:7878', apiKey: 'KEY123' } });
    const res = await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'http://radarr:7878', enabled: false } });
    expect(res.status).toBe(200);
    expect((await res.json()).enabled).toBe(false);
  });

  it('answers 404 for an unknown service', async () => {
    const { app, cookie } = await authed();
    for (const [method, path] of [
      ['PUT', '/api/connections/lidarr'],
      ['POST', '/api/connections/lidarr/test'],
    ] as const) {
      const res = await call(app, method, path, { cookie, body: { baseUrl: 'http://x:1', apiKey: 'k' } });
      expect(res.status, path).toBe(404);
      expect((await res.json()).error.code).toBe('NOT_FOUND');
    }
  });

  it('maps each connection error to its status', async () => {
    const { app, db, cookie } = await authed({ isReplacementRunning: (s) => s === 'sonarr' });
    const put = (service: string, body: unknown) => call(app, 'PUT', `/api/connections/${service}`, { cookie, body });
    const code = async (res: Res) => (await res.json()).error.code;

    const invalidUrl = await put('radarr', { baseUrl: 'ftp://radarr', apiKey: 'k' });
    expect([invalidUrl.status, await code(invalidUrl)]).toEqual([400, 'INVALID_URL']);
    const noKey = await put('radarr', { baseUrl: 'http://radarr:7878' });
    expect([noKey.status, await code(noKey)]).toEqual([400, 'API_KEY_REQUIRED']);
    const badKey = await put('radarr', { baseUrl: 'http://radarr:7878', apiKey: 'has space' });
    expect([badKey.status, await code(badKey)]).toEqual([400, 'INVALID_API_KEY']);
    const running = await put('sonarr', { baseUrl: 'http://sonarr:8989', apiKey: 'k' });
    expect([running.status, await code(running)]).toEqual([409, 'REPLACEMENT_RUNNING']);
    const notConfigured = await call(app, 'POST', '/api/connections/radarr/test', { cookie });
    expect([notConfigured.status, await code(notConfigured)]).toEqual([404, 'NOT_CONFIGURED']);

    // Saved with another encryption key: the safe message comes back, nothing else.
    upsertInstance(db, Buffer.alloc(32, 9), { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'OLDKEY' });
    const decrypt = await call(app, 'POST', '/api/connections/radarr/test', { cookie });
    expect(decrypt.status).toBe(500);
    const body = await decrypt.json();
    expect(body.error.code).toBe('DECRYPT_FAILED');
    expect(body.error.message).toContain('radarr');
  });

  it('tests the saved connection and stores the result', async () => {
    const { app, cookie } = await authed({ fetchImpl: okFetch });
    await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'http://radarr:7878', apiKey: 'KEY123' } });
    const res = await call(app, 'POST', '/api/connections/radarr/test', { cookie });
    expect(await res.json()).toEqual({ ok: true, version: '5.3.6', error: null });
    expect((await (await call(app, 'GET', '/api/connections', { cookie })).json())[0]).toMatchObject({ lastTestOk: true, version: '5.3.6' });
  });

  it('tests typed values without saving them, and refuses to reuse the saved key for another URL', async () => {
    const seen: string[] = [];
    const spy = (async (url: string, init: RequestInit) => {
      seen.push(`${url} ${new Headers(init.headers).get('x-api-key')}`);
      return new Response('{"version":"5.0"}', { status: 200 });
    }) as unknown as typeof fetch;
    const { app, cookie } = await authed({ fetchImpl: spy });
    await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'http://radarr:7878', apiKey: 'SAVED' } });

    const typed = await call(app, 'POST', '/api/connections/radarr/test', { cookie, body: { baseUrl: 'http://other:7878', apiKey: 'TYPED' } });
    expect((await typed.json()).ok).toBe(true);
    const sameUrl = await call(app, 'POST', '/api/connections/radarr/test', { cookie, body: { baseUrl: 'http://radarr:7878' } });
    expect((await sameUrl.json()).ok).toBe(true);
    const otherUrl = await call(app, 'POST', '/api/connections/radarr/test', { cookie, body: { baseUrl: 'http://elsewhere:7878' } });
    expect(otherUrl.status).toBe(400);
    expect((await otherUrl.json()).error.code).toBe('API_KEY_REQUIRED');

    expect(seen).toEqual(['http://other:7878/api/v3/system/status TYPED', 'http://radarr:7878/api/v3/system/status SAVED']);
    expect((await (await call(app, 'GET', '/api/connections', { cookie })).json())[0]).toMatchObject({ baseUrl: 'http://radarr:7878', lastTestOk: null });
  });

  it('reports a failed test as data, not as an error', async () => {
    const { app, cookie } = await authed({ fetchImpl: (async () => new Response('', { status: 401 })) as unknown as typeof fetch });
    await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'http://radarr:7878', apiKey: 'KEY123' } });
    const res = await call(app, 'POST', '/api/connections/radarr/test', { cookie });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: false, version: null, error: 'API key rejected' });
  });

  it('audits connection changes', async () => {
    const { app, db, cookie } = await authed();
    await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'http://radarr:7878', apiKey: 'KEY123' } });
    expect(auditRows(db, 'connection_updated')).toHaveLength(1);
  });
});
