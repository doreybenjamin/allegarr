import { describe, expect, it } from 'vitest';
import { release, GB, fakeConnector } from './helpers.js';
import { harness, movies } from './harness.js';

// "Reset scan": the scan forgets what it knows and starts again from the first title. It never touches the files,
// the replacements, the settings or the connections.
const count = (h: ReturnType<typeof harness>, table: string) => (h.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

async function scanned() {
  const radarr = fakeConnector('radarr', movies(30, 20));
  radarr.releases.set('radarr:movie:1', [release('a', { sizeBytes: 4 * GB })]);
  const h = harness([radarr], undefined, { batchSize: 5 });
  await h.ticks(4);
  return { radarr, h };
}

describe('reset', () => {
  it('forgets titles, choices, batches and the log, then scans from the first title again', async () => {
    const { radarr, h } = await scanned();
    expect(count(h, 'titles')).toBeGreaterThan(0);
    expect(count(h, 'candidates')).toBeGreaterThan(0);
    expect(count(h, 'scan_batches')).toBeGreaterThan(0);
    expect(count(h, 'scan_log')).toBeGreaterThan(0);

    await h.scanner.reset();
    for (const table of ['titles', 'candidates', 'scan_batches', 'scan_log']) expect(count(h, table)).toBe(0);
    expect(h.progress()).toMatchObject({ scanned: 0, total: 0, lastBatch: null });

    await h.ticks(4);
    expect(radarr.searches().filter((k) => k === 'radarr:movie:1')).toHaveLength(2);
    expect(h.candidates('radarr:movie:1')).toEqual(['a']);
  });

  it('keeps the replacements, the settings and the audit journal, and journals itself', async () => {
    const { h } = await scanned();
    h.db.prepare("INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES ('radarr:movie:1', 'radarr', '{}', 'replaced', 'x', 'x')").run();
    await h.scanner.reset();
    expect(count(h, 'replacements')).toBe(1);
    expect(h.db.prepare("SELECT value FROM settings WHERE key = 'batchSize'").get()).toEqual({ value: '5' });
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'scan_reset'").get()).toEqual({ n: 1 });
  });

  it('lifts a pause caused by errors, and leaves a pause the user chose', async () => {
    const { h } = await scanned();
    h.db.prepare("UPDATE scan_state SET paused_reason = 'errors', paused_detail = 'x' WHERE id = 1").run();
    await h.scanner.reset();
    expect(h.db.prepare('SELECT paused_reason, paused_detail FROM scan_state WHERE id = 1').get()).toEqual({ paused_reason: null, paused_detail: null });

    h.scanner.pause();
    await h.scanner.reset();
    expect(h.db.prepare('SELECT paused_reason FROM scan_state WHERE id = 1').get()).toEqual({ paused_reason: 'manual' });
  });

  it.each(['downloading', 'importPending'])('refuses while a replacement is %s, and changes nothing', async (state) => {
    const { h } = await scanned();
    h.db.prepare("INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES ('radarr:movie:1', 'radarr', '{}', ?, 'x', 'x')").run(state);
    await expect(h.scanner.reset()).rejects.toMatchObject({ code: 'REPLACEMENT_RUNNING' });
    expect(count(h, 'titles')).toBeGreaterThan(0);
    expect(count(h, 'candidates')).toBeGreaterThan(0);
  });
});
