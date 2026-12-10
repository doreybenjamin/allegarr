import { describe, expect, it } from 'vitest';
import type { Db } from '../../../src/server/db/index.js';
import { call, loginCookie, makeApp } from './helpers.js';

const GB = 1024 ** 3;

const prowlarrFetch = (async (input: string) => {
  const url = String(input);
  if (url.endsWith('/api/v1/indexer'))
    return new Response(
      JSON.stringify([
        { id: 1, name: 'NORD', enable: true, protocol: 'torrent', privacy: 'private', fields: [{ name: 'apikey', value: 'PASSKEY' }] },
        { id: 2, name: 'Place publique', enable: true, protocol: 'torrent', privacy: 'public' },
        { id: 3, name: 'News', enable: true, protocol: 'usenet', privacy: 'private' },
      ]),
    );
  return new Response('', { status: 404 });
}) as unknown as typeof fetch;

async function signedIn() {
  const { app, db } = await makeApp({ fetchImpl: prowlarrFetch });
  return { app, db, cookie: await loginCookie(app) };
}

function seedChoices(db: Db) {
  db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes, score_min, score_max) VALUES ('radarr:movie:1', 'radarr', '{}', 'Film', ?, 100, 100)").run(60 * GB);
  const add = db.prepare(
    `INSERT INTO candidates (title_key, guid, indexer_id, indexer, title, size_bytes, score, protocol, seeders, freeleech, scanned_at)
     VALUES ('radarr:movie:1', ?, 1, ?, ?, ?, ?, 'torrent', 5, ?, 'x')`,
  );
  add.run('g1', 'NORD (Prowlarr)', 'counted', 20 * GB, 300, 0);
  add.run('g2', 'NORD (Prowlarr)', 'free', 30 * GB, 200, 1);
  add.run('g3', 'Inconnu', 'unknown', 40 * GB, 100, 0);
}

const choicesOf = async (app: Awaited<ReturnType<typeof signedIn>>['app'], cookie: string, query = '') => {
  const body = await (await call(app, 'GET', `/api/candidates${query}`, { cookie })).json();
  return (body.titles[0]?.choices ?? []).map((c: { releaseTitle: string; freeleech: boolean; downloadCostBytes: number | null }) => [c.releaseTitle, c.freeleech, c.downloadCostBytes]);
};

describe('trackers routes', () => {
  it('adds, lists and edits one tracker at a time', async () => {
    const { app, cookie } = await signedIn();
    const added = await (await call(app, 'POST', '/api/trackers', { cookie, body: { name: 'NORD', privacy: 'private' } })).json();
    expect(added).toMatchObject({ name: 'NORD', privacy: 'private', enabled: true, fullFreeleech: false });
    const patched = await call(app, 'PATCH', `/api/trackers/${added.id}`, { cookie, body: { fullFreeleech: true, enabled: false } });
    expect(await patched.json()).toMatchObject({ id: added.id, enabled: false, fullFreeleech: true });
    expect(await (await call(app, 'GET', '/api/trackers', { cookie })).json()).toHaveLength(1);
  });

  it('refuses a taken name, an unknown tracker, an unknown field and a list of trackers', async () => {
    const { app, cookie } = await signedIn();
    const { id } = await (await call(app, 'POST', '/api/trackers', { cookie, body: { name: 'NORD', privacy: 'private' } })).json();
    expect((await call(app, 'POST', '/api/trackers', { cookie, body: { name: 'nord', privacy: 'public' } })).status).toBe(409);
    expect((await call(app, 'PATCH', '/api/trackers/999', { cookie, body: { enabled: false } })).status).toBe(404);
    expect((await call(app, 'PATCH', `/api/trackers/${id},2`, { cookie, body: { enabled: false } })).status).toBe(404);
    expect((await call(app, 'PATCH', `/api/trackers/${id}`, { cookie, body: { ids: [1, 2], enabled: false } })).status).toBe(400);
    expect((await call(app, 'POST', '/api/trackers', { cookie, body: { name: 'X', privacy: 'secret' } })).status).toBe(400);
  });

  it('refuses a change from another origin', async () => {
    const { app, cookie } = await signedIn();
    const res = await call(app, 'POST', '/api/trackers', { cookie, body: { name: 'NORD', privacy: 'private' }, headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
  });

  it('reads the trackers from Prowlarr on demand, torrents only, without their settings', async () => {
    const { app, cookie } = await signedIn();
    const off = await call(app, 'POST', '/api/trackers/sync', { cookie, body: {} });
    expect(off.status).toBe(409);
    expect((await off.json()).error.code).toBe('PROWLARR_NOT_CONNECTED');
    await call(app, 'PUT', '/api/integrations/prowlarr', { cookie, body: { baseUrl: 'http://prowlarr:9696', secret: 'KEY' } });
    const res = await call(app, 'POST', '/api/trackers/sync', { cookie, body: {} });
    const body = await res.json();
    expect(body.added).toBe(2);
    expect(body.trackers.map((t: { name: string; privacy: string }) => [t.name, t.privacy])).toEqual([
      ['NORD', 'private'],
      ['Place publique', 'public'],
    ]);
    expect(JSON.stringify(body)).not.toContain('PASSKEY');
  });
});

describe('what a choice costs on its tracker', () => {
  it('says nothing of a cost until the tracker is known, except for a release flagged freeleech', async () => {
    const { app, db, cookie } = await signedIn();
    seedChoices(db);
    expect(await choicesOf(app, cookie)).toEqual([
      ['counted', false, null],
      ['free', true, 0],
      ['unknown', false, null],
    ]);
  });

  it('counts the size on a private tracker, nothing once it is in freeleech, and keeps only freeleech choices on demand', async () => {
    const { app, db, cookie } = await signedIn();
    seedChoices(db);
    const { id } = await (await call(app, 'POST', '/api/trackers', { cookie, body: { name: 'nord', privacy: 'private' } })).json();
    expect(await choicesOf(app, cookie)).toEqual([
      ['counted', false, 20 * GB],
      ['free', true, 0],
      ['unknown', false, null],
    ]);
    expect(await choicesOf(app, cookie, '?freeleech=1')).toEqual([['free', true, 0]]);
    await call(app, 'PATCH', `/api/trackers/${id}`, { cookie, body: { fullFreeleech: true } });
    expect(await choicesOf(app, cookie, '?freeleech=1')).toEqual([
      ['counted', true, 0],
      ['free', true, 0],
    ]);
  });
});

describe('freeleech dates on the cost', () => {
  it('counts the download outside the dates, and nothing within them', async () => {
    const { app, db, cookie } = await signedIn();
    seedChoices(db);
    const { id } = await (await call(app, 'POST', '/api/trackers', { cookie, body: { name: 'NORD', privacy: 'private' } })).json();
    // The test clock is T0: a window that ended before it, then one around it.
    const past = await call(app, 'PATCH', `/api/trackers/${id}`, { cookie, body: { fullFreeleech: true, freeleechFrom: '2020-01-01T00:00:00Z', freeleechUntil: '2020-01-02T00:00:00Z' } });
    expect(await past.json()).toMatchObject({ freeleechActive: false });
    expect((await choicesOf(app, cookie))[0]).toEqual(['counted', false, 20 * GB]);
    await call(app, 'PATCH', `/api/trackers/${id}`, { cookie, body: { freeleechFrom: null, freeleechUntil: '2100-01-01T00:00:00Z' } });
    expect((await choicesOf(app, cookie))[0]).toEqual(['counted', true, 0]);
    const bad = await call(app, 'PATCH', `/api/trackers/${id}`, { cookie, body: { freeleechFrom: '2100-02-01T00:00:00Z' } });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe('INVALID_DATES');
  });
});

describe('the ratio entered on a tracker', () => {
  const add = async (cookie: string, app: Awaited<ReturnType<typeof signedIn>>['app']) =>
    (await (await call(app, 'POST', '/api/trackers', { cookie, body: { name: 'NORD', privacy: 'private' } })).json()) as { id: number };

  it('keeps the ratio, the downloaded volume and the minimum with the day they were entered, and clears them together', async () => {
    const { app, cookie } = await signedIn();
    const { id } = await add(cookie, app);
    const fresh = await (await call(app, 'GET', '/api/trackers', { cookie })).json();
    expect(fresh[0]).toMatchObject({ ratio: null, downloadedGb: null, minRatio: 1, ratioEnteredAt: null });
    const set = await call(app, 'PATCH', `/api/trackers/${id}`, { cookie, body: { ratio: 1.2, downloadedGb: 300, minRatio: 1.05 } });
    expect(await set.json()).toMatchObject({ ratio: 1.2, downloadedGb: 300, minRatio: 1.05, ratioEnteredAt: '2026-11-06T12:00:00.000Z' });
    const cleared = await call(app, 'PATCH', `/api/trackers/${id}`, { cookie, body: { ratio: null, downloadedGb: null } });
    expect(await cleared.json()).toMatchObject({ ratio: null, downloadedGb: null, minRatio: 1.05, ratioEnteredAt: null });
  });

  it('refuses a ratio without a downloaded volume, and numbers that mean nothing', async () => {
    const { app, cookie } = await signedIn();
    const { id } = await add(cookie, app);
    const patch = (body: unknown) => call(app, 'PATCH', `/api/trackers/${id}`, { cookie, body });
    const alone = await patch({ ratio: 1.2 });
    expect(alone.status).toBe(400);
    expect((await alone.json()).error.code).toBe('INVALID_RATIO');
    expect((await patch({ downloadedGb: 300 })).status).toBe(400);
    expect((await patch({ ratio: 0, downloadedGb: 300 })).status).toBe(400);
    expect((await patch({ ratio: 1.2, downloadedGb: 0 })).status).toBe(400);
    expect((await patch({ ratio: 1.2, downloadedGb: 300, minRatio: 0 })).status).toBe(400);
    expect((await patch({ ratio: -1, downloadedGb: 300 })).status).toBe(400);
  });

  it('adds what a choice does to the ratio, only where a cost is counted and a ratio was entered', async () => {
    const { app, db, cookie } = await signedIn();
    seedChoices(db);
    const { id } = await add(cookie, app);
    const impacts = async () =>
      ((await (await call(app, 'GET', '/api/candidates', { cookie })).json()).titles[0].choices as { releaseTitle: string; ratioImpact: unknown }[]).map((c) => [c.releaseTitle, c.ratioImpact]);
    expect((await impacts()).every(([, impact]) => impact === null)).toBe(true);
    await call(app, 'PATCH', `/api/trackers/${id}`, { cookie, body: { ratio: 1.2, downloadedGb: 300 } });
    const [counted, free, unknown] = await impacts();
    expect(counted![1]).toMatchObject({ before: 1.2, minRatio: 1, level: 'tight', stale: false });
    expect((counted![1] as { after: number }).after).toBeCloseTo((1.2 * 300) / 320, 5);
    expect(free![1]).toBeNull();
    expect(unknown![1]).toBeNull();
  });
});
