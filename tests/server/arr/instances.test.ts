import { describe, expect, it } from 'vitest';
import { openDb, type Db } from '../../../src/server/db/index.js';
import { activeConnectors, InstanceError, listInstances, readInstanceCredentials, testInstance, upsertInstance } from '../../../src/server/arr/instances.js';
import { KEY, T0 } from '../auth/helpers.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const impl = (fn: (url: string) => Promise<Response> | Response) => fn as unknown as typeof fetch;
const okFetch = impl(() => json({ version: '5.3.6.9' }));
const rawRow = (db: Db, service = 'radarr') => db.prepare('SELECT * FROM arr_instances WHERE service = ?').get(service) as Record<string, unknown>;
const radarr = (db: Db, extra: Partial<Parameters<typeof upsertInstance>[2]> = {}) =>
  upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'SECRET', ...extra }, { now: T0 });

function seedTitles(db: Db) {
  const t = db.prepare("INSERT INTO titles (key, service, ref, title) VALUES (?, ?, 'r', 't')");
  t.run('radarr:1', 'radarr');
  t.run('sonarr:1', 'sonarr');
  const c = db.prepare("INSERT INTO candidates (title_key, guid, indexer_id, indexer, title, size_bytes, scanned_at) VALUES (?, 'g', 1, 'i', 't', 1, 'x')");
  c.run('radarr:1');
  c.run('sonarr:1');
}
const count = (db: Db, sql: string) => (db.prepare(sql).get() as { n: number }).n;
const counts = (db: Db) => ({
  titles: count(db, 'SELECT COUNT(*) n FROM titles'),
  candidates: count(db, 'SELECT COUNT(*) n FROM candidates'),
  radarrTitles: count(db, "SELECT COUNT(*) n FROM titles WHERE service = 'radarr'"),
});
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof InstanceError ? e.code : 'OTHER';
  }
  return undefined;
};

describe('upsertInstance', () => {
  it('stores the key encrypted and never exposes it', () => {
    const db = openDb(':memory:');
    const pub = upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878/', apiKey: 'SECRET' });
    expect(JSON.stringify(pub)).not.toContain('SECRET');
    expect(JSON.stringify(rawRow(db))).not.toContain('SECRET');
    expect(JSON.stringify(listInstances(db))).not.toContain('SECRET');
    expect(pub.baseUrl).toBe('http://radarr:7878');
    expect(pub).toMatchObject({ service: 'radarr', enabled: true, hasApiKey: true, lastTestedAt: null, lastTestOk: null, version: null });
  });

  it('requires a key on creation and keeps the current one when empty', () => {
    const db = openDb(':memory:');
    expect(codeOf(() => upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878' }))).toBe('API_KEY_REQUIRED');
    expect(codeOf(() => upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: '  ' }))).toBe('API_KEY_REQUIRED');
    radarr(db);
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: '', enabled: false });
    expect(readInstanceCredentials(db, KEY, 'radarr')).toBeNull();
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', enabled: true });
    expect(readInstanceCredentials(db, KEY, 'radarr')).toEqual({ url: 'http://radarr:7878', apiKey: 'SECRET' });
  });

  it('keeps enabled when omitted on update', () => {
    const db = openDb(':memory:');
    radarr(db, { enabled: false });
    expect(radarr(db).enabled).toBe(false);
  });

  it.each(['ftp://x', 'not a url', 'http://user:pass@radarr', '', 'http://radarr:7878?apikey=x', 'http://radarr:7878/#top', 'http://radarr:7878/?'])(
    'refuses the url %s',
    (url) => {
      const db = openDb(':memory:');
      expect(codeOf(() => radarr(db, { baseUrl: url }))).toBe('INVALID_URL');
      expect(listInstances(db)).toEqual([]);
    },
  );

  it.each([
    'http://169.254.169.254',
    'http://169.254.10.20:7878',
    'http://[fe80::1]:7878',
    'http://[fd00:ec2::254]',
    'http://[::ffff:169.254.169.254]',
    'http://metadata.google.internal',
    'http://METADATA.google.internal./computeMetadata',
  ])('refuses the link-local or cloud metadata address %s', (url) => {
    const db = openDb(':memory:');
    expect(codeOf(() => radarr(db, { baseUrl: url }))).toBe('INVALID_URL');
  });

  it('accepts internal addresses and normalizes them', () => {
    const db = openDb(':memory:');
    expect(radarr(db, { baseUrl: 'http://radarr:7878' }).baseUrl).toBe('http://radarr:7878');
    expect(radarr(db, { baseUrl: 'http://192.168.1.10:7878/' }).baseUrl).toBe('http://192.168.1.10:7878');
    expect(radarr(db, { baseUrl: 'HTTPS://Radarr.Local:443//radarr//' }).baseUrl).toBe('https://radarr.local/radarr');
  });

  it('refuses a change while a replacement is running on the service', () => {
    const db = openDb(':memory:');
    radarr(db);
    const running = (s: string) => s === 'radarr';
    expect(codeOf(() => upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://other:7878', apiKey: 'N' }, { isReplacementRunning: running }))).toBe('REPLACEMENT_RUNNING');
    expect(rawRow(db).base_url).toBe('http://radarr:7878');
    expect(upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', apiKey: 'S' }, { isReplacementRunning: running }).service).toBe('sonarr');
  });

  it('clears titles and candidates of the service when the url changes, not the other service', () => {
    const db = openDb(':memory:');
    radarr(db);
    upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', apiKey: 'S' });
    seedTitles(db);
    radarr(db, { baseUrl: 'http://radarr:7878/' }); // same url once normalized
    expect(counts(db)).toMatchObject({ titles: 2, candidates: 2 });
    db.prepare("UPDATE arr_instances SET last_tested_at = 'x', last_test_ok = 1, version = '1' WHERE service = 'radarr'").run();
    const pub = radarr(db, { baseUrl: 'http://radarr2:7878' });
    expect(counts(db)).toEqual({ titles: 1, candidates: 1, radarrTitles: 0 });
    expect(pub).toMatchObject({ lastTestedAt: null, lastTestOk: null, lastTestError: null, version: null });
  });

  it('keeps titles when only the key changes, but resets the last test', () => {
    const db = openDb(':memory:');
    radarr(db);
    seedTitles(db);
    db.prepare("UPDATE arr_instances SET last_tested_at = 'x', last_test_ok = 1, version = '1'").run();
    const pub = radarr(db, { apiKey: 'NEW' });
    expect(counts(db).titles).toBe(2);
    expect(pub).toMatchObject({ lastTestedAt: null, lastTestOk: null, version: null });
    expect(readInstanceCredentials(db, KEY, 'radarr')?.apiKey).toBe('NEW');
  });

  it('refuses a new url without a new key, writing nothing', () => {
    const db = openDb(':memory:');
    radarr(db);
    seedTitles(db);
    expect(codeOf(() => upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://elsewhere:7878' }))).toBe('API_KEY_REQUIRED');
    expect(rawRow(db).base_url).toBe('http://radarr:7878');
    expect(counts(db).titles).toBe(2);
    expect(count(db, "SELECT COUNT(*) n FROM audit_log WHERE event = 'connection_updated'")).toBe(1);
  });

  it('keeps the last test when only enabled changes', () => {
    const db = openDb(':memory:');
    radarr(db);
    db.prepare("UPDATE arr_instances SET last_tested_at = 'x', last_test_ok = 1, version = '1'").run();
    const pub = upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', enabled: false });
    expect(pub).toMatchObject({ enabled: false, lastTestOk: true, version: '1' });
  });

  it('audits changes without the key', () => {
    const db = openDb(':memory:');
    radarr(db);
    radarr(db, { baseUrl: 'http://radarr2:7878', apiKey: 'ANOTHER' });
    const rows = db.prepare("SELECT event, details FROM audit_log WHERE event = 'connection_updated'").all() as { event: string; details: string }[];
    expect(rows).toHaveLength(2);
    expect(JSON.parse(rows[1]!.details)).toMatchObject({ service: 'radarr', urlChanged: 1, keyChanged: 1 });
    const all = JSON.stringify(db.prepare('SELECT * FROM audit_log').all());
    expect(all).not.toContain('SECRET');
    expect(all).not.toContain('ANOTHER');
  });
});

describe('readInstanceCredentials', () => {
  it('returns credentials only for an enabled instance', () => {
    const db = openDb(':memory:');
    expect(readInstanceCredentials(db, KEY, 'radarr')).toBeNull();
    radarr(db);
    expect(readInstanceCredentials(db, KEY, 'radarr')).toEqual({ url: 'http://radarr:7878', apiKey: 'SECRET' });
    expect(readInstanceCredentials(db, KEY, 'sonarr')).toBeNull();
    radarr(db, { enabled: false });
    expect(readInstanceCredentials(db, KEY, 'radarr')).toBeNull();
  });

  it('fails with a clear error when the encryption key cannot decrypt', () => {
    const db = openDb(':memory:');
    radarr(db);
    const other = Buffer.alloc(32, 9);
    expect(() => readInstanceCredentials(db, other, 'radarr')).toThrow(/encryption key/);
    expect(codeOf(() => readInstanceCredentials(db, other, 'radarr'))).toBe('DECRYPT_FAILED');
    expect(listInstances(db)).toHaveLength(1);
  });
});

describe('testInstance', () => {
  it('tests typed values without saving them or the result', async () => {
    const db = openDb(':memory:');
    radarr(db);
    const calls: string[] = [];
    const f = impl((url) => (calls.push(url), json({ version: '9.9' })));
    const res = await testInstance(db, KEY, 'radarr', { baseUrl: 'http://typed:1234/', apiKey: 'TYPED' }, { fetchImpl: f, now: T0 });
    expect(res).toEqual({ ok: true, version: '9.9', error: null });
    expect(calls[0]).toBe('http://typed:1234/api/v3/system/status');
    expect(rawRow(db)).toMatchObject({ base_url: 'http://radarr:7878', last_tested_at: null, last_test_ok: null, version: null });
    expect(readInstanceCredentials(db, KEY, 'radarr')?.apiKey).toBe('SECRET');
    // Works with nothing saved too, and saves nothing.
    const empty = openDb(':memory:');
    expect((await testInstance(empty, KEY, 'sonarr', { baseUrl: 'http://s:8989', apiKey: 'K' }, { fetchImpl: f })).ok).toBe(true);
    expect(listInstances(empty)).toEqual([]);
  });

  it('refuses an invalid typed url or an empty typed key', async () => {
    const db = openDb(':memory:');
    await expect(testInstance(db, KEY, 'radarr', { baseUrl: 'ftp://x', apiKey: 'K' }, { fetchImpl: okFetch })).rejects.toMatchObject({ code: 'INVALID_URL' });
    await expect(testInstance(db, KEY, 'radarr', { baseUrl: 'http://x', apiKey: '' }, { fetchImpl: okFetch })).rejects.toMatchObject({ code: 'API_KEY_REQUIRED' });
  });

  it('saves the result and version of a test on the saved instance', async () => {
    const db = openDb(':memory:');
    radarr(db);
    expect(await testInstance(db, KEY, 'radarr', undefined, { fetchImpl: okFetch, now: T0 })).toEqual({ ok: true, version: '5.3.6.9', error: null });
    expect(rawRow(db)).toMatchObject({ last_tested_at: T0.toISOString(), last_test_ok: 1, last_test_error: null, version: '5.3.6.9' });
    const denied = impl(() => json({}, 401));
    expect(await testInstance(db, KEY, 'radarr', undefined, { fetchImpl: denied, now: T0 })).toEqual({ ok: false, version: null, error: 'API key rejected' });
    expect(rawRow(db)).toMatchObject({ last_test_ok: 0, last_test_error: 'API key rejected' });
  });

  it('never puts the key in a test error', async () => {
    const db = openDb(':memory:');
    radarr(db);
    const boom = impl(() => {
      throw new TypeError('connect ECONNREFUSED radarr SECRET');
    });
    const res = await testInstance(db, KEY, 'radarr', undefined, { fetchImpl: boom });
    expect(res.error).toBe('Unreachable');
    expect(JSON.stringify([res, rawRow(db)])).not.toContain('SECRET');
  });

  it('throws NOT_CONFIGURED with no saved instance and no override', async () => {
    const db = openDb(':memory:');
    await expect(testInstance(db, KEY, 'radarr', undefined, { fetchImpl: okFetch })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
  });

  it('refuses keys that are not header-safe, without echoing them', async () => {
    const db = openDb(':memory:');
    expect(codeOf(() => radarr(db, { apiKey: 'SECRET\nKEY' }))).toBe('INVALID_API_KEY');
    expect(codeOf(() => radarr(db, { apiKey: 'sécret' }))).toBe('INVALID_API_KEY');
    expect(listInstances(db)).toEqual([]);
    const err = await testInstance(db, KEY, 'radarr', { baseUrl: 'http://x', apiKey: 'SECRET KEY' }, { fetchImpl: okFetch }).catch((e) => e);
    expect(err).toMatchObject({ code: 'INVALID_API_KEY' });
    expect(err.message).not.toContain('SECRET');
  });

  it('does not stamp a slow result on a url it never tested', async () => {
    const db = openDb(':memory:');
    radarr(db);
    let release!: (r: Response) => void;
    const slow = impl(() => new Promise<Response>((r) => (release = r)));
    const pending = testInstance(db, KEY, 'radarr', undefined, { fetchImpl: slow, now: T0 });
    radarr(db, { baseUrl: 'http://radarr2:7878' });
    release(json({ version: '1.0' }));
    await pending;
    expect(rawRow(db)).toMatchObject({ base_url: 'http://radarr2:7878', last_tested_at: null, last_test_ok: null, version: null });
  });

  it('tests a typed url with the saved key only when it is the saved url', async () => {
    const db = openDb(':memory:');
    radarr(db);
    const seen: (string | null)[] = [];
    const f = (async (_u: string, init: RequestInit) => (seen.push(new Headers(init.headers).get('x-api-key')), json({ version: '2' }))) as unknown as typeof fetch;
    const res = await testInstance(db, KEY, 'radarr', { baseUrl: 'http://radarr:7878/' }, { fetchImpl: f });
    expect(res.ok).toBe(true);
    expect(seen).toEqual(['SECRET']);
    expect(rawRow(db)).toMatchObject({ last_tested_at: null, version: null });
    await expect(testInstance(db, KEY, 'radarr', { baseUrl: 'http://other:7878' }, { fetchImpl: f })).rejects.toMatchObject({ code: 'API_KEY_REQUIRED' });
    expect(seen).toHaveLength(1);
  });
});

describe('activeConnectors', () => {
  const seed = (db: Db) => {
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' }, { now: T0 });
    upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', apiKey: 'SONARR-KEY' }, { now: T0 });
  };
  const recorder = () => {
    const seen: { url: string; key: string | null }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({ url, key: new Headers(init.headers).get('x-api-key') });
      return json({ version: '1' });
    }) as unknown as typeof fetch;
    return { seen, fetchImpl };
  };

  it('builds a real connector for each enabled instance only', async () => {
    const db = openDb(':memory:');
    seed(db);
    upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', enabled: false }, { now: T0 });
    const { seen, fetchImpl } = recorder();
    const connectors = activeConnectors(db, KEY, { fetchImpl })();
    expect(connectors.map((c) => c.service)).toEqual(['radarr']);
    await connectors[0]!.getSystemStatus();
    expect(seen).toEqual([{ url: 'http://radarr:7878/api/v3/system/status', key: 'RADARR-KEY' }]);
  });

  it('returns nothing when nothing is configured', () => {
    expect(activeConnectors(openDb(':memory:'), KEY)()).toEqual([]);
  });

  it('reads the credentials on each call, so changes apply without a restart', async () => {
    const db = openDb(':memory:');
    seed(db);
    const { seen, fetchImpl } = recorder();
    const provider = activeConnectors(db, KEY, { fetchImpl });
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr2:7878', apiKey: 'NEW-KEY' }, { now: T0 });
    await provider().find((c) => c.service === 'radarr')!.getSystemStatus();
    expect(seen).toEqual([{ url: 'http://radarr2:7878/api/v3/system/status', key: 'NEW-KEY' }]);
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr2:7878', enabled: false }, { now: T0 });
    expect(provider().map((c) => c.service)).toEqual(['sonarr']);
  });

  it('skips an instance whose key cannot be decrypted, logs it once by class name, and keeps the other', () => {
    const db = openDb(':memory:');
    seed(db);
    db.prepare("UPDATE arr_instances SET encrypted_api_key = 'garbage-SECRET' WHERE service = 'radarr'").run();
    const lines: string[] = [];
    const provider = activeConnectors(db, KEY, { log: (l) => lines.push(l) });
    expect(provider().map((c) => c.service)).toEqual(['sonarr']);
    expect(provider().map((c) => c.service)).toEqual(['sonarr']);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('InstanceError');
    expect(lines[0]).not.toContain('SECRET');
  });
});
