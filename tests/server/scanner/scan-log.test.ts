import { describe, expect, it } from 'vitest';
import { ArrError } from '../../../src/server/arr/http.js';
import { fakeConnector, GB, release, seasonUnit } from './helpers.js';
import { harness, movies, NEXT_NIGHT, NIGHT } from './harness.js';

// The scan keeps what it did with each title, batch by batch, so that the overview and the Activity page can tell it.
const log = (h: ReturnType<typeof harness>) => h.db.prepare('SELECT batch_key, title_key, title, service, kind, candidates, message FROM scan_log ORDER BY id').all() as Record<string, any>[];

describe('scan log', () => {
  it('records a title with proposals, a title without, a failed one and a removed one, each in its batch', async () => {
    const radarr = fakeConnector('radarr', movies(40, 30, 20, 10));
    radarr.releases.set('radarr:movie:1', [release('a', { sizeBytes: 4 * GB }), release('b', { sizeBytes: 3 * GB, score: 90 })]);
    radarr.releases.set('radarr:movie:3', new ArrError('timeout', 'Request timed out'));
    radarr.fresh.set('radarr:movie:4', null);
    const h = harness([radarr]);
    await h.ticks(6);
    expect(log(h)).toEqual([
      { batch_key: '2026-06-10', title_key: 'radarr:movie:1', title: 'Movie 1', service: 'radarr', kind: 'found', candidates: 2, message: null },
      { batch_key: '2026-06-10', title_key: 'radarr:movie:2', title: 'Movie 2', service: 'radarr', kind: 'none', candidates: 0, message: null },
      { batch_key: '2026-06-10', title_key: 'radarr:movie:3', title: 'Movie 3', service: 'radarr', kind: 'error', candidates: 0, message: 'Request timed out' },
      { batch_key: '2026-06-10', title_key: 'radarr:movie:4', title: 'Movie 4', service: 'radarr', kind: 'gone', candidates: 0, message: null },
    ]);
  });

  it('keeps the message the scanner already sanitized, and never the key or the address of the service', async () => {
    const radarr = fakeConnector('radarr', movies(10));
    radarr.releases.set('radarr:movie:1', new Error('boom http://radarr.private:7878/?apikey=SECRET'));
    const h = harness([radarr]);
    await h.ticks(2);
    expect(log(h)).toEqual([expect.objectContaining({ kind: 'error', message: 'Unexpected error during scan' })]);
    expect(JSON.stringify(log(h))).not.toMatch(/SECRET|radarr\.private/);
  });

  it('logs a season whose episode list could not be read as an error, so the batch count matches its detail', async () => {
    const sonarr = fakeConnector('sonarr', [seasonUnit(1, 1)]);
    sonarr.releases.set('sonarr:season:1:1', []);
    sonarr.episodes.set('sonarr:season:1:1', new ArrError('timeout', 'Request timed out'));
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
    await h.ticks(2);
    expect(log(h)).toEqual([expect.objectContaining({ kind: 'error', message: "The episode list could not be read" })]);
    expect(h.batch().errors).toBe(1);
    expect(log(h).filter((r) => r.kind === 'error')).toHaveLength(h.batch().errors);
  });

  it('writes nothing for a rescan, which belongs to no batch', async () => {
    const radarr = fakeConnector('radarr', movies(10));
    const h = harness([radarr]);
    await h.sync();
    await h.scanner.rescan('radarr:movie:1');
    expect(log(h)).toEqual([]);
  });

  it('keeps the lines of the last 30 batches only, pruned when a batch starts', async () => {
    const radarr = fakeConnector('radarr', movies(10));
    const h = harness([radarr]);
    const insert = h.db.prepare("INSERT INTO scan_batches (key, planned, started_at, finished_at) VALUES (?, 50, 'x', 'x')");
    const line = h.db.prepare("INSERT INTO scan_log (batch_key, title_key, title, service, at, kind) VALUES (?, 'radarr:movie:1', 'Movie 1', 'radarr', 'x', 'none')");
    for (let i = 1; i <= 30; i++) {
      const key = `old-${String(i).padStart(2, '0')}`;
      insert.run(key);
      line.run(key);
    }
    await h.ticks(1);
    // The night batch is the 31st: the oldest one goes, with its lines. The others stay.
    const batches = (h.db.prepare('SELECT DISTINCT batch_key FROM scan_log ORDER BY batch_key').all() as { batch_key: string }[]).map((r) => r.batch_key);
    expect(batches).not.toContain('old-01');
    expect(batches).toContain('old-02');
    expect(batches).toContain('2026-06-10');
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM scan_batches').get()).toEqual({ n: 31 });
  });

  it('prunes when a manual batch starts too', () => {
    const radarr = fakeConnector('radarr', movies(10));
    const h = harness([radarr], '2026-06-10T10:00:00Z');
    const insert = h.db.prepare("INSERT INTO scan_batches (key, planned, started_at, finished_at) VALUES (?, 50, 'x', 'x')");
    const line = h.db.prepare("INSERT INTO scan_log (batch_key, title_key, title, service, at, kind) VALUES (?, 'radarr:movie:1', 'Movie 1', 'radarr', 'x', 'none')");
    for (let i = 1; i <= 30; i++) {
      insert.run(`old-${i}`);
      line.run(`old-${i}`);
    }
    h.scanner.startManual('radarr');
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM scan_log WHERE batch_key = 'old-1'").get()).toEqual({ n: 0 });
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM scan_log WHERE batch_key = 'old-2'").get()).toEqual({ n: 1 });
  });

  it('keeps one set of lines per batch across nights', async () => {
    const radarr = fakeConnector('radarr', movies(10, 9));
    const h = harness([radarr], NIGHT, { batchSize: 1 });
    await h.ticks(3);
    h.clock.set(NEXT_NIGHT);
    await h.ticks(3);
    expect(log(h).map((r) => [r.batch_key, r.title_key])).toEqual([
      ['2026-06-10', 'radarr:movie:1'],
      ['2026-06-11', 'radarr:movie:2'],
    ]);
  });
});
