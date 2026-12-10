import { describe, expect, it, vi } from 'vitest';
import { ScannerError } from '../../../src/server/scanner/scanner.js';
import { call, loginCookie, makeApp } from './helpers.js';

async function authed(over: Parameters<typeof makeApp>[0] = {}) {
  const made = await makeApp(over);
  return { ...made, cookie: await loginCookie(made.app) };
}

const rows = (db: Awaited<ReturnType<typeof makeApp>>['db'], event: string) =>
  (db.prepare('SELECT details FROM audit_log WHERE event = ? ORDER BY id').all(event) as { details: string }[]).map((r) => JSON.parse(r.details));

describe('GET /api/audit: paging and categories', () => {
  const seed = (db: Awaited<ReturnType<typeof makeApp>>['db']) => {
    const insert = db.prepare("INSERT INTO audit_log (at, event, details) VALUES ('2026-11-06T12:00:00.000Z', ?, '{}')");
    for (let i = 0; i < 5; i++) insert.run('scan_paused');
    for (let i = 0; i < 3; i++) insert.run('replacement_done');
    for (let i = 0; i < 2; i++) insert.run('password_changed');
  };

  it('answers the total, and a page from an offset', async () => {
    const { app, db, cookie } = await authed();
    seed(db);
    const all = db.prepare('SELECT COUNT(*) n FROM audit_log').get() as { n: number };
    const page = await (await call(app, 'GET', '/api/audit?limit=4&offset=4', { cookie })).json();
    expect(page.total).toBe(all.n);
    expect(page.events).toHaveLength(4);
    const first = await (await call(app, 'GET', '/api/audit?limit=4', { cookie })).json();
    expect(first.events.map((e: { id: number }) => e.id)).not.toEqual(page.events.map((e: { id: number }) => e.id));
  });

  it.each([
    ['scan', 'scan_paused', 5],
    ['replacement', 'replacement_done', 3],
    ['account', 'password_changed', 2],
  ])('keeps the events of the category %s', async (category, event, count) => {
    const { app, db, cookie } = await authed();
    seed(db);
    const res = await (await call(app, 'GET', `/api/audit?category=${category}&limit=100`, { cookie })).json();
    expect(res.total).toBeGreaterThanOrEqual(count);
    expect(res.events.length).toBeGreaterThanOrEqual(count);
    expect(res.events.some((e: { event: string }) => e.event === event)).toBe(true);
    expect(res.events.some((e: { event: string }) => e.event === 'scan_paused')).toBe(category === 'scan');
  });

  it('refuses an unknown category or a bad offset', async () => {
    const { app, cookie } = await authed();
    expect((await call(app, 'GET', '/api/audit?category=nope', { cookie })).status).toBe(400);
    expect((await call(app, 'GET', '/api/audit?offset=-1', { cookie })).status).toBe(400);
  });
});

describe('what the journal records', () => {
  it('journals a logout and the revocation of sessions', async () => {
    const { app, db, cookie } = await authed();
    const other = await loginCookie(app);
    const list = (await (await call(app, 'GET', '/api/auth/sessions', { cookie })).json()).sessions as { id: number; current: boolean }[];
    await call(app, 'DELETE', `/api/auth/sessions/${list.find((s) => !s.current)!.id}`, { cookie });
    expect(rows(db, 'session_revoked')).toEqual([{ scope: 'one' }]);
    await call(app, 'DELETE', '/api/auth/sessions', { cookie });
    expect(rows(db, 'session_revoked')).toEqual([{ scope: 'one' }, { scope: 'all' }]);
    const fresh = await loginCookie(app);
    await call(app, 'POST', '/api/auth/logout', { cookie: fresh });
    expect(rows(db, 'logout')).toHaveLength(1);
    void other;
  });

  it('journals a connection test, with its result and no secret', async () => {
    const ok = (async () => new Response('{"version":"5"}', { status: 200 })) as unknown as typeof fetch;
    const { app, db, cookie } = await authed({ fetchImpl: ok });
    await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'http://radarr:7878/', apiKey: 'KEY123' } });
    await call(app, 'POST', '/api/connections/radarr/test', { cookie });
    expect(rows(db, 'connection_tested')).toEqual([{ service: 'radarr', ok: 1 }]);
    expect(JSON.stringify(db.prepare('SELECT * FROM audit_log').all())).not.toContain('KEY123');
  });
});

describe('POST /api/scan/stop', () => {
  it('stops the scan, and needs a session', async () => {
    const stop = vi.fn();
    const { app, cookie } = await authed({ scanner: { stop } as never });
    expect((await call(app, 'POST', '/api/scan/stop')).status).toBe(401);
    expect(stop).not.toHaveBeenCalled();
    expect((await call(app, 'POST', '/api/scan/stop', { cookie })).status).toBe(200);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('answers 409 with the French reason when nothing runs', async () => {
    const { app, cookie } = await authed({ scanner: { stop: () => { throw new ScannerError('NOT_RUNNING', "No scan is running."); } } as never });
    const res = await call(app, 'POST', '/api/scan/stop', { cookie });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatchObject({ code: 'NOT_RUNNING' });
  });

  it('refuses a body', async () => {
    const stop = vi.fn();
    const { app, cookie } = await authed({ scanner: { stop } as never });
    expect((await call(app, 'POST', '/api/scan/stop', { cookie, body: { all: true } })).status).toBe(400);
    expect(stop).not.toHaveBeenCalled();
  });
});
