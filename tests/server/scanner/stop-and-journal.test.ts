import { describe, expect, it } from 'vitest';
import { fakeConnector } from './helpers.js';
import { harness, movies, NIGHT, unavailable } from './harness.js';

// "Shutdowner": the scan ends its current batch for good (a pause only suspends it). Every action of the scan leaves a line in the journal.
const NOON = '2026-06-10T10:00:00Z'; // outside the 2-6 window
const events = (h: ReturnType<typeof harness>) => (h.db.prepare('SELECT event, details FROM audit_log ORDER BY id').all() as { event: string; details: string }[]).map((a) => ({ event: a.event, details: JSON.parse(a.details) }));
const names = (h: ReturnType<typeof harness>) => events(h).map((e) => e.event);

describe('stop', () => {
  it('ends a manual batch: no further search, and it is journaled', async () => {
    const radarr = fakeConnector('radarr', movies(30, 20, 10));
    const h = harness([radarr], NOON, { batchSize: 3 });
    h.scanner.startManual('radarr');
    await h.ticks(2);
    const done = radarr.searches().length;
    h.scanner.stop();
    await h.ticks(5);
    expect(radarr.searches()).toHaveLength(done);
    expect(h.batch()).toMatchObject({ finished_at: expect.any(String) });
    expect(h.progress().state.kind).toBe('waiting');
    expect(events(h).find((e) => e.event === 'scan_stopped')).toEqual({ event: 'scan_stopped', details: { batch: 'manual', processed: done, planned: 3 } });
  });

  it('ends the night batch for the rest of the night', async () => {
    const radarr = fakeConnector('radarr', movies(30, 20, 10));
    const h = harness([radarr], NIGHT, { batchSize: 3 });
    await h.ticks(1);
    h.scanner.stop();
    const done = radarr.searches().length;
    await h.ticks(5);
    expect(radarr.searches()).toHaveLength(done);
    expect(events(h).find((e) => e.event === 'scan_stopped')?.details).toMatchObject({ batch: 'night' });
  });

  it('works before the night batch has made its first search', async () => {
    const radarr = fakeConnector('radarr', movies(30, 20));
    const h = harness([radarr], NIGHT);
    h.scanner.stop();
    await h.ticks(5);
    expect(radarr.searches()).toEqual([]);
  });

  it('refuses when nothing is running', () => {
    const h = harness([fakeConnector('radarr', movies(30))], NOON);
    expect(() => h.scanner.stop()).toThrow(expect.objectContaining({ code: 'NOT_RUNNING' }));
    expect(names(h)).toEqual([]);
  });

  it('lifts a pause caused by errors, and leaves a pause the user chose', () => {
    const h = harness([fakeConnector('radarr', movies(30))], NOON);
    h.scanner.startManual('radarr');
    h.db.prepare("UPDATE scan_state SET paused_reason = 'errors', paused_detail = 'x' WHERE id = 1").run();
    h.scanner.stop();
    expect(h.db.prepare('SELECT paused_reason FROM scan_state WHERE id = 1').get()).toEqual({ paused_reason: null });

    h.clock.advance(1);
    h.scanner.startManual('radarr');
    h.scanner.pause();
    h.scanner.stop();
    expect(h.db.prepare('SELECT paused_reason FROM scan_state WHERE id = 1').get()).toEqual({ paused_reason: 'manual' });
  });

  it('lets the next manual batch start afterwards', () => {
    const h = harness([fakeConnector('radarr', movies(30))], NOON);
    h.scanner.startManual('radarr');
    h.scanner.stop();
    h.clock.advance(1);
    expect(() => h.scanner.startManual('radarr')).not.toThrow();
  });
});

describe('stoppable', () => {
  it('is true while a batch is open, paused or not, and false otherwise', async () => {
    const h = harness([fakeConnector('radarr', movies(30, 20))], NOON, { batchSize: 2 });
    expect(h.progress().stoppable).toBe(false);
    h.scanner.startManual('radarr');
    expect(h.progress().stoppable).toBe(true);
    h.scanner.pause();
    expect(h.progress().stoppable).toBe(true);
    h.scanner.stop();
    expect(h.progress().stoppable).toBe(false);
  });

  it('is true in the window, where the night batch is due', () => {
    expect(harness([fakeConnector('radarr', movies(30))], NIGHT).progress().stoppable).toBe(true);
  });
});

describe('journal of the scan', () => {
  it('journals a pause and a resume', () => {
    const h = harness([fakeConnector('radarr', movies(30))], NOON);
    h.scanner.pause();
    h.scanner.resume();
    expect(names(h)).toEqual(['scan_paused', 'scan_resumed']);
  });

  it('journals the start and the end of the night batch, with its counts', async () => {
    const h = harness([fakeConnector('radarr', movies(30, 20))], NIGHT, { batchSize: 2 });
    await h.ticks(6);
    expect(names(h)).toEqual(['scan_night_started', 'scan_batch_finished']);
    expect(events(h)[1]!.details).toEqual({ batch: 'night', processed: 2, planned: 2, found: 0, errors: 0 });
  });

  it('journals the end of a manual batch once', async () => {
    const h = harness([fakeConnector('radarr', movies(30, 20))], NOON, { batchSize: 1 });
    h.scanner.startManual('radarr');
    await h.ticks(6);
    expect(names(h).filter((n) => n === 'scan_batch_finished')).toHaveLength(1);
  });

  it('journals the rescan of a title, by its name', async () => {
    const h = harness([fakeConnector('radarr', movies(30))], NOON);
    await h.sync();
    await h.scanner.rescan('radarr:movie:1');
    const line = events(h).find((e) => e.event === 'title_rescanned')!;
    expect(line.details).toMatchObject({ titleKey: 'radarr:movie:1', title: expect.any(String) });
  });

  it('journals the pause the scan takes after too many errors', async () => {
    const radarr = fakeConnector('radarr', movies(30, 20, 10, 5));
    for (const id of [1, 2, 3, 4]) radarr.releases.set(`radarr:movie:${id}`, unavailable());
    const h = harness([radarr], NIGHT, { batchSize: 4, maxConsecutiveErrors: 2 });
    await h.ticks(8);
    expect(names(h)).toContain('scan_paused_errors');
  });
});
