import { describe, expect, it } from 'vitest';
import { ArrError } from '../../../src/server/arr/http.js';
import type { Release } from '../../../src/server/arr/types.js';
import { SonderRunner } from '../../../src/server/sonder/runner.js';
import { SearchGate } from '../../../src/server/scanner/search-gate.js';
import { T0, dbWithAccount } from '../auth/helpers.js';

const GiB = 1024 ** 3;

const release = (over: Partial<Release>): Release => ({
  guid: 'g',
  indexerId: 3,
  indexer: 'Idx',
  title: 'Light.WEB',
  sizeBytes: 2 * GiB,
  score: 10,
  qualityName: 'WEBDL-1080p',
  resolution: 1080,
  languages: [],
  protocol: 'torrent',
  seeders: 4,
  ageHours: 1,
  rejections: [],
  fullSeason: false,
  freeleech: false,
  ...over,
});

function clock(db: Awaited<ReturnType<typeof dbWithAccount>>) {
  let now = T0.getTime();
  const at = () => new Date(now);
  return { at, gate: new SearchGate({ db, now: at, sleep: async (ms) => void (now += ms) }) };
}

async function seeded() {
  const db = await dbWithAccount();
  const at = T0.toISOString();
  db.prepare(
    `INSERT INTO sonder_items (network_id, kind, tmdb_id, title, year, service, arr_id, quality_profile_id, status, created_at, updated_at)
     VALUES ('apple-tv', 'movie', 10, 'Witness', 2024, 'radarr', 42, 4, 'added', ?, ?)`,
  ).run(at, at);
  const itemId = Number((db.prepare('SELECT id FROM sonder_items').get() as { id: number }).id);
  db.prepare(`INSERT INTO sonder_units (item_id, season_number, status) VALUES (?, NULL, 'pending')`).run(itemId);
  return db;
}

describe('SonderRunner', () => {
  it('drops the result of a search whose title was removed or changed profile meanwhile', async () => {
    for (const change of ['UPDATE sonder_items SET quality_profile_id = 5', 'DELETE FROM sonder_units; DELETE FROM sonder_items']) {
      const db = await seeded();
      const time = clock(db);
      const connectors = () => [{ service: 'radarr' as const, search: async () => (db.exec(change), [release({})]), grab: async () => undefined }];
      await new SonderRunner({ db, connectors, now: time.at, gate: time.gate }).tick();
      expect(db.prepare('SELECT COUNT(*) AS n FROM sonder_choices').get()).toEqual({ n: 0 });
      expect(db.prepare("SELECT COUNT(*) AS n FROM sonder_units WHERE status = 'estimated'").get()).toEqual({ n: 0 });
    }
  });

  it('stores the lightest release and the cost of the title', async () => {
    const db = await seeded();
    const searches: unknown[] = [];
    const connectors = () => [
      {
        service: 'radarr' as const,
        search: async (ref: unknown) => {
          searches.push(ref);
          return [release({ sizeBytes: 8 * GiB, title: 'Heavy' }), release({ sizeBytes: 2 * GiB, title: 'Light.WEB', guid: 'light' })];
        },
        grab: async () => undefined,
      },
    ];
    const time = clock(db);
    const runner = new SonderRunner({ db, connectors, now: time.at, gate: time.gate });
    await runner.tick();
    expect(searches).toEqual([{ kind: 'movie', movieId: 42 }]);
    const unit = db.prepare('SELECT status, size_bytes FROM sonder_units').get() as { status: string; size_bytes: number };
    expect(unit).toEqual({ status: 'estimated', size_bytes: 2 * GiB });
    const item = db.prepare('SELECT status FROM sonder_items').get() as { status: string };
    expect(item.status).toBe('estimated');
    const choice = JSON.parse((db.prepare('SELECT release_json FROM sonder_choices WHERE position = 0').get() as { release_json: string }).release_json) as Release;
    expect(choice.title).toBe('Light.WEB');
  });

  it('refuses a grab when the release came back heavier, and grabs once when it matches', async () => {
    const db = await seeded();
    let found = [release({ sizeBytes: 8 * GiB, title: 'Heavy' }), release({ title: 'Light.WEB', sizeBytes: 2 * GiB, guid: 'stored' })];
    const grabbed: string[] = [];
    const time = clock(db);
    const runner = new SonderRunner({
      db,
      connectors: () => [{ service: 'radarr' as const, search: async () => found, grab: async (r: { guid: string }) => void grabbed.push(r.guid) }],
      now: time.at,
      gate: time.gate,
    });
    await runner.tick();
    const id = (db.prepare('SELECT id FROM sonder_choices WHERE position = 0').get() as { id: number }).id;
    found = [release({ title: 'Light.WEB', sizeBytes: 9 * GiB, guid: 'other' })];
    await expect(runner.grab(id, { releaseTitle: 'Light.WEB', sizeBytes: 2 * GiB })).rejects.toThrow(/no longer available/);
    expect(grabbed).toEqual([]);
    found = [release({ title: 'Light.WEB', sizeBytes: 2 * GiB, guid: 'stored' })];
    await runner.grab(id, { releaseTitle: 'Light.WEB', sizeBytes: 2 * GiB });
    expect(grabbed).toEqual(['stored']);
    await expect(runner.grab(id, { releaseTitle: 'Light.WEB', sizeBytes: 2 * GiB })).rejects.toThrow(/already started/);
  });

  it('sends the release of the indexer that was chosen, not a twin with the same name and size', async () => {
    const db = await seeded();
    const twins = [release({ guid: 'on-a', indexerId: 1, indexer: 'A' }), release({ guid: 'on-b', indexerId: 2, indexer: 'B' })];
    let found = twins;
    const grabbed: string[] = [];
    const time = clock(db);
    const runner = new SonderRunner({
      db,
      connectors: () => [{ service: 'radarr' as const, search: async () => found, grab: async (r: { guid: string }) => void grabbed.push(r.guid) }],
      now: time.at,
      gate: time.gate,
    });
    await runner.tick();
    const idOfB = (db.prepare("SELECT id FROM sonder_choices WHERE json_extract(release_json, '$.indexerId') = 2").get() as { id: number }).id;
    const expected = { releaseTitle: 'Light.WEB', sizeBytes: 2 * GiB };
    found = [twins[0]!];
    await expect(runner.grab(idOfB, expected)).rejects.toThrow(/no longer available/);
    expect(grabbed).toEqual([]);
    found = twins;
    await runner.grab(idOfB, expected);
    expect(grabbed).toEqual(['on-b']);
  });

  it('puts a failed title back in the queue on request, only the units that failed', async () => {
    const db = await seeded();
    const item = (db.prepare('SELECT id FROM sonder_items').get() as { id: number }).id;
    db.prepare(`UPDATE sonder_units SET status = 'error', error = 'Request timed out' WHERE item_id = ?`).run(item);
    db.prepare(`UPDATE sonder_items SET status = 'error', error = 'Request timed out' WHERE id = ?`).run(item);
    db.prepare(`INSERT INTO sonder_units (item_id, season_number, status, size_bytes) VALUES (?, 2, 'estimated', 5)`).run(item);
    const time = clock(db);
    const runner = new SonderRunner({ db, connectors: () => [], now: time.at, gate: time.gate });
    runner.retry(item);
    expect(db.prepare('SELECT season_number, status, error FROM sonder_units ORDER BY id').all()).toEqual([
      { season_number: null, status: 'pending', error: null },
      { season_number: 2, status: 'estimated', error: null },
    ]);
    expect(db.prepare('SELECT status, error FROM sonder_items').get()).toEqual({ status: 'added', error: null });
    expect(() => runner.retry(item)).toThrow(/nothing to retry/i);
    expect(() => runner.retry(9999)).toThrow(/no longer exists/);
  });

  it('also searches again a season that found no release', async () => {
    const db = await seeded();
    const item = (db.prepare('SELECT id FROM sonder_items').get() as { id: number }).id;
    db.prepare(`UPDATE sonder_units SET status = 'none', size_bytes = 0 WHERE item_id = ?`).run(item);
    db.prepare(`UPDATE sonder_items SET status = 'estimated' WHERE id = ?`).run(item);
    const time = clock(db);
    new SonderRunner({ db, connectors: () => [], now: time.at, gate: time.gate }).retry(item);
    expect(db.prepare('SELECT status, size_bytes FROM sonder_units').get()).toEqual({ status: 'pending', size_bytes: null });
    expect(db.prepare('SELECT status FROM sonder_items').get()).toEqual({ status: 'added' });
  });
});

async function season(seasonNumber: number) {
  const db = await dbWithAccount();
  const at = T0.toISOString();
  db.prepare(
    `INSERT INTO sonder_items (id, network_id, kind, tmdb_id, tvdb_id, title, service, arr_id, quality_profile_id, status, created_at, updated_at)
     VALUES (1, 'apple-tv', 'series', 20, 88, 'Silo', 'sonarr', 7, 2, 'added', ?, ?)`,
  ).run(at, at);
  db.prepare(`INSERT INTO sonder_units (item_id, season_number, status) VALUES (1, ?, 'pending')`).run(seasonNumber);
  return db;
}

describe('SonderRunner and a series on air', () => {
  const sonarr = (over: Record<string, unknown> = {}) => {
    const calls: string[] = [];
    const connector = {
      service: 'sonarr' as const,
      search: async () => (calls.push('search'), [release({ fullSeason: true, guid: 'pack', title: 'S01.PACK' })]),
      grab: async () => void calls.push('grab'),
      airingSeasons: async () => [2],
      followSeries: async () => (calls.push('follow'), { seasons: [2], searched: 1 }),
      ...over,
    };
    return { calls, connectors: () => [connector] };
  };
  const unit = (db: Awaited<ReturnType<typeof season>>) => db.prepare('SELECT status, size_bytes AS size, airing_at IS NOT NULL AS airing FROM sonder_units').get();

  it('leaves a season on air to Sonarr without searching it, and looks again a day later', async () => {
    const db = await season(2);
    const time = clock(db);
    let later = 0;
    const { calls, connectors } = sonarr();
    const runner = new SonderRunner({ db, connectors, gate: time.gate, now: () => new Date(time.at().getTime() + later) });
    await runner.tick();
    expect(calls).toEqual([]);
    expect(unit(db)).toEqual({ status: 'none', size: 0, airing: 1 });
    await runner.tick();
    expect(unit(db)).toMatchObject({ status: 'none' });
    later = 25 * 60 * 60 * 1000;
    const nextDay = () => new Date(time.at().getTime() + later);
    const over = sonarr({ airingSeasons: async () => [] });
    await new SonderRunner({ db, connectors: over.connectors, gate: new SearchGate({ db, now: nextDay, sleep: async () => undefined }), now: nextDay }).tick();
    expect(over.calls).toEqual(['search']);
    expect(unit(db)).toMatchObject({ status: 'estimated', airing: 0 });
  });

  it('follows the series in Sonarr after the download of one of its seasons', async () => {
    const db = await season(1);
    const { calls, connectors } = sonarr();
    const time = clock(db);
    const runner = new SonderRunner({ db, connectors, gate: time.gate, now: time.at });
    await runner.tick();
    await runner.grab(1, { releaseTitle: 'S01.PACK', sizeBytes: 2 * GiB });
    expect(calls).toEqual(['search', 'search', 'grab', 'follow']);
    expect(db.prepare('SELECT followed_at IS NOT NULL AS followed FROM sonder_items').get()).toEqual({ followed: 1 });
  });

  it('keeps the download and says so when Sonarr refuses the follow', async () => {
    const db = await season(1);
    const { connectors } = sonarr({
      followSeries: async () => {
        throw new ArrError('http', 'refus');
      },
    });
    const time = clock(db);
    const runner = new SonderRunner({ db, connectors, gate: time.gate, now: time.at });
    await runner.tick();
    await expect(runner.grab(1, { releaseTitle: 'S01.PACK', sizeBytes: 2 * GiB })).rejects.toThrow(/download started.*monitoring/i);
    expect(db.prepare('SELECT grabbed_at IS NOT NULL AS grabbed FROM sonder_choices').get()).toEqual({ grabbed: 1 });
    expect(db.prepare('SELECT followed_at FROM sonder_items').get()).toEqual({ followed_at: null });
  });

  it('follows a series on air on its own click, and refuses an ended one', async () => {
    const db = await season(2);
    const time = clock(db);
    const ended = sonarr({ followSeries: async () => null });
    await expect(new SonderRunner({ db, connectors: ended.connectors, gate: time.gate, now: time.at }).follow(1)).rejects.toThrow(/has ended/i);
    const { calls, connectors } = sonarr();
    const runner = new SonderRunner({ db, connectors, gate: time.gate, now: time.at });
    await runner.follow(1);
    expect(calls).toEqual(['follow']);
    await expect(runner.follow(1)).rejects.toThrow(/already/);
  });
});
