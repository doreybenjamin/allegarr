import { describe, expect, it, vi } from 'vitest';
import { ScannerError } from '../../../src/server/scanner/scanner.js';
import { call, loginCookie, makeApp } from './helpers.js';

async function authed(over: Parameters<typeof makeApp>[0] = {}) {
  const made = await makeApp(over);
  return { ...made, cookie: await loginCookie(made.app) };
}

const scannerWith = (startManual: () => unknown) => ({ rescan: vi.fn(), pause: vi.fn(), resume: vi.fn(), startManual }) as never;

describe('POST /api/scan/now', () => {
  it('starts a manual batch', async () => {
    const startManual = vi.fn(() => ({ key: 'manual:x' }));
    const { app, cookie } = await authed({ scanner: scannerWith(startManual) });
    const res = await call(app, 'POST', '/api/scan/now', { cookie, body: { service: 'sonarr' } });
    expect(res.status).toBe(200);
    expect(startManual).toHaveBeenCalledWith('sonarr');
  });

  it.each([undefined, {}])('scans films and series together when the body names no service: %j', async (body) => {
    const startManual = vi.fn(() => ({ key: 'manual:x' }));
    const { app, cookie } = await authed({ scanner: scannerWith(startManual) });
    const res = await call(app, 'POST', '/api/scan/now', { cookie, ...(body === undefined ? {} : { body }) });
    expect(res.status).toBe(200);
    expect(startManual).toHaveBeenCalledWith(undefined);
  });

  it.each([{ service: 'lidarr' }, { service: 'radarr', extra: 1 }, { service: ['radarr', 'sonarr'] }, { service: null }])('refuses a body that names anything but one service: %j', async (body) => {
    const startManual = vi.fn();
    const { app, cookie } = await authed({ scanner: scannerWith(startManual) });
    const res = await call(app, 'POST', '/api/scan/now', { cookie, ...(body === undefined ? {} : { body }) });
    expect(res.status).toBe(400);
    expect(startManual).not.toHaveBeenCalled();
  });

  it.each(['MANUAL_RUNNING', 'PAUSED', 'NIGHT_RUNNING'] as const)('answers 409 with the French reason on %s', async (code) => {
    const { app, cookie } = await authed({ scanner: scannerWith(() => { throw new ScannerError(code, 'Reason in English.'); }) });
    const res = await call(app, 'POST', '/api/scan/now', { cookie, body: { service: 'radarr' } });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatchObject({ code, message: 'Reason in English.' });
  });

  it('is journaled by the real scanner', async () => {
    const { app, db, cookie } = await authed({ connectors: () => [{ service: 'radarr' } as never] });
    expect((await call(app, 'POST', '/api/scan/now', { cookie, body: { service: 'radarr' } })).status).toBe(200);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'scan_manual_started'").get()).toEqual({ n: 1 });
  });
});

describe('POST /api/scan/reset', () => {
  it('resets the scan, and needs a session', async () => {
    const reset = vi.fn(async () => {});
    const { app, cookie } = await authed({ scanner: { reset } as never });
    expect((await call(app, 'POST', '/api/scan/reset')).status).toBe(401);
    expect(reset).not.toHaveBeenCalled();
    expect((await call(app, 'POST', '/api/scan/reset', { cookie })).status).toBe(200);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('refuses a body: the reset names nothing', async () => {
    const reset = vi.fn(async () => {});
    const { app, cookie } = await authed({ scanner: { reset } as never });
    expect((await call(app, 'POST', '/api/scan/reset', { cookie, body: { service: 'radarr' } })).status).toBe(400);
    expect(reset).not.toHaveBeenCalled();
  });

  it('answers 409 with the French reason while a replacement runs', async () => {
    const { app, cookie } = await authed({ scanner: { reset: async () => { throw new ScannerError('REPLACEMENT_RUNNING', 'Reason in English.'); } } as never });
    const res = await call(app, 'POST', '/api/scan/reset', { cookie });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatchObject({ code: 'REPLACEMENT_RUNNING', message: 'Reason in English.' });
  });

  it('is journaled by the real scanner and empties the scan data', async () => {
    const { app, db, cookie } = await authed();
    db.prepare("INSERT INTO titles (key, service, ref, title) VALUES ('radarr:movie:1', 'radarr', '{}', 'Film')").run();
    expect((await call(app, 'POST', '/api/scan/reset', { cookie })).status).toBe(200);
    expect(db.prepare('SELECT COUNT(*) AS n FROM titles').get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'scan_reset'").get()).toEqual({ n: 1 });
  });
});

describe('a saved connection', () => {
  it('asks for a library sync, and a refused change does not', async () => {
    const onConnectionSaved = vi.fn();
    const { app, cookie } = await authed({ onConnectionSaved });
    expect((await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'http://radarr:7878', apiKey: 'KEY123' } })).status).toBe(200);
    expect(onConnectionSaved).toHaveBeenCalledTimes(1);
    expect((await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'ftp://x' } })).status).toBe(400);
    expect(onConnectionSaved).toHaveBeenCalledTimes(1);
  });
});
