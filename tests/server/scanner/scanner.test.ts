import { describe, expect, it, vi } from 'vitest';
import { ArrError } from '../../../src/server/arr/http.js';
import type { LibraryUnit } from '../../../src/server/arr/types.js';
import { openDb, type Db } from '../../../src/server/db/index.js';
import { syncLibrary } from '../../../src/server/library/sync.js';
import { getProgress } from '../../../src/server/scanner/progress.js';
import { Scanner, ScannerError } from '../../../src/server/scanner/scanner.js';
import { SearchGate } from '../../../src/server/scanner/search-gate.js';
import { updateSettings } from '../../../src/server/settings.js';
import { fakeConnector, GB, movieUnit, release, seasonUnit, type FakeConnector } from './helpers.js';
import { daysAgo, harness, movies, NEXT_NIGHT, NIGHT, PARIS, unavailable } from './harness.js';
describe('scanner', () => {
  describe('order', () => {
    it('orders never-scanned heaviest first, then stale heaviest first', async () => {
      const radarr = fakeConnector('radarr', movies(5, 20, 30, 40, 10, 1));
      const h = harness([radarr]);
      await h.sync();
      h.db.prepare("UPDATE titles SET last_scanned_at = ?, scan_status = 'ok' WHERE key = 'radarr:movie:3'").run(daysAgo(61)); // 30 GB, stale
      h.db.prepare("UPDATE titles SET last_scanned_at = ?, scan_status = 'ok' WHERE key = 'radarr:movie:4'").run(daysAgo(10)); // 40 GB, recent
      h.db.prepare("UPDATE titles SET last_scanned_at = ?, scan_status = 'ok' WHERE key = 'radarr:movie:5'").run(daysAgo(90)); // 10 GB, stale
      h.db.prepare("UPDATE titles SET last_scanned_at = ?, scan_status = 'error', last_batch_key = '2026-06-01' WHERE key = 'radarr:movie:6'").run(daysAgo(20)); // 1 GB, error
      await h.ticks(10);
      expect(radarr.searches()).toEqual(['radarr:movie:2', 'radarr:movie:1', 'radarr:movie:6', 'radarr:movie:3', 'radarr:movie:5']);
    });

    it('scans a lighter title never tried before a heavier one already in error', async () => {
      const radarr = fakeConnector('radarr', movies(10, 50));
      const h = harness([radarr]);
      await h.sync();
      h.db.prepare("UPDATE titles SET scan_status = 'error', scan_error = 'Request timed out', last_batch_key = '2026-06-01' WHERE key = 'radarr:movie:2'").run();
      await h.ticks(4);
      expect(radarr.searches()).toEqual(['radarr:movie:1', 'radarr:movie:2']);
    });

    it('skips recently scanned titles', async () => {
      const radarr = fakeConnector('radarr', movies(10, 10));
      const h = harness([radarr]);
      await h.sync();
      h.db.prepare("UPDATE titles SET last_scanned_at = ?, scan_status = 'ok' WHERE key = 'radarr:movie:1'").run(daysAgo(59));
      h.db.prepare("UPDATE titles SET last_scanned_at = ?, scan_status = 'ok' WHERE key = 'radarr:movie:2'").run(daysAgo(61));
      await h.ticks(5);
      expect(radarr.searches()).toEqual(['radarr:movie:2']);
    });

    it('leaves out a title with an active replacement, not one with a finished replacement', async () => {
      const radarr = fakeConnector('radarr', movies(30, 20, 10));
      const h = harness([radarr]);
      await h.sync();
      const insert = h.db.prepare("INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES (?, 'radarr', '{}', ?, 'x', 'x')");
      insert.run('radarr:movie:1', 'downloading');
      insert.run('radarr:movie:2', 'replaced');
      await h.ticks(5);
      expect(radarr.searches()).toEqual(['radarr:movie:2', 'radarr:movie:3']);
    });
  });

  describe('window, quota and pace', () => {
    it('never searches outside the window', async () => {
      const radarr = fakeConnector('radarr', movies(10, 10));
      const h = harness([radarr], '2026-06-10T12:00:00Z');
      await h.ticks(5, 600);
      h.clock.set('2026-06-10T04:00:00Z'); // 6:00, the end is excluded
      await h.ticks(2);
      expect(radarr.calls).toEqual([]);
      expect(h.db.prepare('SELECT COUNT(*) AS n FROM scan_batches').get()).toEqual({ n: 0 });
    });

    it('stops at the window change made in the settings, at once', async () => {
      const radarr = fakeConnector('radarr', movies(10, 10, 10));
      const h = harness([radarr]);
      await h.ticks(1);
      updateSettings(h.db, { windowStartHour: 10, windowEndHour: 12 });
      await h.ticks(3);
      expect(radarr.searches()).toHaveLength(1);
    });

    it('stops at the batch quota for the night, across DST', async () => {
      const radarr = fakeConnector('radarr', movies(10, 10, 10, 10));
      const h = harness([radarr], '2026-03-29T01:00:00Z', { batchSize: 2 }); // 3:00 in Paris, after the clock change
      await h.ticks(8, 20 * 60);
      expect(radarr.searches()).toHaveLength(2);
      expect(h.batch()).toMatchObject({ key: '2026-03-29', planned: 2, processed: 2 });
      expect(h.batch().finished_at).not.toBeNull();
    });

    it('does nothing more once the night is over, then starts a new batch the next night', async () => {
      const radarr = fakeConnector('radarr', movies(10, 10, 10, 10));
      const h = harness([radarr], NIGHT, { batchSize: 2 });
      await h.ticks(6);
      expect(radarr.searches()).toHaveLength(2);
      h.clock.set(NEXT_NIGHT);
      await h.ticks(6);
      expect(radarr.searches()).toHaveLength(4);
      expect(new Set(radarr.searches()).size).toBe(4);
      expect(h.db.prepare('SELECT key FROM scan_batches ORDER BY id').all()).toEqual([{ key: '2026-06-10' }, { key: '2026-06-11' }]);
    });

    it('respects the search pause', async () => {
      const radarr = fakeConnector('radarr', movies(10, 10, 10));
      const h = harness([radarr], NIGHT, { searchPauseSeconds: 30 });
      await h.scanner.tick();
      expect(radarr.searches()).toHaveLength(1);
      h.clock.advance(10);
      await h.scanner.tick();
      expect(radarr.searches()).toHaveLength(1);
      h.clock.advance(20); // 30 s after the first search
      await h.scanner.tick();
      expect(radarr.searches()).toHaveLength(2);
    });

    it('makes at most one search per tick and persists the pace before the network call', async () => {
      let seenDuringSearch: string | null = null;
      const radarr = fakeConnector('radarr', movies(10, 10));
      const h = harness([radarr]);
      const original = radarr.search.bind(radarr);
      radarr.search = async (ref) => {
        seenDuringSearch = (h.db.prepare('SELECT last_search_at AS t FROM scan_state').get() as { t: string }).t;
        return original(ref);
      };
      await h.scanner.tick();
      expect(radarr.searches()).toHaveLength(1);
      expect(seenDuringSearch).toBe(new Date(NIGHT).toISOString());
    });

    it('does not run two searches at once when ticked twice together', async () => {
      const radarr = fakeConnector('radarr', movies(10, 10));
      const h = harness([radarr]);
      await Promise.all([h.scanner.tick(), h.scanner.tick()]);
      expect(radarr.searches()).toHaveLength(1);
    });

    it('resumes an interrupted batch without repeating titles', async () => {
      const radarr = fakeConnector('radarr', movies(30, 20, 10));
      const h = harness([radarr]);
      await h.ticks(2);
      const again = h.make(); // the process restarted: same base, new scanner
      for (let i = 0; i < 4; i++) {
        await again.tick();
        h.clock.advance(5);
      }
      expect(radarr.searches()).toEqual(['radarr:movie:1', 'radarr:movie:2', 'radarr:movie:3']);
      expect(h.batch()).toMatchObject({ processed: 3 });
    });

    it('applies changed settings from the next batch, not the running one', async () => {
      const radarr = fakeConnector('radarr', movies(60, 50, 40, 30, 20, 10));
      const h = harness([radarr], NIGHT, { batchSize: 2 });
      await h.ticks(1);
      updateSettings(h.db, { batchSize: 1 });
      await h.ticks(6);
      expect(radarr.searches()).toHaveLength(2);
      h.clock.set(NEXT_NIGHT);
      await h.ticks(6);
      expect(radarr.searches()).toHaveLength(3);
      expect(h.batch()).toMatchObject({ key: '2026-06-11', planned: 1 });
    });
  });

  describe('what a scan stores', () => {
    it('selects from the fresh unit, stores the candidates and the real score, and counts the title as found', async () => {
      const radarr = fakeConnector('radarr', movies(10));
      radarr.releases.set('radarr:movie:1', [release('small', { sizeBytes: 4 * GB }), release('tiny', { sizeBytes: 2 * GB, score: 50 }), release('big', { sizeBytes: 12 * GB })]);
      const h = harness([radarr]);
      await h.ticks(1);
      expect(radarr.calls).toEqual(['getUnit:radarr:movie:1', 'search:radarr:movie:1']);
      expect(h.candidates('radarr:movie:1')).toEqual(['small', 'tiny']);
      expect(h.title('radarr:movie:1')).toMatchObject({ score_min: 100, score_max: 100, scan_status: 'ok', scan_error: null, last_scanned_at: new Date(NIGHT).toISOString(), last_batch_key: '2026-06-10' });
      expect(h.db.prepare('SELECT guid, gain_bytes, score_delta, lower_score, scanned_at FROM candidates ORDER BY id LIMIT 1').get()).toEqual({
        guid: 'small', gain_bytes: 6 * GB, score_delta: 0, lower_score: 0, scanned_at: new Date(NIGHT).toISOString(),
      });
      expect(h.batch()).toMatchObject({ processed: 1, found: 1, errors: 0 });
    });

    it('treats a selection without candidates as a success', async () => {
      const radarr = fakeConnector('radarr', movies(10));
      const h = harness([radarr]);
      await h.ticks(1);
      expect(h.title('radarr:movie:1')).toMatchObject({ scan_status: 'ok' });
      expect(h.batch()).toMatchObject({ processed: 1, found: 0, errors: 0 });
    });

    it('removes a title that left the library, without counting an error or a processed title', async () => {
      const radarr = fakeConnector('radarr', movies(10, 5));
      radarr.fresh.set('radarr:movie:1', null);
      radarr.releases.set('radarr:movie:2', [release('r')]);
      const h = harness([radarr]);
      await h.ticks(3);
      expect(h.title('radarr:movie:1')).toBeUndefined();
      expect(h.batch()).toMatchObject({ processed: 1, errors: 0, consecutive_errors: 0 });
    });

    it('replaces the candidates of a title on rescan, outside the window, while paused, without touching the batch', async () => {
      const radarr = fakeConnector('radarr', movies(10));
      radarr.releases.set('radarr:movie:1', [release('old')]);
      const h = harness([radarr]);
      await h.ticks(1);
      expect(h.candidates('radarr:movie:1')).toEqual(['old']);

      radarr.releases.set('radarr:movie:1', [release('new-a'), release('new-b', { score: 90 })]);
      h.scanner.pause();
      h.clock.set('2026-06-10T12:00:00Z');
      await h.scanner.rescan('radarr:movie:1');
      expect(h.candidates('radarr:movie:1')).toEqual(['new-a', 'new-b']);
      expect(h.batch()).toMatchObject({ processed: 1 });
      expect(h.progress().state).toMatchObject({ kind: 'paused', reason: 'manual' });
    });

    it('makes a rescan that comes too soon wait for the pause, and refuses an unknown title', async () => {
      const radarr = fakeConnector('radarr', movies(10));
      const h = harness([radarr], NIGHT, { searchPauseSeconds: 30 });
      await h.scanner.tick();
      h.clock.advance(10);
      const before = h.clock.now().getTime();
      await h.scanner.rescan('radarr:movie:1');
      expect(radarr.searches()).toHaveLength(2);
      expect(h.clock.now().getTime() - before).toBe(20_000);
      await expect(h.scanner.rescan('radarr:movie:99')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it.each(['starting', 'downloading', 'importing', 'needs_confirmation', 'forcing_import'])('refuses a rescan while the title is %s, without any call', async (state) => {
      const radarr = fakeConnector('radarr', movies(10));
      const h = harness([radarr]);
      await h.sync();
      h.db.prepare("INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES ('radarr:movie:1', 'radarr', '{}', ?, 'x', 'x')").run(state);
      const error = await h.scanner.rescan('radarr:movie:1').catch((e) => e);
      expect(error).toBeInstanceOf(ScannerError);
      expect(error).toMatchObject({ code: 'REPLACEMENT_RUNNING' });
      expect(radarr.calls).toEqual([]);
    });

    it.each(['replaced', 'failed', 'abandoned'])('allows a rescan after a replacement %s', async (state) => {
      const radarr = fakeConnector('radarr', movies(10));
      const h = harness([radarr]);
      await h.sync();
      h.db.prepare("INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES ('radarr:movie:1', 'radarr', '{}', ?, 'x', 'x')").run(state);
      await h.scanner.rescan('radarr:movie:1');
      expect(radarr.searches()).toEqual(['radarr:movie:1']);
    });

    it('leaves a title with an abandoned replacement free for the nightly scan', async () => {
      const radarr = fakeConnector('radarr', movies(10));
      const h = harness([radarr]);
      await h.sync();
      h.db.prepare("INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES ('radarr:movie:1', 'radarr', '{}', 'abandoned', 'x', 'x')").run();
      await h.ticks(2);
      expect(radarr.searches()).toEqual(['radarr:movie:1']);
    });
  });

  describe('errors', () => {
    it('marks a title in error and retries it on the next batch', async () => {
      const radarr = fakeConnector('radarr', movies(10));
      radarr.releases.set('radarr:movie:1', new ArrError('timeout', 'Request timed out'));
      const h = harness([radarr]);
      await h.ticks(3);
      expect(radarr.searches()).toHaveLength(1); // not retried in the same batch
      expect(h.title('radarr:movie:1')).toMatchObject({ scan_status: 'error', scan_error: 'Request timed out' });
      expect(h.batch()).toMatchObject({ errors: 1, consecutive_errors: 1, processed: 1 });

      radarr.releases.set('radarr:movie:1', [release('ok')]);
      h.clock.set(NEXT_NIGHT);
      await h.ticks(1);
      expect(radarr.searches()).toHaveLength(2);
      expect(h.title('radarr:movie:1')).toMatchObject({ scan_status: 'ok', scan_error: null });
    });

    it('counts an error from getUnit as well', async () => {
      const radarr = fakeConnector('radarr', movies(10));
      radarr.fresh.set('radarr:movie:1', unavailable());
      const h = harness([radarr]);
      await h.ticks(1);
      expect(h.title('radarr:movie:1')).toMatchObject({ scan_status: 'error', scan_error: 'Unreachable' });
      expect(radarr.searches()).toEqual([]);
      expect(h.batch()).toMatchObject({ errors: 1 });
    });

    it('resets the consecutive count on a success', async () => {
      const radarr = fakeConnector('radarr', movies(30, 20, 10));
      radarr.releases.set('radarr:movie:1', unavailable());
      radarr.releases.set('radarr:movie:3', unavailable());
      const h = harness([radarr], NIGHT, { maxConsecutiveErrors: 2 });
      await h.ticks(5);
      expect(radarr.searches()).toHaveLength(3);
      expect(h.progress().state.kind).not.toBe('paused');
      expect(h.batch()).toMatchObject({ errors: 2, consecutive_errors: 1 });
    });

    it('pauses after the configured consecutive errors and reports the reason', async () => {
      const radarr = fakeConnector('radarr', movies(30, 20, 10));
      for (const k of ['1', '2', '3']) radarr.releases.set(`radarr:movie:${k}`, unavailable());
      const h = harness([radarr], NIGHT, { maxConsecutiveErrors: 2 });
      await h.ticks(5);
      expect(radarr.searches()).toHaveLength(2);
      const state = h.progress().state;
      expect(state).toMatchObject({ kind: 'paused', reason: 'errors' });
      expect((state as { detail: string }).detail).toContain('2 consecutive errors');
      expect((state as { detail: string }).detail).toContain('Unreachable');
    });

    it('shares the error counter between services, but one failing service does not block the other', async () => {
      const radarr = fakeConnector('radarr', movies(10));
      const sonarr = fakeConnector('sonarr', [seasonUnit(1, 1)]);
      radarr.releases.set('radarr:movie:1', unavailable());
      sonarr.releases.set('sonarr:season:1:1', [release('pack')]);
      const h = harness([radarr, sonarr], NIGHT, { maxConsecutiveErrors: 5 });
      await h.ticks(4);
      expect(h.title('radarr:movie:1')).toMatchObject({ scan_status: 'error' });
      expect(h.title('sonarr:season:1:1')).toMatchObject({ scan_status: 'ok' });
      expect(h.candidates('sonarr:season:1:1')).toEqual(['pack']);
    });

    it('resumes an error pause on the next batch or on click, but not a manual pause', async () => {
      const radarr = fakeConnector('radarr', movies(30, 20, 10));
      for (const k of ['1', '2', '3']) radarr.releases.set(`radarr:movie:${k}`, unavailable());
      const h = harness([radarr], NIGHT, { maxConsecutiveErrors: 1 });
      await h.ticks(3);
      expect(radarr.searches()).toHaveLength(1);
      expect(h.progress().state).toMatchObject({ kind: 'paused', reason: 'errors' });

      // On click, in the same batch.
      h.scanner.resume();
      expect(h.progress().state.kind).toBe('scanning');
      await h.ticks(1);
      expect(radarr.searches()).toHaveLength(2);
      expect(h.progress().state).toMatchObject({ kind: 'paused', reason: 'errors' });

      // At the next batch key.
      h.clock.set(NEXT_NIGHT);
      await h.ticks(1);
      expect(radarr.searches()).toHaveLength(3);

      // A manual pause stays through the next night.
      h.scanner.resume();
      h.scanner.pause();
      h.clock.set('2026-06-12T00:30:00Z');
      await h.ticks(3);
      expect(radarr.searches()).toHaveLength(3);
      expect(h.progress().state).toMatchObject({ kind: 'paused', reason: 'manual', detail: null });
      h.scanner.resume();
      await h.ticks(1);
      expect(radarr.searches()).toHaveLength(4);
    });

    it('does not let an error pause replace a manual pause set during a search', async () => {
      const radarr = fakeConnector('radarr', movies(10));
      radarr.releases.set('radarr:movie:1', unavailable());
      const h = harness([radarr], NIGHT, { maxConsecutiveErrors: 1 });
      const original = radarr.search.bind(radarr);
      radarr.search = async (ref) => {
        h.scanner.pause();
        return original(ref);
      };
      await h.ticks(1);
      expect(h.progress().state).toMatchObject({ kind: 'paused', reason: 'manual' });
    });

    it('treats any exception as a failed title: marked, counted, and not searched again in the batch', async () => {
      const radarr = fakeConnector('radarr', movies(10));
      radarr.search = async () => {
        throw new TypeError('boom');
      };
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const h = harness([radarr]);
      await h.ticks(6);
      expect(radarr.calls.filter((c) => c.startsWith('getUnit:'))).toHaveLength(1);
      expect(h.title('radarr:movie:1')).toMatchObject({ scan_status: 'error', scan_error: 'Unexpected error during scan', last_batch_key: '2026-06-10' });
      expect(h.batch()).toMatchObject({ processed: 1, errors: 1, consecutive_errors: 1 });
      expect(h.progress().state.kind).toBe('waiting');
      expect(log.mock.calls.flat().join(' ')).toContain('TypeError');
      expect(log.mock.calls.flat().join(' ')).not.toContain('boom');
      log.mockRestore();
    });

    it('pauses on unexpected exceptions like on any other error', async () => {
      const radarr = fakeConnector('radarr', movies(30, 20, 10));
      radarr.search = async () => {
        throw new TypeError('boom');
      };
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const h = harness([radarr], NIGHT, { maxConsecutiveErrors: 2 });
      await h.ticks(6);
      expect(h.progress().state).toMatchObject({ kind: 'paused', reason: 'errors' });
      log.mockRestore();
    });

    it('clears a title left running by a stopped process when it starts', async () => {
      const radarr = fakeConnector('radarr', movies(10));
      const h = harness([radarr]);
      await h.sync();
      h.db.prepare("UPDATE scan_state SET running_title_key = 'radarr:movie:1'").run();
      expect(h.progress().state.kind).toBe('running');
      h.make();
      expect(h.progress().state.kind).toBe('waiting');
    });
  });

  describe('library sync at the start of a batch', () => {
    it('removes titles deleted from the library, and once per batch only', async () => {
      const radarr = fakeConnector('radarr', movies(10, 10));
      radarr.releases.set('radarr:movie:2', [release('r')]);
      const h = harness([radarr], NIGHT, { batchSize: 1 });
      await h.sync();
      h.db.prepare("INSERT INTO candidates (title_key, guid, indexer_id, indexer, title, size_bytes, scanned_at) VALUES ('radarr:movie:2', 'g', 1, 'i', 't', 1, 'x')").run();
      radarr.list = [movieUnit(1)];
      await h.ticks(1);
      expect(h.title('radarr:movie:2')).toBeUndefined();
      expect(h.db.prepare('SELECT COUNT(*) AS n FROM candidates').get()).toEqual({ n: 0 });

      radarr.list = [];
      await h.ticks(2); // same batch: not synced again
      expect(h.title('radarr:movie:1')).toBeDefined();
    });

    it('counts a failed listing as one error, leaves the titles alone and the service out of the batch', async () => {
      const radarr = fakeConnector('radarr', movies(10));
      const h = harness([radarr]);
      await h.sync();
      radarr.list = unavailable();
      radarr.fresh.set('radarr:movie:1', movieUnit(1));
      await h.ticks(1);
      expect(h.title('radarr:movie:1')).toBeDefined();
      expect(h.batch()).toMatchObject({ errors: 1, consecutive_errors: 1 });
      expect(radarr.searches()).toEqual([]);
    });

    it('pauses without removing anything when the listing loses half of a large library', async () => {
      const radarr = fakeConnector('radarr', Array.from({ length: 30 }, (_, i) => movieUnit(i + 1)));
      const h = harness([radarr]);
      await h.sync();
      radarr.list = Array.from({ length: 5 }, (_, i) => movieUnit(i + 1));
      await h.ticks(3);
      expect(h.db.prepare('SELECT COUNT(*) AS n FROM titles').get()).toEqual({ n: 30 });
      expect(radarr.searches()).toEqual([]);
      expect(h.progress().state).toMatchObject({ kind: 'paused', reason: 'errors' });

      // The pause ends at the next batch, which checks again.
      radarr.list = Array.from({ length: 30 }, (_, i) => movieUnit(i + 1));
      h.clock.set(NEXT_NIGHT);
      await h.ticks(1);
      expect(radarr.searches()).toHaveLength(1);
    });

    it('does nothing without a connector, and scans only the configured service', async () => {
      const radarr = fakeConnector('radarr', movies(10));
      const sonarr = fakeConnector('sonarr', [seasonUnit(1, 1)]);
      const h = harness([]);
      await h.ticks(3);
      expect(h.db.prepare('SELECT COUNT(*) AS n FROM scan_batches').get()).toEqual({ n: 0 });

      await syncLibrary(h.db, [radarr, sonarr]);
      h.setConnectors([sonarr]);
      await h.ticks(4);
      expect(sonarr.searches()).toEqual(['sonarr:season:1:1']);
      expect(radarr.calls).toEqual([]);
    });
  });

  describe('episodes', () => {
    const episode = (id: number): LibraryUnit => ({
      ...seasonUnit(1, 1),
      key: `sonarr:episode:${id}`,
      ref: { kind: 'episode', seriesId: 1, seasonNumber: 1, episodeId: id },
      title: `Series 1 - S01E0${id % 10}`,
      sizeBytes: 5 * GB,
      fileIds: [id],
      episodeCount: 1,
      qualityName: 'WEBDL-2160p',
      resolution: 2160,
      scoreMin: 100,
      scoreMax: 100,
    });
    const sonarrWithEpisodes = () => {
      const sonarr = fakeConnector('sonarr', [seasonUnit(1, 1)]);
      sonarr.fresh.set('sonarr:season:1:1', { ...seasonUnit(1, 1), qualityName: 'WEBDL-2160p', resolution: 2160, scoreMin: 100, scoreMax: 100 });
      sonarr.episodes.set('sonarr:season:1:1', [{ id: 101, episodeNumber: 1 }, { id: 102, episodeNumber: 2 }]);
      sonarr.fresh.set('sonarr:episode:101', episode(101));
      sonarr.fresh.set('sonarr:episode:102', episode(102));
      return sonarr;
    };

    it('searches episode by episode when packsOnly is off and the season has no pack', async () => {
      const sonarr = sonarrWithEpisodes();
      sonarr.releases.set('sonarr:episode:101', [release('ep101', { sizeBytes: GB })]);
      const h = harness([sonarr], NIGHT, { seasonPacksOnly: false, minGainGb: 3 });
      await h.ticks(6);
      expect(sonarr.searches()).toEqual(['sonarr:season:1:1', 'sonarr:episode:101', 'sonarr:episode:102']);
      expect(h.title('sonarr:episode:101')).toMatchObject({ scan_status: 'ok', title: 'Series 1 - S01E01', size_bytes: 5 * GB });
      expect(h.candidates('sonarr:episode:101')).toEqual(['ep101']);
      expect(h.title('sonarr:episode:102')).toMatchObject({ scan_status: 'ok' });
      expect(h.batch()).toMatchObject({ processed: 3, found: 1 });
    });

    it('counts every episode search in the batch quota and finishes the season the next night', async () => {
      const sonarr = sonarrWithEpisodes();
      const h = harness([sonarr], NIGHT, { seasonPacksOnly: false, batchSize: 2 });
      await h.ticks(6);
      expect(sonarr.searches()).toEqual(['sonarr:season:1:1', 'sonarr:episode:101']);
      expect(h.title('sonarr:episode:102')).toMatchObject({ scan_status: 'pending' });
      h.clock.set(NEXT_NIGHT);
      await h.ticks(4);
      expect(sonarr.searches()).toEqual(['sonarr:season:1:1', 'sonarr:episode:101', 'sonarr:episode:102']);
    });

    it('does not search episodes when the season has a pack', async () => {
      const sonarr = sonarrWithEpisodes();
      sonarr.releases.set('sonarr:season:1:1', [release('pack')]);
      const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
      await h.ticks(4);
      expect(sonarr.searches()).toEqual(['sonarr:season:1:1']);
      expect(h.db.prepare("SELECT COUNT(*) AS n FROM titles WHERE key LIKE 'sonarr:episode:%'").get()).toEqual({ n: 0 });
    });

    it('does not search episodes when packsOnly is on', async () => {
      const sonarr = sonarrWithEpisodes();
      const h = harness([sonarr], NIGHT, { seasonPacksOnly: true });
      await h.ticks(4);
      expect(sonarr.searches()).toEqual(['sonarr:season:1:1']);
      expect(h.db.prepare("SELECT COUNT(*) AS n FROM titles WHERE key LIKE 'sonarr:episode:%'").get()).toEqual({ n: 0 });
    });

    it('keeps episode rows out of the totals and drops them when the season is rescanned with a pack', async () => {
      const sonarr = sonarrWithEpisodes();
      const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
      await h.ticks(5);
      expect(h.progress()).toMatchObject({ total: 1, scanned: 1, percent: 100 });

      sonarr.releases.set('sonarr:season:1:1', [release('pack')]);
      await h.scanner.rescan('sonarr:season:1:1');
      expect(h.db.prepare("SELECT COUNT(*) AS n FROM titles WHERE key LIKE 'sonarr:episode:%'").get()).toEqual({ n: 0 });
    });

    it('removes an episode that left the library without error', async () => {
      const sonarr = sonarrWithEpisodes();
      sonarr.fresh.set('sonarr:episode:101', null);
      const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
      await h.ticks(5);
      expect(h.title('sonarr:episode:101')).toBeUndefined();
      expect(sonarr.searches()).toEqual(['sonarr:season:1:1', 'sonarr:episode:102']);
      expect(h.batch()).toMatchObject({ errors: 0 });
    });
  });

  describe('progress', () => {
    const insertTitles = (db: Db, total: number, scannedRecent: number, now: string) => {
      const insert = db.prepare("INSERT INTO titles (key, service, ref, title, last_scanned_at, scan_status) VALUES (?, 'radarr', '{}', 't', ?, ?)");
      db.transaction(() => {
        for (let i = 0; i < total; i++) {
          if (i < scannedRecent) insert.run(`radarr:movie:${i}`, daysAgo(10, now), 'ok');
          else if (i < scannedRecent + 50) insert.run(`radarr:movie:${i}`, daysAgo(70, now), 'ok'); // stale: not counted
          else if (i < scannedRecent + 60) insert.run(`radarr:movie:${i}`, daysAgo(1, now), 'error'); // error: not counted
          else insert.run(`radarr:movie:${i}`, null, null);
        }
      })();
    };

    it('computes progress and last batch counters', () => {
      const db = openDb(':memory:');
      const now = new Date('2026-06-10T12:00:00Z');
      insertTitles(db, 1200, 340, now.toISOString());
      db.prepare("INSERT INTO titles (key, service, ref, title, last_scanned_at, scan_status) VALUES ('sonarr:episode:1', 'sonarr', '{}', 'e', ?, 'ok')").run(now.toISOString());
      db.prepare("INSERT INTO scan_batches (key, planned, processed, found, errors, started_at, finished_at) VALUES ('2026-06-09', 50, 50, 4, 2, 'a', '2026-06-09T04:00:00.000Z')").run();
      db.prepare("INSERT INTO scan_batches (key, planned, processed, found, errors, started_at) VALUES ('2026-06-10', 50, 12, 1, 0, 'b')").run();
      expect(getProgress(db, now, PARIS)).toEqual({
        scanned: 340,
        total: 1200,
        percent: 28,
        stoppable: false,
        lastBatch: { key: '2026-06-10', processed: 12, planned: 50, found: 1, errors: 0, finishedAt: null },
        state: { kind: 'waiting', nextWindowAt: '2026-06-11T00:00:00.000Z' },
      });
    });

    it('rounds the percentage down and is 0 without titles', () => {
      const db = openDb(':memory:');
      const now = new Date('2026-06-10T12:00:00Z');
      expect(getProgress(db, now, PARIS)).toMatchObject({ scanned: 0, total: 0, percent: 0, lastBatch: null });
      const insert = db.prepare("INSERT INTO titles (key, service, ref, title, last_scanned_at, scan_status) VALUES (?, 'radarr', '{}', 't', ?, ?)");
      insert.run('radarr:movie:1', now.toISOString(), 'ok');
      insert.run('radarr:movie:2', null, null);
      insert.run('radarr:movie:3', null, null);
      expect(getProgress(db, now, PARIS).percent).toBe(33);
    });

    it('reports the running title while a search is going, then keeps scanning', async () => {
      const radarr = fakeConnector('radarr', [movieUnit(1, { title: 'Colony' })]);
      const h = harness([radarr]);
      let during: unknown;
      const original = radarr.search.bind(radarr);
      radarr.search = async (ref) => {
        during = h.progress().state;
        return original(ref);
      };
      await h.ticks(1);
      expect(during).toEqual({ kind: 'running', title: 'Colony' });
      expect(h.progress().state.kind).toBe('scanning');
    });

    describe('scanning state', () => {
      it('says scanning, not waiting for tomorrow, while the window is open and the night is unfinished', async () => {
        const radarr = fakeConnector('radarr', movies(30, 20, 10));
        const h = harness([radarr], NIGHT, { batchSize: 2, searchPauseSeconds: 30 });
        await h.ticks(1, 0);
        expect(h.progress().state).toEqual({ kind: 'scanning', nextSearchAt: '2026-06-10T00:30:30.000Z', processed: 1, planned: 2, manual: false, service: null });
        // Once the pause is over, the next search is due now.
        h.clock.advance(40);
        expect(h.progress().state).toMatchObject({ kind: 'scanning', nextSearchAt: h.clock.now().toISOString() });
      });

      it('goes back to waiting when the batch is finished, outside the window, and when nothing has started', async () => {
        const radarr = fakeConnector('radarr', movies(30, 20, 10));
        const h = harness([radarr], NIGHT, { batchSize: 1 });
        expect(h.progress().state.kind).toBe('waiting');
        await h.ticks(2);
        expect(h.progress().state.kind).toBe('waiting');
        expect(h.batch()).toMatchObject({ processed: 1 });

        const other = harness([fakeConnector('radarr', movies(30, 20))], NIGHT, { batchSize: 5 });
        await other.ticks(1);
        expect(other.progress().state.kind).toBe('scanning');
        other.clock.set('2026-06-10T12:00:00Z');
        expect(other.progress().state).toMatchObject({ kind: 'waiting', nextWindowAt: '2026-06-11T00:00:00.000Z' });
      });

      it('keeps pause and running above it', async () => {
        const radarr = fakeConnector('radarr', movies(30, 20, 10));
        const h = harness([radarr], NIGHT, { batchSize: 5 });
        await h.ticks(1);
        h.scanner.pause();
        expect(h.progress().state).toMatchObject({ kind: 'paused', reason: 'manual' });
      });
    });

    it('reports the manual pause without detail', () => {
      const db = openDb(':memory:');
      const scanner = new Scanner({ db, connectors: () => [], now: () => new Date(NIGHT), timeZone: PARIS, gate: new SearchGate({ db, now: () => new Date(NIGHT) }) });
      scanner.pause();
      expect(getProgress(db, new Date(NIGHT), PARIS).state).toEqual({ kind: 'paused', reason: 'manual', detail: null });
    });
  });
});

describe('scanner safety', () => {
  const episodeUnit = (id: number, number: number, seriesId = 1, seasonNumber = 1): LibraryUnit => ({
    ...seasonUnit(seriesId, seasonNumber),
    key: `sonarr:episode:${id}`,
    ref: { kind: 'episode', seriesId, seasonNumber, episodeId: id },
    title: `Series ${seriesId} - S0${seasonNumber}E0${number}`,
    sizeBytes: 5 * GB,
    episodeCount: 1,
    qualityName: 'WEBDL-2160p',
    resolution: 2160,
    scoreMin: 100,
    scoreMax: 100,
  });
  const withEpisodes = (ids: number[] = [101, 102]) => {
    const sonarr = fakeConnector('sonarr', [seasonUnit(1, 1)]);
    sonarr.episodes.set('sonarr:season:1:1', ids.map((id, i) => ({ id, episodeNumber: i + 1 })));
    ids.forEach((id, i) => sonarr.fresh.set(`sonarr:episode:${id}`, episodeUnit(id, i + 1)));
    return sonarr;
  };
  // A replacement line holds its own reference, as the replacer writes it: the rule reads it, not the title row.
  const insertReplacement = (db: Db, key: string, state = 'downloading') =>
    db
      .prepare("INSERT INTO replacements (title_key, service, ref, candidate, state, created_at, updated_at) VALUES (?, 'sonarr', (SELECT ref FROM titles WHERE key = ?), '{}', ?, 'x', 'x')")
      .run(key, key, state);
  const episodeRows = (db: Db) => (db.prepare("SELECT key FROM titles WHERE key LIKE 'sonarr:episode:%' ORDER BY key").all() as { key: string }[]).map((r) => r.key);

  it('measures the pause from the end of a slow search', async () => {
    const radarr = fakeConnector('radarr', movies(10, 10, 10));
    const h = harness([radarr], NIGHT, { searchPauseSeconds: 30 });
    const original = radarr.search.bind(radarr);
    radarr.search = async (ref) => {
      h.clock.advance(20); // a slow search
      return original(ref);
    };
    await h.scanner.tick();
    h.clock.advance(20);
    await h.scanner.tick();
    expect(radarr.searches()).toHaveLength(1);
    h.clock.advance(10);
    await h.scanner.tick();
    expect(radarr.searches()).toHaveLength(2);
  });

  it('reads the clock again after a slow sync and does not search once the window has closed', async () => {
    const radarr = fakeConnector('radarr', movies(10));
    const h = harness([radarr], '2026-06-10T03:59:30Z'); // 5:59:30 in Paris
    const original = radarr.listUnits.bind(radarr);
    radarr.listUnits = async () => {
      h.clock.advance(60);
      return original();
    };
    await h.scanner.tick();
    expect(radarr.searches()).toEqual([]);
  });

  it('does not search the pending episodes once packs-only is turned back on', async () => {
    const sonarr = withEpisodes();
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false, batchSize: 5 });
    await h.ticks(1);
    expect(episodeRows(h.db)).toHaveLength(2);
    updateSettings(h.db, { seasonPacksOnly: true });
    await h.ticks(4);
    expect(sonarr.searches()).toEqual(['sonarr:season:1:1']);
    expect(episodeRows(h.db)).toHaveLength(2);
  });

  it('leaves out an episode under replacement', async () => {
    const sonarr = withEpisodes();
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false, batchSize: 5 });
    await h.ticks(1);
    insertReplacement(h.db, 'sonarr:episode:101');
    await h.ticks(4);
    expect(sonarr.searches()).toEqual(['sonarr:season:1:1', 'sonarr:episode:102']);
  });

  it('leaves out the episodes of a season under replacement', async () => {
    const sonarr = withEpisodes();
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false, batchSize: 5 });
    await h.ticks(1);
    insertReplacement(h.db, 'sonarr:season:1:1');
    await h.ticks(4);
    expect(sonarr.searches()).toEqual(['sonarr:season:1:1']);
  });

  it('leaves out a season while one of its episodes is under replacement', async () => {
    const sonarr = withEpisodes();
    sonarr.list = [seasonUnit(1, 1), seasonUnit(2, 1, { sizeBytes: 1 * GB })];
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
    await h.sync();
    const ref = JSON.stringify({ kind: 'episode', seriesId: 1, seasonNumber: 1, episodeId: 101 });
    h.db.prepare("INSERT INTO titles (key, service, ref, title, scan_status) VALUES ('sonarr:episode:101', 'sonarr', ?, 'e', 'ok')").run(ref);
    insertReplacement(h.db, 'sonarr:episode:101');
    await h.ticks(4);
    expect(sonarr.searches()).toEqual(['sonarr:season:2:1']);
  });

  it('keeps the rows of an episode under replacement when its season is scanned again', async () => {
    const sonarr = withEpisodes();
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
    await h.ticks(1);
    sonarr.releases.set('sonarr:season:1:1', [release('pack')]); // a pack now: the other episode rows go
    // The replacement starts while the season is being searched.
    const search = sonarr.search.bind(sonarr);
    sonarr.search = async (ref) => {
      insertReplacement(h.db, 'sonarr:episode:101');
      return search(ref);
    };
    await h.scanner.rescan('sonarr:season:1:1');
    expect(episodeRows(h.db)).toEqual(['sonarr:episode:101']);
    // From then on the season is under replacement too: a rescan is refused.
    await expect(h.scanner.rescan('sonarr:season:1:1')).rejects.toMatchObject({ code: 'REPLACEMENT_RUNNING' });
  });

  it('keeps the candidates of an episode when its season is scanned again without a pack', async () => {
    const sonarr = withEpisodes();
    sonarr.releases.set('sonarr:episode:101', [release('ep', { sizeBytes: GB })]);
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
    await h.ticks(4);
    expect(h.candidates('sonarr:episode:101')).toEqual(['ep']);
    await h.scanner.rescan('sonarr:season:1:1');
    expect(h.candidates('sonarr:episode:101')).toEqual(['ep']);
    expect(h.title('sonarr:episode:101')).toMatchObject({ scan_status: 'ok' });
  });

  it('drops only the episodes no longer listed, and moves an episode that changed season', async () => {
    const sonarr = withEpisodes([101, 102]);
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
    await h.ticks(1);
    sonarr.episodes.set('sonarr:season:1:1', [{ id: 102, episodeNumber: 2 }, { id: 103, episodeNumber: 3 }]);
    await h.scanner.rescan('sonarr:season:1:1');
    expect(episodeRows(h.db)).toEqual(['sonarr:episode:102', 'sonarr:episode:103']);

    // Episode 102 now belongs to season 2: no UNIQUE failure.
    const moved = fakeConnector('sonarr', [seasonUnit(1, 2)]);
    moved.episodes.set('sonarr:season:1:2', [{ id: 102, episodeNumber: 1 }]);
    h.setConnectors([moved]);
    await syncLibrary(h.db, [moved]);
    h.db.prepare('UPDATE scan_state SET last_search_at = NULL').run();
    await h.scanner.rescan('sonarr:season:1:2');
    expect(h.db.prepare("SELECT json_extract(ref, '$.seasonNumber') AS s FROM titles WHERE key = 'sonarr:episode:102'").get()).toEqual({ s: 2 });
  });

  it('titles the pending episodes with their number', async () => {
    const sonarr = withEpisodes([101]);
    sonarr.episodes.set('sonarr:season:1:1', [{ id: 101, episodeNumber: 7 }]);
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false, batchSize: 1 });
    await h.ticks(1);
    expect(h.title('sonarr:episode:101')).toMatchObject({ title: 'Series 1 - Season 1 - Episode 7', scan_status: 'pending' });
  });

  it('calls listEpisodeIds only when packs-only is off and the season has no candidate', async () => {
    const packs = withEpisodes();
    await harness([packs]).ticks(2);
    expect(packs.calls.some((c) => c.startsWith('episodes:'))).toBe(false);

    const found = withEpisodes();
    found.releases.set('sonarr:season:1:1', [release('pack')]);
    await harness([found], NIGHT, { seasonPacksOnly: false }).ticks(2);
    expect(found.calls.some((c) => c.startsWith('episodes:'))).toBe(false);
  });

  it('counts the season as scanned and one error when the episode list fails, and creates no episode rows', async () => {
    const sonarr = withEpisodes();
    sonarr.episodes.set('sonarr:season:1:1', unavailable());
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
    await h.ticks(4);
    expect(h.title('sonarr:season:1:1')).toMatchObject({ scan_status: 'ok' });
    expect(episodeRows(h.db)).toEqual([]);
    expect(h.batch()).toMatchObject({ processed: 1, errors: 1 });
  });

  it('keeps existing episode rows when the episode list fails', async () => {
    const sonarr = withEpisodes();
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
    await h.ticks(1);
    sonarr.episodes.set('sonarr:season:1:1', unavailable());
    await h.scanner.rescan('sonarr:season:1:1');
    expect(episodeRows(h.db)).toHaveLength(2);
  });

  it('removes the episode rows of a season that left the library, in a batch that listed the service', async () => {
    const sonarr = withEpisodes();
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
    await h.ticks(1);
    sonarr.fresh.set('sonarr:season:1:1', null);
    // A rescan alone is not enough: no listing confirms the absence.
    await expect(h.scanner.rescan('sonarr:season:1:1')).rejects.toMatchObject({ code: 'GONE_UNCONFIRMED' });
    expect(h.title('sonarr:season:1:1')).toBeDefined();
    // The listing of the next batch confirms it.
    sonarr.list = [];
    h.clock.set(NEXT_NIGHT);
    await h.ticks(1);
    expect(h.title('sonarr:season:1:1')).toBeUndefined();
    expect(episodeRows(h.db)).toEqual([]);
  });

  it('writes nothing when the title was removed during the search', async () => {
    const sonarr = withEpisodes();
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
    const original = sonarr.search.bind(sonarr);
    sonarr.search = async (ref) => {
      h.db.prepare('DELETE FROM titles').run(); // the connection was changed: its titles are cleared
      return original(ref);
    };
    await h.scanner.tick();
    expect(episodeRows(h.db)).toEqual([]);
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM titles').get()).toEqual({ n: 0 });
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM candidates').get()).toEqual({ n: 0 });
    expect(h.progress().state.kind).toBe('scanning');
  });
});

describe('scanner episodes over time', () => {
  const episodeUnit = (id: number, number: number, seasonNumber = 1, seriesId = 1): LibraryUnit => ({
    ...seasonUnit(seriesId, seasonNumber),
    key: `sonarr:episode:${id}`,
    ref: { kind: 'episode', seriesId, seasonNumber, episodeId: id },
    title: `Series ${seriesId} - S01E0${number}`,
    sizeBytes: 5 * GB,
    episodeCount: 1,
    qualityName: 'WEBDL-2160p',
    resolution: 2160,
    scoreMin: 100,
    scoreMax: 100,
  });
  const withEpisodes = () => {
    const sonarr = fakeConnector('sonarr', [seasonUnit(1, 1)]);
    sonarr.episodes.set('sonarr:season:1:1', [{ id: 101, episodeNumber: 1 }, { id: 102, episodeNumber: 2 }]);
    sonarr.fresh.set('sonarr:episode:101', episodeUnit(101, 1));
    sonarr.fresh.set('sonarr:episode:102', episodeUnit(102, 2));
    return sonarr;
  };
  const episodeRows = (db: Db) => (db.prepare("SELECT key FROM titles WHERE key LIKE 'sonarr:episode:%' ORDER BY key").all() as { key: string }[]).map((r) => r.key);

  it('searches a scanned episode again once it is older than the rescan delay, after pending ones, keeping its candidates until then', async () => {
    const sonarr = withEpisodes();
    sonarr.releases.set('sonarr:episode:101', [release('old', { sizeBytes: GB })]);
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
    await h.ticks(5);
    expect(sonarr.searches()).toEqual(['sonarr:season:1:1', 'sonarr:episode:101', 'sonarr:episode:102']);

    h.clock.set(daysAfter(30));
    await h.ticks(4);
    expect(sonarr.searches()).toHaveLength(3); // not stale yet

    h.clock.set(daysAfter(66));
    sonarr.releases.set('sonarr:episode:101', [release('new', { sizeBytes: GB })]);
    await h.scanner.rescan('sonarr:season:1:1'); // the season is scanned again first: the episode candidates stay
    expect(h.candidates('sonarr:episode:101')).toEqual(['old']);
    h.clock.advance(10);
    await h.ticks(4);
    expect(sonarr.searches().slice(3)).toEqual(['sonarr:season:1:1', 'sonarr:episode:101', 'sonarr:episode:102']);
    expect(h.candidates('sonarr:episode:101')).toEqual(['new']);
  });

  it('puts pending episodes before stale scanned ones', async () => {
    const sonarr = withEpisodes();
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
    await h.ticks(5);
    h.db.prepare("UPDATE titles SET last_scanned_at = ? WHERE key = 'sonarr:episode:101'").run(daysAfter(-70));
    h.db.prepare("UPDATE titles SET scan_status = 'pending' WHERE key = 'sonarr:episode:102'").run();
    h.clock.set(NEXT_NIGHT);
    await h.ticks(1);
    expect(sonarr.searches().at(-1)).toBe('sonarr:episode:102');
  });

  it('does not search stale scanned episodes while packs-only is on', async () => {
    const sonarr = withEpisodes();
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
    await h.ticks(5);
    updateSettings(h.db, { seasonPacksOnly: true });
    h.db.prepare("UPDATE titles SET last_scanned_at = ?, last_batch_key = NULL WHERE key LIKE 'sonarr:episode:%'").run(daysAfter(-70));
    const before = sonarr.searches().length;
    h.clock.set(NEXT_NIGHT);
    await h.ticks(1);
    expect(sonarr.searches().slice(before).every((k) => !k.startsWith('sonarr:episode:'))).toBe(true);
  });

  it('pauses on a run of failed episode lookups', async () => {
    const sonarr = fakeConnector('sonarr', [seasonUnit(1, 1), seasonUnit(2, 1)]);
    sonarr.episodes.set('sonarr:season:1:1', unavailable());
    sonarr.episodes.set('sonarr:season:2:1', unavailable());
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false, maxConsecutiveErrors: 2 });
    await h.ticks(5);
    expect(h.progress().state).toMatchObject({ kind: 'paused', reason: 'errors' });
    expect(h.batch()).toMatchObject({ errors: 2, consecutive_errors: 2 });
  });

  it('under packs-only, the next scan of a season removes its episode rows, except the ones under replacement', async () => {
    const sonarr = withEpisodes();
    const h = harness([sonarr], NIGHT, { seasonPacksOnly: false });
    await h.ticks(1);
    expect(episodeRows(h.db)).toHaveLength(2);
    h.db.prepare("INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES ('sonarr:episode:101', 'sonarr', '{}', 'downloading', 'x', 'x')").run();
    updateSettings(h.db, { seasonPacksOnly: true });
    await h.scanner.rescan('sonarr:season:1:1');
    expect(episodeRows(h.db)).toEqual(['sonarr:episode:101']);
  });
});

function daysAfter(days: number): string {
  return new Date(Date.parse(NIGHT) + days * 86_400_000).toISOString();
}
