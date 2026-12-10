import { describe, expect, it } from 'vitest';
import { call, loginCookie, makeApp } from './helpers.js';

const TPB = 'The Pirate Bay (Prowlarr)';

async function authed() {
  const made = await makeApp();
  return { ...made, cookie: await loginCookie(made.app) };
}

function seed(db: Awaited<ReturnType<typeof makeApp>>['db']) {
  const title = db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes, scan_status, last_scanned_at) VALUES (?, 'sonarr', '{}', ?, 10, 'ok', '2026-11-09T10:00:00.000Z')");
  title.run('sonarr:season:1:1', 'Series A');
  title.run('sonarr:season:2:1', 'Series B');
  title.run('sonarr:season:3:1', 'Series C');
  const cand = db.prepare("INSERT INTO candidates (title_key, guid, indexer_id, indexer, title, size_bytes, scanned_at) VALUES (?, ?, 1, ?, 'rel', 5, 'x')");
  cand.run('sonarr:season:1:1', 'a1', TPB);
  cand.run('sonarr:season:1:1', 'a2', 'Autre (Prowlarr)');
  cand.run('sonarr:season:2:1', 'b1', 'Autre (Prowlarr)');
  // Series C had no other choice than the excluded indexer.
  cand.run('sonarr:season:3:1', 'c1', TPB);
}

describe('excluding an indexer in the settings', () => {
  it('removes its stored choices at once, and sends only the titles left with none to be searched again', async () => {
    const { app, db, cookie } = await authed();
    seed(db);
    const res = await call(app, 'PATCH', '/api/settings', { cookie, body: { excludedIndexers: [TPB] } });
    expect(res.status).toBe(200);
    expect((await res.json()).excludedIndexers).toEqual([TPB]);

    expect((db.prepare('SELECT guid FROM candidates ORDER BY guid').all() as { guid: string }[]).map((c) => c.guid)).toEqual(['a2', 'b1']);
    // Series C was alone with it: it goes back to the queue of the scan, ahead of the titles already done.
    expect(db.prepare("SELECT scan_status, last_scanned_at FROM titles WHERE key = 'sonarr:season:3:1'").get()).toEqual({ scan_status: 'pending', last_scanned_at: null });
    // Series A keeps its other choice, Series B was not concerned.
    expect(db.prepare("SELECT scan_status FROM titles WHERE key IN ('sonarr:season:1:1', 'sonarr:season:2:1')").all()).toEqual([{ scan_status: 'ok' }, { scan_status: 'ok' }]);
  });

  it('does not touch the choices when the list did not change', async () => {
    const { app, db, cookie } = await authed();
    seed(db);
    await call(app, 'PATCH', '/api/settings', { cookie, body: { batchSize: 80 } });
    expect(db.prepare('SELECT COUNT(*) n FROM candidates').get()).toEqual({ n: 4 });
  });

  it('refuses a list that is not names', async () => {
    const { app, cookie } = await authed();
    const res = await call(app, 'PATCH', '/api/settings', { cookie, body: { excludedIndexers: [''] } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatchObject({ code: 'VALIDATION', field: 'excludedIndexers' });
  });
});

describe('excluding a term in the settings', () => {
  it('removes the stored choices whose name holds it, and sends the titles left with none to be searched again', async () => {
    const { app, db, cookie } = await authed();
    const title = db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes, scan_status, last_scanned_at) VALUES (?, 'sonarr', '{}', ?, 10, 'ok', '2026-11-09T10:00:00.000Z')");
    title.run('sonarr:season:1:1', 'Series A');
    title.run('sonarr:season:2:1', 'Series B');
    const cand = db.prepare("INSERT INTO candidates (title_key, guid, indexer_id, indexer, title, size_bytes, scanned_at) VALUES (?, ?, 1, 'Idx', ?, 5, 'x')");
    cand.run('sonarr:season:1:1', 'a1', 'Serie.A.S01.AD.MULTI');
    cand.run('sonarr:season:1:1', 'a2', 'Serie.A.S01.MULTI');
    cand.run('sonarr:season:2:1', 'b1', 'Serie.B.S01.AD.MULTI');

    expect((await call(app, 'PATCH', '/api/settings', { cookie, body: { excludedTerms: ['AD'] } })).status).toBe(200);

    expect((db.prepare('SELECT guid FROM candidates ORDER BY guid').all() as { guid: string }[]).map((c) => c.guid)).toEqual(['a2']);
    expect(db.prepare("SELECT scan_status, last_scanned_at FROM titles WHERE key = 'sonarr:season:2:1'").get()).toEqual({ scan_status: 'pending', last_scanned_at: null });
    expect(db.prepare("SELECT scan_status FROM titles WHERE key = 'sonarr:season:1:1'").get()).toEqual({ scan_status: 'ok' });
  });
});
