import { describe, expect, it } from 'vitest';
import { InstanceError } from '../../../src/server/arr/instances.js';
import { openDb, type Db } from '../../../src/server/db/index.js';
import { listIntegrations, readIntegration, testIntegration, upsertIntegration } from '../../../src/server/integrations/store.js';
import { KEY, T0 } from '../auth/helpers.js';

const rawRow = (db: Db, service: string) => db.prepare('SELECT * FROM integrations WHERE service = ?').get(service) as Record<string, unknown>;
const qbit = (db: Db, extra: Partial<Parameters<typeof upsertIntegration>[2]> = {}) =>
  upsertIntegration(db, KEY, { service: 'qbittorrent', baseUrl: 'http://qbittorrent:8080', username: 'admin', secret: 'P4SSWORD', ...extra }, { now: T0 });
const prowlarr = (db: Db, extra: Partial<Parameters<typeof upsertIntegration>[2]> = {}) =>
  upsertIntegration(db, KEY, { service: 'prowlarr', baseUrl: 'http://prowlarr:9696', secret: 'PROWLARR-KEY', ...extra }, { now: T0 });
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof InstanceError ? e.code : 'OTHER';
  }
  return undefined;
};

/** A qBittorrent and a Prowlarr behind one fetch. */
function services(opts: { loginBody?: string } = {}) {
  const calls: { url: string; headers: Headers; body: string | null }[] = [];
  const impl = (async (input: string, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, headers: new Headers(init.headers), body: init.body ? String(init.body) : null });
    if (url.endsWith('/api/v2/auth/login')) return new Response(opts.loginBody ?? 'Ok.', { headers: { 'set-cookie': 'SID=1; path=/' } });
    if (url.endsWith('/api/v2/app/version')) return new Response('v5.0.2');
    if (url.endsWith('/api/v1/system/status')) return new Response(JSON.stringify({ version: '1.30.2' }));
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl: impl, calls };
}

describe('upsertIntegration', () => {
  it('stores the secret encrypted and never exposes it', () => {
    const db = openDb(':memory:');
    const pub = qbit(db, { baseUrl: 'http://qbittorrent:8080/' });
    expect(pub).toEqual({ service: 'qbittorrent', baseUrl: 'http://qbittorrent:8080', username: 'admin', enabled: true, hasSecret: true, lastTestedAt: null, lastTestOk: null, lastTestError: null, version: null });
    expect(JSON.stringify([pub, rawRow(db, 'qbittorrent'), listIntegrations(db)])).not.toContain('P4SSWORD');
    expect(readIntegration(db, KEY, 'qbittorrent')).toEqual({ url: 'http://qbittorrent:8080', username: 'admin', secret: 'P4SSWORD' });
  });

  it('requires a user name for qBittorrent only', () => {
    const db = openDb(':memory:');
    expect(codeOf(() => qbit(db, { username: '  ' }))).toBe('USERNAME_REQUIRED');
    expect(prowlarr(db)).toMatchObject({ service: 'prowlarr', username: null });
  });

  it('requires the secret on creation and when the address changes, and keeps it otherwise', () => {
    const db = openDb(':memory:');
    expect(codeOf(() => upsertIntegration(db, KEY, { service: 'prowlarr', baseUrl: 'http://prowlarr:9696' }))).toBe('API_KEY_REQUIRED');
    prowlarr(db);
    expect(codeOf(() => upsertIntegration(db, KEY, { service: 'prowlarr', baseUrl: 'http://elsewhere:9696' }))).toBe('API_KEY_REQUIRED');
    upsertIntegration(db, KEY, { service: 'prowlarr', baseUrl: 'http://prowlarr:9696', enabled: false });
    expect(readIntegration(db, KEY, 'prowlarr')).toBeNull();
    upsertIntegration(db, KEY, { service: 'prowlarr', baseUrl: 'http://prowlarr:9696', enabled: true });
    expect(readIntegration(db, KEY, 'prowlarr')?.secret).toBe('PROWLARR-KEY');
  });

  it('refuses a bad address or a key that is not header-safe', () => {
    const db = openDb(':memory:');
    expect(codeOf(() => prowlarr(db, { baseUrl: 'http://user:pass@prowlarr' }))).toBe('INVALID_URL');
    expect(codeOf(() => prowlarr(db, { secret: 'KEY\nX' }))).toBe('INVALID_API_KEY');
    // A password may hold anything: it travels in a body.
    expect(qbit(db, { secret: 'pâss wörd\n' }).hasSecret).toBe(true);
    expect(listIntegrations(db).map((i) => i.service)).toEqual(['qbittorrent']);
  });

  it('resets the last test when the address, the user name or the secret changes, not when only enabled does', () => {
    const db = openDb(':memory:');
    qbit(db);
    const stamp = () => db.prepare("UPDATE integrations SET last_tested_at = 'x', last_test_ok = 1, version = '1'").run();
    stamp();
    expect(qbit(db, { secret: undefined, enabled: false })).toMatchObject({ lastTestOk: true, version: '1' });
    expect(qbit(db, { secret: undefined, username: 'other' })).toMatchObject({ lastTestOk: null, version: null });
    stamp();
    expect(qbit(db, { secret: 'NEW' })).toMatchObject({ lastTestOk: null, version: null });
  });

  it('audits the change without the secret', () => {
    const db = openDb(':memory:');
    qbit(db);
    const rows = db.prepare("SELECT details FROM audit_log WHERE event = 'connection_updated'").all() as { details: string }[];
    expect(JSON.parse(rows[0]!.details)).toMatchObject({ service: 'qbittorrent', created: 1 });
    expect(JSON.stringify(db.prepare('SELECT * FROM audit_log').all())).not.toContain('P4SSWORD');
  });
});

describe('testIntegration', () => {
  it('tests the saved qBittorrent by signing in, and saves the result', async () => {
    const db = openDb(':memory:');
    qbit(db);
    const s = services();
    expect(await testIntegration(db, KEY, 'qbittorrent', undefined, { fetchImpl: s.fetchImpl, now: T0 })).toEqual({ ok: true, version: 'v5.0.2', error: null });
    expect(rawRow(db, 'qbittorrent')).toMatchObject({ last_tested_at: T0.toISOString(), last_test_ok: 1, version: 'v5.0.2' });
    const refused = services({ loginBody: 'Fails.' });
    expect(await testIntegration(db, KEY, 'qbittorrent', undefined, { fetchImpl: refused.fetchImpl, now: T0 })).toEqual({ ok: false, version: null, error: 'Credentials rejected by qBittorrent' });
    expect(rawRow(db, 'qbittorrent')).toMatchObject({ last_test_ok: 0, last_test_error: 'Credentials rejected by qBittorrent' });
  });

  it('tests the saved Prowlarr with its key', async () => {
    const db = openDb(':memory:');
    prowlarr(db);
    const s = services();
    expect(await testIntegration(db, KEY, 'prowlarr', undefined, { fetchImpl: s.fetchImpl, now: T0 })).toEqual({ ok: true, version: '1.30.2', error: null });
    expect(s.calls[0]!.headers.get('x-api-key')).toBe('PROWLARR-KEY');
  });

  it('tests typed values without saving them or the result', async () => {
    const db = openDb(':memory:');
    const s = services();
    const res = await testIntegration(db, KEY, 'qbittorrent', { baseUrl: 'http://typed:8080/', username: 'me', secret: 'TYPED' }, { fetchImpl: s.fetchImpl });
    expect(res.ok).toBe(true);
    expect(s.calls[0]!.url).toBe('http://typed:8080/api/v2/auth/login');
    expect(listIntegrations(db)).toEqual([]);
  });

  it('sends the saved secret only to the saved address', async () => {
    const db = openDb(':memory:');
    qbit(db);
    const s = services();
    expect((await testIntegration(db, KEY, 'qbittorrent', { baseUrl: 'http://qbittorrent:8080/', username: 'admin' }, { fetchImpl: s.fetchImpl })).ok).toBe(true);
    expect(rawRow(db, 'qbittorrent').last_tested_at).toBeNull();
    await expect(testIntegration(db, KEY, 'qbittorrent', { baseUrl: 'http://other:8080', username: 'admin' }, { fetchImpl: s.fetchImpl })).rejects.toMatchObject({ code: 'API_KEY_REQUIRED' });
    expect(s.calls.every((c) => c.url.startsWith('http://qbittorrent:8080/'))).toBe(true);
  });

  it('throws NOT_CONFIGURED with nothing saved and nothing typed', async () => {
    await expect(testIntegration(openDb(':memory:'), KEY, 'prowlarr')).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
  });

  it('fails clearly when the encryption key changed', async () => {
    const db = openDb(':memory:');
    qbit(db);
    expect(codeOf(() => readIntegration(db, Buffer.alloc(32, 9), 'qbittorrent'))).toBe('DECRYPT_FAILED');
  });
});
