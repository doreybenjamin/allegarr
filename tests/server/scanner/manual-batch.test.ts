import { describe, expect, it } from 'vitest';
import { ArrError } from '../../../src/server/arr/http.js';
import { fakeConnector, release, seasonUnit } from './helpers.js';
import { harness, movies, NIGHT } from './harness.js';

// "Scan movies" or "Scan series": one batch now on one service, outside the window, with the same rules as the night, and its own quota.
const NOON = '2026-06-10T10:00:00Z'; // 12:00 in Paris, outside the 2-6 window
const NEXT_NIGHT = '2026-06-11T00:30:00Z';

const audits = (h: ReturnType<typeof harness>) => (h.db.prepare('SELECT event, details FROM audit_log ORDER BY id').all() as { event: string; details: string }[]).map((a) => a.event);
const batches = (h: ReturnType<typeof harness>) => h.db.prepare('SELECT * FROM scan_batches ORDER BY id').all() as Record<string, any>[];

describe('manual batch', () => {
  it('starts now outside the window, lists the library, searches up to the batch size, and is journaled', async () => {
    const radarr = fakeConnector('radarr', movies(30, 20, 10));
    const h = harness([radarr], NOON, { batchSize: 2 });
    h.scanner.startManual('radarr');
    expect(batches(h)).toEqual([expect.objectContaining({ key: expect.stringMatching(/^manual:2026-06-10T10:00:00/), planned: 2, processed: 0, finished_at: null })]);
    expect(audits(h)).toEqual(['scan_manual_started']);
    await h.ticks(6);
    expect(radarr.searches()).toEqual(['radarr:movie:1', 'radarr:movie:2']);
    expect(batches(h)[0]).toMatchObject({ processed: 2, finished_at: expect.any(String) });
  });

  it('scans films and series together in one batch when no service is named', async () => {
    const radarr = fakeConnector('radarr', movies(30));
    const sonarr = fakeConnector('sonarr', [seasonUnit(1, 1)]);
    const h = harness([radarr, sonarr], NOON, { batchSize: 2 });
    h.scanner.startManual();
    expect(batches(h)).toEqual([expect.objectContaining({ key: expect.stringMatching(/^manual:/), planned: 2, service: null })]);
    expect(h.db.prepare("SELECT details FROM audit_log WHERE event = 'scan_manual_started'").get()).toEqual({ details: JSON.stringify({ planned: 2, service: 'all' }) });
    await h.ticks(1);
    expect(h.progress().state).toMatchObject({ kind: 'scanning', manual: true, service: null });
    await h.ticks(6);
    expect(radarr.searches()).toEqual(['radarr:movie:1']);
    expect(sonarr.searches()).toEqual(['sonarr:season:1:1']);
    expect(batches(h)[0]).toMatchObject({ processed: 2, finished_at: expect.any(String) });
  });

  it('refuses to scan everything without any connector, and still refuses a second batch', () => {
    const none = harness([], NOON);
    expect(() => none.scanner.startManual()).toThrow(expect.objectContaining({ code: 'NO_CONNECTOR' }));
    const h = harness([fakeConnector('radarr', movies(30))], NOON);
    h.scanner.startManual();
    expect(() => h.scanner.startManual()).toThrow(expect.objectContaining({ code: 'MANUAL_RUNNING' }));
  });

  it('keeps the search pause between its searches', async () => {
    const radarr = fakeConnector('radarr', movies(30, 20, 10));
    const h = harness([radarr], NOON, { searchPauseSeconds: 30 });
    h.scanner.startManual('radarr');
    await h.ticks(4, 5);
    expect(radarr.searches()).toHaveLength(1);
  });

  it('never takes from the quota of the night batch', async () => {
    const radarr = fakeConnector('radarr', movies(50, 40, 30, 20, 10));
    const h = harness([radarr], NOON, { batchSize: 2 });
    h.scanner.startManual('radarr');
    await h.ticks(4);
    h.clock.set(NEXT_NIGHT);
    await h.ticks(6);
    const night = batches(h).find((b) => !b.key.startsWith('manual:'))!;
    expect(night).toMatchObject({ planned: 2, processed: 2 });
    expect(radarr.searches()).toEqual(['radarr:movie:1', 'radarr:movie:2', 'radarr:movie:3', 'radarr:movie:4']);
  });

  it('shows in the banner as a manual scan', async () => {
    const radarr = fakeConnector('radarr', movies(30, 20));
    const h = harness([radarr], NOON);
    h.scanner.startManual('radarr');
    await h.ticks(1);
    expect(h.progress().state).toMatchObject({ kind: 'scanning', manual: true, service: 'radarr', processed: 1 });
  });

  it('refuses a second one while one runs', async () => {
    const h = harness([fakeConnector('radarr', movies(30, 20))], NOON);
    h.scanner.startManual('radarr');
    expect(() => h.scanner.startManual('radarr')).toThrow(expect.objectContaining({ code: 'MANUAL_RUNNING' }));
  });

  it.each(['manual', 'errors'])('refuses to start while the scan is paused (%s)', (reason) => {
    const h = harness([fakeConnector('radarr', movies(30))], NOON);
    h.db.prepare('UPDATE scan_state SET paused_reason = ? WHERE id = 1').run(reason);
    expect(() => h.scanner.startManual('radarr')).toThrow(expect.objectContaining({ code: 'PAUSED' }));
    expect(batches(h)).toEqual([]);
  });

  it('refuses to start while the night batch runs, and is possible once it is over', async () => {
    const radarr = fakeConnector('radarr', movies(30));
    const h = harness([radarr], NIGHT, { batchSize: 1 });
    expect(() => h.scanner.startManual('radarr')).toThrow(expect.objectContaining({ code: 'NIGHT_RUNNING' }));
    await h.ticks(3);
    expect(batches(h)[0]).toMatchObject({ finished_at: expect.any(String) });
    h.scanner.startManual('radarr');
    expect(batches(h)).toHaveLength(2);
  });

  it('refuses to start without a connection', () => {
    const h = harness([], NOON);
    expect(() => h.scanner.startManual('radarr')).toThrow(expect.objectContaining({ code: 'NO_CONNECTOR' }));
  });

  it('searches only the films, or only the series, it was started for', async () => {
    const radarr = fakeConnector('radarr', movies(30, 20));
    const sonarr = fakeConnector('sonarr', [seasonUnit(1, 1), seasonUnit(2, 1)]);
    const h = harness([radarr, sonarr], NOON, { batchSize: 2 });
    h.scanner.startManual('sonarr');
    expect(batches(h)[0]).toMatchObject({ service: 'sonarr' });
    await h.ticks(6);
    expect(radarr.searches()).toEqual([]);
    expect(sonarr.searches()).toEqual(['sonarr:season:1:1', 'sonarr:season:2:1']);
    expect(h.progress().state).toMatchObject({ kind: 'waiting' });

    h.scanner.startManual('radarr');
    await h.ticks(6);
    expect(radarr.searches()).toEqual(['radarr:movie:1', 'radarr:movie:2']);
    expect(sonarr.searches()).toHaveLength(2);
  });

  it('refuses a service that is not connected, and journals the one it scans', () => {
    const h = harness([fakeConnector('radarr', movies(30))], NOON);
    expect(() => h.scanner.startManual('sonarr')).toThrow(expect.objectContaining({ code: 'NO_CONNECTOR', message: "Sonarr is not configured." }));
    h.scanner.startManual('radarr');
    expect(JSON.parse((h.db.prepare('SELECT details FROM audit_log').get() as { details: string }).details)).toMatchObject({ service: 'radarr' });
  });

  it('pauses after the consecutive errors, like the night', async () => {
    const radarr = fakeConnector('radarr', movies(30, 20, 10, 5));
    for (let i = 1; i <= 4; i++) radarr.releases.set(`radarr:movie:${i}`, new ArrError('timeout', 'Request timed out'));
    const h = harness([radarr], NOON, { maxConsecutiveErrors: 2 });
    h.scanner.startManual('radarr');
    await h.ticks(6);
    expect(radarr.searches()).toHaveLength(2);
    expect(h.progress().state).toMatchObject({ kind: 'paused', reason: 'errors' });
  });

  it('stores what it finds like the night', async () => {
    const radarr = fakeConnector('radarr', movies(10));
    radarr.releases.set('radarr:movie:1', [release('light')]);
    const h = harness([radarr], NOON);
    h.scanner.startManual('radarr');
    await h.ticks(2);
    expect(h.candidates('radarr:movie:1')).toEqual(['light']);
    expect(batches(h)[0]).toMatchObject({ found: 1 });
  });
});
