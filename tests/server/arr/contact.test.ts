import { describe, expect, it } from 'vitest';
import { openDb, type Db } from '../../../src/server/db/index.js';
import { connectionHealth } from '../../../src/server/arr/health.js';
import { activeConnectors, testInstance, upsertInstance } from '../../../src/server/arr/instances.js';
import { KEY, T0 } from '../auth/helpers.js';

// Allegarr notes when each service last answered, or failed to, from the calls it makes anyway. It never calls just to know.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const answering = (status: number) => (async () => json({ version: '5.3.6.9' }, status)) as unknown as typeof fetch;
const refusing = (async () => {
  throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
}) as unknown as typeof fetch;
const contacts = (db: Db, service = 'radarr') => db.prepare('SELECT last_contact_ok_at AS ok, last_contact_failed_at AS failed FROM arr_instances WHERE service = ?').get(service);

const NOW = new Date('2026-11-07T10:00:00.000Z');
const seeded = () => {
  const db = openDb(':memory:');
  upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' }, { now: T0 });
  upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', apiKey: 'SONARR-KEY' }, { now: T0 });
  return db;
};
const radarrOf = (db: Db, fetchImpl: typeof fetch) => activeConnectors(db, KEY, { fetchImpl, now: () => NOW })().find((c) => c.service === 'radarr')!;

describe('last contact', () => {
  it('notes an answer of the service on any call a connector makes', async () => {
    const db = seeded();
    await radarrOf(db, answering(200)).getSystemStatus();
    expect(contacts(db)).toEqual({ ok: NOW.toISOString(), failed: null });
    expect(contacts(db, 'sonarr')).toEqual({ ok: null, failed: null });
  });

  it('counts a refusal of a request, such as a 400 or a 409, as an answer: the service is there', async () => {
    const db = seeded();
    await radarrOf(db, answering(400)).getSystemStatus().catch(() => undefined);
    expect(contacts(db)).toEqual({ ok: NOW.toISOString(), failed: null });
  });

  it.each([401, 403, 502, 503, 504])('counts a %i as unreachable', async (status) => {
    const db = seeded();
    await radarrOf(db, answering(status)).getSystemStatus().catch(() => undefined);
    expect(contacts(db)).toEqual({ ok: null, failed: NOW.toISOString() });
  });

  it.each([404, 500, 501, 302])('leaves the state as it is on a %i: it says nothing about the service', async (status) => {
    const db = seeded();
    await radarrOf(db, answering(status)).getSystemStatus().catch(() => undefined);
    expect(contacts(db)).toEqual({ ok: null, failed: null });
  });

  it('never turns a good response into a failure when the database cannot be written', async () => {
    const db = seeded();
    db.exec("CREATE TRIGGER no_contact BEFORE UPDATE ON arr_instances BEGIN SELECT RAISE(ABORT, 'locked'); END");
    await expect(radarrOf(db, answering(200)).getSystemStatus()).resolves.toMatchObject({ version: '5.3.6.9' });
    const failing = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    // The network error is still the one thrown, not the database's.
    await expect(radarrOf(db, failing).getSystemStatus()).rejects.toMatchObject({ kind: 'unreachable' });
  });

  it('ignores a call started with an old key once the key changed, even at the same address', async () => {
    const db = seeded();
    const connector = radarrOf(db, (async () => {
      upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'NEW-KEY' }, { now: T0 });
      return json({}, 401);
    }) as unknown as typeof fetch);
    await connector.getSystemStatus().catch(() => undefined);
    expect(contacts(db)).toEqual({ ok: null, failed: null });
  });

  it.each(['TimeoutError', 'AbortError'])('leaves the contact dates alone on a %s: a slow search is not an unreachable service', async (name) => {
    const db = seeded();
    await radarrOf(db, answering(200)).getSystemStatus();
    const slow = (async () => {
      throw new DOMException('The operation was aborted due to timeout', name);
    }) as unknown as typeof fetch;
    await expect(radarrOf(db, slow).getSystemStatus()).rejects.toMatchObject({ kind: 'timeout' });
    expect(contacts(db)).toEqual({ ok: NOW.toISOString(), failed: null });
    expect(connectionHealth(db)[0]).toMatchObject({ status: 'reachable' });
  });

  it('notes a refused connection, then a later answer, each on its own date', async () => {
    const db = seeded();
    await radarrOf(db, refusing).getSystemStatus().catch(() => undefined);
    const later = new Date('2026-11-07T11:00:00.000Z');
    await activeConnectors(db, KEY, { fetchImpl: answering(200), now: () => later })()[0]!.getSystemStatus();
    expect(contacts(db)).toEqual({ ok: later.toISOString(), failed: NOW.toISOString() });
  });

  it('notes the saved connection when it is tested, and not values that were only typed', async () => {
    const db = seeded();
    await testInstance(db, KEY, 'radarr', undefined, { now: NOW, fetchImpl: refusing });
    expect(contacts(db)).toEqual({ ok: null, failed: NOW.toISOString() });
    await testInstance(db, KEY, 'radarr', { baseUrl: 'http://other:7878', apiKey: 'TYPED' }, { now: NOW, fetchImpl: answering(200) });
    expect(contacts(db)).toEqual({ ok: null, failed: NOW.toISOString() });
    await testInstance(db, KEY, 'radarr', undefined, { now: NOW, fetchImpl: answering(200) });
    expect(contacts(db)).toEqual({ ok: NOW.toISOString(), failed: NOW.toISOString() });
  });

  it('forgets the dates when the address or the key changes: they were for another service', async () => {
    const db = seeded();
    await radarrOf(db, answering(200)).getSystemStatus();
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', enabled: false }, { now: T0 });
    expect(contacts(db)).toEqual({ ok: NOW.toISOString(), failed: null });
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr2:7878', apiKey: 'NEW' }, { now: T0 });
    expect(contacts(db)).toEqual({ ok: null, failed: null });
  });

  it('ignores an answer for an address the instance no longer has', async () => {
    const db = seeded();
    const connector = radarrOf(db, (async () => {
      upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr2:7878', apiKey: 'NEW' }, { now: T0 });
      return json({ version: '1' });
    }) as unknown as typeof fetch);
    await connector.getSystemStatus();
    expect(contacts(db)).toEqual({ ok: null, failed: null });
  });
});

describe('connectionHealth', () => {
  it('says what each service is, with its version and last exchange, and nothing secret', async () => {
    const db = openDb(':memory:');
    expect(connectionHealth(db)).toEqual([
      { service: 'radarr', status: 'unconfigured', version: null, lastOkAt: null },
      { service: 'sonarr', status: 'unconfigured', version: null, lastOkAt: null },
    ]);
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' }, { now: T0 });
    upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', apiKey: 'SONARR-KEY' }, { now: T0 });
    expect(connectionHealth(db).map((h) => h.status)).toEqual(['unknown', 'unknown']);
    await testInstance(db, KEY, 'radarr', undefined, { now: NOW, fetchImpl: answering(200) });
    expect(connectionHealth(db)[0]).toEqual({ service: 'radarr', status: 'reachable', version: '5.3.6.9', lastOkAt: NOW.toISOString() });
    expect(JSON.stringify(connectionHealth(db))).not.toMatch(/KEY|radarr:7878|http/);
  });

  it('is unreachable when the last failure is more recent than the last answer, and reachable again after one', async () => {
    const db = seeded();
    await testInstance(db, KEY, 'radarr', undefined, { now: NOW, fetchImpl: answering(200) });
    await testInstance(db, KEY, 'radarr', undefined, { now: new Date(NOW.getTime() + 60_000), fetchImpl: refusing });
    expect(connectionHealth(db)[0]).toMatchObject({ status: 'unreachable', lastOkAt: NOW.toISOString(), version: '5.3.6.9' });
    await testInstance(db, KEY, 'radarr', undefined, { now: new Date(NOW.getTime() + 120_000), fetchImpl: answering(200) });
    expect(connectionHealth(db)[0]!.status).toBe('reachable');
  });

  it('is unreachable on a failure alone, and disabled for a switched-off instance', async () => {
    const db = seeded();
    await testInstance(db, KEY, 'radarr', undefined, { now: NOW, fetchImpl: refusing });
    upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', enabled: false }, { now: T0 });
    expect(connectionHealth(db).map((h) => h.status)).toEqual(['unreachable', 'disabled']);
  });
});
