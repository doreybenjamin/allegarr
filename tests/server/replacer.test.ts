import { describe, expect, it, vi } from 'vitest';
import { ArrError } from '../../src/server/arr/http.js';
import type { LibraryUnit, QueueEntry } from '../../src/server/arr/types.js';
import { hasActiveReplacement, isReplacementRunning, listReplacements } from '../../src/server/replacer/replacer.js';
import { updateSettings } from '../../src/server/settings.js';
import { GB, movieUnit, release, seasonUnit } from './scanner/helpers.js';
import { baseUnit, harness, KEY, MINUTE, newFile, ok, outage, received, REFUSAL } from './replacer-harness.js';

describe('download progress', () => {
  it('keeps the latest progress of the download and shows it while downloading', async () => {
    const h = harness();
    await h.started({ sizeBytes: 8 * GB, sizeLeftBytes: 6 * GB });
    await h.r.tick();
    expect(listReplacements(h.db, 10)[0]).toMatchObject({ state: 'downloading', progress: 0.25 });
    h.state.queue = [{ ...h.state.queue[0]!, sizeLeftBytes: 2 * GB }];
    await h.r.tick();
    expect(listReplacements(h.db, 10)[0]).toMatchObject({ state: 'downloading', progress: 0.75 });
  });

  it('gives no progress when the service does not say, and none once the download is over', async () => {
    const h = harness();
    const id = await h.started();
    await h.r.tick();
    expect(listReplacements(h.db, 10)[0]!.progress).toBeNull();
    h.db.prepare("UPDATE replacements SET progress = 0.5, state = 'importing' WHERE id = ?").run(id);
    expect(listReplacements(h.db, 10)[0]!.progress).toBeNull();
  });

  it('never goes out of 0 to 1, whatever the service sends', async () => {
    const h = harness();
    await h.started({ sizeBytes: 8 * GB, sizeLeftBytes: 9 * GB });
    await h.r.tick();
    expect(listReplacements(h.db, 10)[0]!.progress).toBe(0);
  });
});

describe('start', () => {
  it('refuses an unknown candidate', async () => {
    const h = harness();
    await expect(h.r.start(999, ok)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(h.order).toEqual([]);
  });

  it('refuses a lower score without confirmation, before any network call', async () => {
    const h = harness();
    const lowerId = h.addCandidate(KEY, { guid: 'low', score: 50, lower: true });
    await expect(h.r.start(lowerId, ok)).rejects.toMatchObject({ code: 'CONFIRM_REQUIRED' });
    expect(h.order).toEqual([]);
    expect(h.rows()).toEqual([]);
  });

  it('accepts a lower score with confirmation', async () => {
    const h = harness();
    const lowerId = h.addCandidate(KEY, { guid: 'low', score: 50, lower: true });
    h.state.releases = [release('low', { score: 50, sizeBytes: 4 * GB })];
    await h.r.start(lowerId, { confirmLowerScore: true });
    expect(h.fake.grab).toHaveBeenCalledTimes(1);
  });

  it('asks again when the fresh search lowers the score under the current one', async () => {
    const h = harness();
    h.state.releases = [release('g1', { score: 100, sizeBytes: 4 * GB })];
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'CONFIRM_REQUIRED' });
    expect(h.fake.grab).not.toHaveBeenCalled();
    expect(h.candidate(h.candidateId)).toMatchObject({ lower_score: 1, score: 100 });
    expect(hasActiveReplacement(h.db, KEY)).toBe(false);
  });

  it('searches again, then grabs with the fresh indexer, and audits', async () => {
    const h = harness();
    const { replacementId } = await h.r.start(h.candidateId, ok);
    expect(h.order).toEqual(['getUnit', 'search', 'queue', 'grab']);
    expect(h.fake.grab).toHaveBeenCalledWith({ guid: 'g1', indexerId: 7 });
    expect(h.row(replacementId)).toMatchObject({ state: 'downloading', title_key: KEY, indexer: 'Indexer', old_size_bytes: 10 * GB, announced_score: 150, min_score: 150 });
    expect(h.auditEvents()).toEqual([{ event: 'replacement_started', details: { titleKey: KEY, indexer: 'Indexer' } }]);
  });

  it('stops with RELEASE_GONE and removes the candidate when the release vanished', async () => {
    const h = harness();
    h.state.releases = [release('other', { score: 150 })];
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'RELEASE_GONE' });
    expect(h.fake.grab).not.toHaveBeenCalled();
    expect(h.db.prepare("SELECT guid FROM candidates WHERE title_key = ?").all(KEY)).toEqual([{ guid: 'other' }]);
    expect(h.rows()).toEqual([]);
  });

  it('stops with RELEASE_GONE when the same release is now refused for another reason', async () => {
    const h = harness();
    h.state.releases = [release('g1', { score: 150, rejections: ['Raw Bluray/DVD release'] })];
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'RELEASE_GONE' });
    expect(h.fake.grab).not.toHaveBeenCalled();
    expect(h.candidate(h.candidateId)).toBeUndefined();
  });

  it('stops with RELEASE_GONE when the same release now has another size', async () => {
    const h = harness();
    h.state.releases = [release('g1', { score: 150, indexerId: 7, sizeBytes: 5 * GB })];
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'RELEASE_GONE' });
    expect(h.fake.grab).not.toHaveBeenCalled();
  });

  it('stops with RELEASE_GONE when the settings now exclude the release', async () => {
    const h = harness();
    updateSettings(h.db, { excludedTerms: ['g1'] });
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'RELEASE_GONE' });
    expect(h.fake.grab).not.toHaveBeenCalled();
    expect(h.candidate(h.candidateId)).toBeUndefined();
  });

  it('still grabs a release refused only as not an upgrade', async () => {
    const h = harness();
    h.state.releases = [release('g1', { score: 150, rejections: ['Existing file on disk has a equal or higher Custom Format score: 150'] })];
    await h.r.start(h.candidateId, ok);
    expect(h.fake.grab).toHaveBeenCalledTimes(1);
  });

  it('stops with RELEASE_GONE when a torrent has lost its seeders', async () => {
    const h = harness();
    h.state.releases = [release('g1', { score: 150, seeders: 0 })];
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'RELEASE_GONE' });
    expect(h.fake.grab).not.toHaveBeenCalled();
  });

  it('stops with FILE_CHANGED and recalculates the gain when the file changed', async () => {
    const h = harness();
    h.state.unit = baseUnit({ sizeBytes: 9 * GB, fileIds: [5], scoreMin: 100 });
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'FILE_CHANGED' });
    expect(h.fake.search).not.toHaveBeenCalled();
    expect(h.fake.grab).not.toHaveBeenCalled();
    expect(h.candidate(h.candidateId)).toMatchObject({ gain_bytes: 5 * GB, score_delta: 50, lower_score: 0 });
    expect(h.title()).toMatchObject({ size_bytes: 9 * GB, file_ids: '[5]', score_min: 100 });
    expect(h.rows()).toEqual([]);
    // The title now holds the new values: a second click goes through.
    await h.r.start(h.candidateId, ok);
    expect(h.fake.grab).toHaveBeenCalledTimes(1);
  });

  it('removes the candidate when the file change brings the gain under the minimum', async () => {
    const h = harness();
    h.state.unit = baseUnit({ sizeBytes: 6 * GB, fileIds: [5] }); // gain 2 GB, minimum 3 GB
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'FILE_CHANGED' });
    expect(h.candidate(h.candidateId)).toBeUndefined();
  });

  it('detects a change of file with the same size', async () => {
    const h = harness();
    h.state.unit = baseUnit({ fileIds: [9] });
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'FILE_CHANGED' });
  });

  it('stops with NOT_FOUND and removes the title when it left the library', async () => {
    const h = harness();
    h.state.unit = null;
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(h.fake.grab).not.toHaveBeenCalled();
    expect(h.title()).toBeUndefined();
    expect(h.candidate(h.candidateId)).toBeUndefined();
    expect(h.rows()).toEqual([]);
  });

  it('removes the episode rows with a season that left the library', async () => {
    const season = seasonUnit(1, 1, { fileIds: [1], scoreMin: 150 });
    const h = harness(season);
    h.db.prepare("INSERT INTO titles (key, service, ref, title) VALUES ('sonarr:episode:7', 'sonarr', ?, 'e')").run(JSON.stringify({ kind: 'episode', seriesId: 1, seasonNumber: 1, episodeId: 7 }));
    h.db.prepare("INSERT INTO titles (key, service, ref, title) VALUES ('sonarr:episode:8', 'sonarr', ?, 'e')").run(JSON.stringify({ kind: 'episode', seriesId: 1, seasonNumber: 2, episodeId: 8 }));
    h.state.unit = null;
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(h.title('sonarr:episode:7')).toBeUndefined();
    expect(h.title('sonarr:episode:8')).toBeDefined();
  });

  it('allows only one replacement per title, before any second network call', async () => {
    const h = harness();
    const [a, b] = await Promise.allSettled([h.r.start(h.candidateId, ok), h.r.start(h.candidateId, ok)]);
    expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected']);
    expect((a.status === 'rejected' ? a : (b as PromiseRejectedResult)).reason).toMatchObject({ code: 'ALREADY_RUNNING' });
    expect(h.fake.grab).toHaveBeenCalledTimes(1);
    expect(h.fake.search).toHaveBeenCalledTimes(1);
  });

  it('refuses a season while one of its episodes is under replacement, and the reverse', async () => {
    const season = seasonUnit(1, 1, { fileIds: [1], scoreMin: 150 });
    const h = harness(season);
    const episode: LibraryUnit = { ...season, key: 'sonarr:episode:7', ref: { kind: 'episode', seriesId: 1, seasonNumber: 1, episodeId: 7 } };
    h.addTitle(episode);
    const episodeCandidate = h.addCandidate(episode.key);

    h.state.unit = episode;
    await h.r.start(episodeCandidate, ok);
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'ALREADY_RUNNING' });
    expect(h.fake.grab).toHaveBeenCalledTimes(1);

    h.db.prepare("UPDATE replacements SET state = 'failed'").run();
    h.state.unit = season;
    await h.r.start(h.candidateId, ok);
    await expect(h.r.start(episodeCandidate, ok)).rejects.toMatchObject({ code: 'ALREADY_RUNNING' });
    expect(hasActiveReplacement(h.db, episode.key)).toBe(true);
  });

  it('frees the title when a failure happens before the grab', async () => {
    const h = harness();
    h.fake.search.mockRejectedValueOnce(outage());
    await expect(h.r.start(h.candidateId, ok)).rejects.toBeInstanceOf(ArrError);
    expect(h.fake.grab).not.toHaveBeenCalled();
    expect(h.rows()).toEqual([]);
    expect(hasActiveReplacement(h.db, KEY)).toBe(false);
  });

  it('keeps a failed line and frees the title when the service refuses the grab', async () => {
    const h = harness();
    h.fake.grab.mockRejectedValueOnce(new ArrError('http', 'Unexpected response (HTTP 400)', 400));
    await expect(h.r.start(h.candidateId, ok)).rejects.toBeInstanceOf(ArrError);
    expect(h.rows()).toHaveLength(1);
    expect(h.rows()[0]!.state).toBe('failed');
    expect(h.rows()[0]!.error).toContain('HTTP 400');
    expect(h.rows()[0]!.error).not.toContain('start');
    expect(hasActiveReplacement(h.db, KEY)).toBe(false);
    // The journal says it failed and for which title, never why: the reason is the service's own text.
    expect(h.auditEvents()).toEqual([{ event: 'replacement_failed', details: { titleKey: KEY } }]);
  });

  it('reports the title as running while it starts', async () => {
    const h = harness();
    let during = false;
    h.fake.getUnit.mockImplementationOnce(async () => {
      during = hasActiveReplacement(h.db, KEY) && isReplacementRunning(h.db, 'radarr');
      return h.state.unit;
    });
    await h.r.start(h.candidateId, ok);
    expect(during).toBe(true);
  });

  it('removes a line left starting before any grab by a stopped process', async () => {
    const h = harness();
    h.db.prepare("INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES (?, 'radarr', '{}', 'starting', 'x', 'x')").run(KEY);
    h.make();
    expect(h.rows()).toEqual([]);
    expect(hasActiveReplacement(h.db, KEY)).toBe(false);
  });

  it('follows a line left starting around the grab by a stopped process: the 15 minute rule settles it', async () => {
    const h = harness();
    h.fake.grab.mockImplementationOnce(() => new Promise(() => undefined)); // The process stops here.
    void h.r.start(h.candidateId, ok);
    await vi.waitFor(() => expect(h.fake.grab).toHaveBeenCalled());
    const r2 = h.make();
    const id = h.rows()[0]!.id as number;
    expect(h.row(id)).toMatchObject({ state: 'downloading' });
    expect(h.row(id).grabbed_at).not.toBeNull();
    await expect(r2.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'ALREADY_RUNNING' });
    h.advance(16 * MINUTE);
    await r2.tick();
    expect(h.row(id).state).toBe('failed');
    expect(h.fake.grab).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a timeout', () => new ArrError('timeout', 'Request timed out')],
    ['an unreachable service', () => outage()],
    ['a server error', () => new ArrError('http', 'Unexpected response (HTTP 502)', 502)],
    ['a response without status', () => new ArrError('http', 'Unexpected response')],
  ])('after %s on the grab, follows the line and a second click never grabs again', async (_label, error) => {
    const h = harness();
    h.fake.grab.mockRejectedValueOnce(error());
    const { replacementId: id } = await h.r.start(h.candidateId, ok);
    expect(h.row(id).state).toBe('downloading');
    expect(h.row(id).grabbed_at).not.toBeNull();
    expect(h.auditEvents().map((a) => a.event)).toEqual(['replacement_started']);
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'ALREADY_RUNNING' });
    expect(h.fake.grab).toHaveBeenCalledTimes(1);

    h.state.queue = [{ downloadId: 'dl1', state: 'downloading', message: null, refKey: KEY }];
    await h.r.tick();
    expect(h.row(id).download_id).toBe('dl1');
  });
});

describe('finding the download', () => {
  it('never follows a download that was already there before the grab', async () => {
    const h = harness();
    h.state.queue = [{ downloadId: 'old', state: 'importBlocked', message: REFUSAL, refKey: KEY }];
    const { replacementId } = await h.r.start(h.candidateId, ok);
    await h.r.tick();
    expect(h.fake.inspectDownload).not.toHaveBeenCalled();
    expect(h.row(replacementId).download_id).toBeNull();

    h.state.queue.push({ downloadId: 'new', state: 'downloading', message: null, refKey: KEY });
    await h.r.tick();
    expect(h.row(replacementId).download_id).toBe('new');
  });

  it('never matches an entry of another title or without a title', async () => {
    const h = harness();
    const { replacementId } = await h.r.start(h.candidateId, ok);
    h.state.queue = [
      { downloadId: 'a', state: 'downloading', message: null, refKey: null },
      { downloadId: 'b', state: 'downloading', message: null, refKey: 'radarr:movie:2' },
    ];
    await h.r.tick();
    expect(h.row(replacementId).download_id).toBeNull();
  });

  it('follows by download id once found, whatever the title says afterwards', async () => {
    const h = harness();
    const id = await h.started();
    await h.r.tick();
    h.state.queue = [{ downloadId: 'dl1', state: 'importing', message: null, refKey: null }];
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'importing', download_id: 'dl1' });
  });

  it('waits 15 minutes for the download to appear', async () => {
    const h = harness();
    const { replacementId } = await h.r.start(h.candidateId, ok);
    h.fake.getUnit.mockClear();
    h.advance(14 * MINUTE);
    await h.r.tick();
    expect(h.row(replacementId).state).toBe('downloading');
    expect(h.fake.getUnit).not.toHaveBeenCalled();
  });

  it('fails after 15 minutes without appearing when the file did not change', async () => {
    const h = harness();
    const { replacementId } = await h.r.start(h.candidateId, ok);
    h.advance(16 * MINUTE);
    await h.r.tick();
    expect(h.row(replacementId).state).toBe('failed');
    expect(h.row(replacementId).error).toMatch(/file/);
    expect(hasActiveReplacement(h.db, KEY)).toBe(false);
  });

  it('never claims the old file is untouched when the title has no file left', async () => {
    const h = harness();
    const { replacementId } = await h.r.start(h.candidateId, ok);
    h.advance(16 * MINUTE);
    h.state.unit = null;
    await h.r.tick();
    expect(h.row(replacementId).state).toBe('failed');
    expect(h.row(replacementId).error).not.toContain('touched');
    expect(h.row(replacementId).error).toContain('check the title');
  });

  it('finishes as replaced after 15 minutes when the service imported at once', async () => {
    const h = harness();
    const { replacementId } = await h.r.start(h.candidateId, ok);
    h.advance(16 * MINUTE);
    h.state.unit = newFile();
    await h.r.tick();
    expect(h.row(replacementId).state).toBe('replaced');
  });
});

describe('following the download', () => {
  it('does not touch anything while downloading', async () => {
    const h = harness();
    const id = await h.started();
    for (const state of ['downloading', 'other', 'importPending', 'downloading', 'other'] as const) {
      h.state.queue[0]!.state = state;
      await h.r.tick();
      expect(h.row(id).state).toBe('downloading');
    }
    expect(h.fake.inspectDownload).not.toHaveBeenCalled();
    expect(h.fake.forceImport).not.toHaveBeenCalled();
  });

  it('shows importing when the service imports', async () => {
    const h = harness();
    const id = await h.started({ state: 'importing' });
    await h.r.tick();
    expect(h.row(id).state).toBe('importing');
    expect(h.fake.forceImport).not.toHaveBeenCalled();
  });

  it('finishes as replaced with the gain when the service imports on its own', async () => {
    const h = harness();
    const id = await h.started();
    await h.r.tick();
    h.state.queue = [];
    h.state.unit = newFile();
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'replaced', old_size_bytes: 10 * GB, new_size_bytes: 4 * GB, gain_bytes: 6 * GB });
    expect(h.title()).toMatchObject({ size_bytes: 4 * GB, file_ids: '[2]', score_min: 125, score_max: 125 });
    expect(h.candidate(h.candidateId)).toBeUndefined();
    expect(h.auditEvents().at(-1)).toEqual({ event: 'replacement_done', details: { titleKey: KEY, oldSizeBytes: 10 * GB, newSizeBytes: 4 * GB } });
    expect(hasActiveReplacement(h.db, KEY)).toBe(false);
  });

  describe('a release heavier than the current file (films by weight)', () => {
    const heavy = () => {
      const h = harness();
      h.state.releases = [release('g1', { score: 150, indexerId: 7, sizeBytes: 12 * GB })];
      // The scan stored the size it found.
      h.db.prepare('UPDATE candidates SET size_bytes = ? WHERE id = ?').run(12 * GB, h.candidateId);
      return h;
    };

    it('finishes as replaced with a negative gain when the new file matches the announced size', async () => {
      const h = heavy();
      const id = await h.started();
      await h.r.tick();
      h.state.queue = [];
      h.state.unit = newFile({ sizeBytes: 12 * GB });
      await h.r.tick();
      expect(h.row(id)).toMatchObject({ state: 'replaced', old_size_bytes: 10 * GB, new_size_bytes: 12 * GB, gain_bytes: -2 * GB });
    });

    it('still fails when the new file is far from the announced size', async () => {
      const h = heavy();
      const id = await h.started();
      await h.r.tick();
      h.state.queue = [];
      h.state.unit = newFile({ sizeBytes: 20 * GB });
      await h.r.tick();
      expect(h.row(id).state).toBe('failed');
    });

    it('keeps requiring a lighter file for a release that was lighter when the click was made', async () => {
      const h = harness();
      const id = await h.started();
      await h.r.tick();
      h.state.queue = [];
      h.state.unit = newFile({ sizeBytes: 12 * GB });
      await h.r.tick();
      expect(h.row(id).state).toBe('failed');
    });

    it('forces a blocked import without asking when the received file is heavier but keeps its promise', async () => {
      const h = heavy();
      h.state.files = [received({ sizeBytes: 12 * GB, score: 150, rejections: [REFUSAL] })];
      const id = await h.started({ state: 'importBlocked', message: REFUSAL });
      await h.r.tick();
      expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
      expect(h.row(id).state).toBe('forcing_import');
    });
  });

  it('fails with the reason when the torrent is removed, once it has been missing for 15 minutes', async () => {
    const h = harness();
    const id = await h.started();
    await h.r.tick();
    h.state.queue = [];
    await h.r.tick();
    expect(h.row(id).state).toBe('downloading');
    expect(h.row(id).missing_since).not.toBeNull();
    h.advance(14 * MINUTE);
    await h.r.tick();
    expect(h.row(id).state).toBe('downloading');
    h.advance(2 * MINUTE);
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'failed', error: 'The download disappeared from the queue.' });
    expect(hasActiveReplacement(h.db, KEY)).toBe(false);
  });

  it('survives a queue that reads empty for a moment, and starts counting again', async () => {
    const h = harness();
    const id = await h.started();
    await h.r.tick();
    const entry = h.state.queue;
    h.state.queue = [];
    await h.r.tick();
    h.advance(14 * MINUTE);
    h.state.queue = entry;
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'downloading', missing_since: null });
    h.state.queue = [];
    h.advance(14 * MINUTE);
    await h.r.tick();
    h.advance(14 * MINUTE);
    await h.r.tick();
    expect(h.row(id).state).toBe('downloading');
  });

  it('accepts no file while the entry is briefly missing, then replaced as soon as the file changes', async () => {
    const h = harness();
    const id = await h.started({ state: 'importing' });
    await h.r.tick();
    h.state.queue = [];
    h.state.unit = null;
    await h.r.tick();
    h.advance(7 * MINUTE);
    await h.r.tick();
    expect(h.row(id).state).toBe('importing');
    h.state.unit = newFile();
    await h.r.tick();
    expect(h.row(id).state).toBe('replaced');
  });

  it('waits up to 6 hours when the entry is gone and the title has no file, then says so', async () => {
    const h = harness();
    const id = await h.started();
    await h.r.tick();
    h.state.queue = [];
    h.state.unit = null;
    await h.r.tick();
    // The service may be importing: the old file goes first, the new one comes minutes later.
    h.advance(16 * MINUTE);
    await h.r.tick();
    expect(h.row(id).state).toBe('downloading');
    h.advance(6 * 60 * MINUTE);
    await h.r.tick();
    expect(h.row(id).state).toBe('failed');
    expect(h.row(id).error).toContain('no longer has a file');
    expect(h.row(id).error).toContain('check the title');
  });

  it('fails with the reason when the download fails', async () => {
    const h = harness();
    const id = await h.started({ state: 'failed', message: 'Tracker error' });
    await h.r.tick();
    expect(h.row(id).state).toBe('failed');
    expect(h.row(id).error).toContain('Tracker error');
    expect(h.fake.forceImport).not.toHaveBeenCalled();
  });

  it('keeps tracking through a temporary outage', async () => {
    const h = harness();
    const id = await h.started();
    h.fake.queue.mockRejectedValueOnce(outage());
    await h.r.tick();
    expect(h.row(id).state).toBe('downloading');
    h.state.queue[0]!.state = 'importing';
    await h.r.tick();
    expect(h.row(id).state).toBe('importing');
  });

  it('one failure never stops the others', async () => {
    const h = harness();
    const second = movieUnit(2, { fileIds: [2], scoreMin: 150 });
    h.addTitle(second);
    const secondCandidate = h.addCandidate(second.key);

    const a = (await h.r.start(h.candidateId, ok)).replacementId;
    h.state.unit = second;
    const b = (await h.r.start(secondCandidate, ok)).replacementId;
    h.state.queue = [
      { downloadId: 'dl1', state: 'importBlocked', message: REFUSAL, refKey: KEY },
      { downloadId: 'dl2', state: 'importing', message: null, refKey: second.key },
    ];
    h.fake.inspectDownload.mockRejectedValueOnce(new Error('unexpected'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await h.r.tick();
    log.mockRestore();
    expect(h.row(a).state).toBe('downloading');
    expect(h.row(b).state).toBe('importing');
  });

  it('resumes after a restart', async () => {
    const h = harness();
    const id = await h.started();
    await h.r.tick();
    h.state.queue[0]!.state = 'importBlocked';
    h.state.queue[0]!.message = REFUSAL;
    await h.make().tick();
    expect(h.row(id)).toMatchObject({ state: 'forcing_import', command_id: 42 });
    h.state.command = { status: 'completed', result: 'successful' };
    h.state.unit = newFile();
    await h.make().tick();
    expect(h.row(id).state).toBe('replaced');
  });

  it('never forces twice when ticks overlap on several lines', async () => {
    const h = harness();
    const second = movieUnit(2, { fileIds: [2], scoreMin: 150 });
    h.addTitle(second);
    const secondCandidate = h.addCandidate(second.key);
    await h.r.start(h.candidateId, ok);
    h.state.unit = second;
    await h.r.start(secondCandidate, ok);
    h.state.files = [received({ refKey: second.key })];
    const entries: QueueEntry[] = [
      { downloadId: 'dl1', state: 'downloading', message: null, messages: [], refKey: KEY, sizeBytes: null, sizeLeftBytes: null },
      { downloadId: 'dl2', state: 'importBlocked', message: REFUSAL, messages: [REFUSAL], refKey: second.key, sizeBytes: null, sizeLeftBytes: null },
    ];
    h.state.queue = entries;
    // The first tick is held on its queue read while the second finishes both lines.
    let release2: (q: QueueEntry[]) => void = () => undefined;
    h.fake.queue.mockImplementationOnce(() => new Promise<QueueEntry[]>((resolve) => (release2 = resolve)));
    const first = h.r.tick();
    await h.r.tick();
    release2(entries);
    await first;
    await h.r.tick();
    expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
    expect(h.auditEvents().filter((a) => a.event === 'forced_import')).toHaveLength(1);
  });

  it('skips a line that moved since the tick started', async () => {
    const h = harness();
    const second = movieUnit(2, { fileIds: [2], scoreMin: 150 });
    h.addTitle(second);
    const secondCandidate = h.addCandidate(second.key);
    const a = (await h.r.start(h.candidateId, ok)).replacementId;
    h.state.unit = second;
    const b = (await h.r.start(secondCandidate, ok)).replacementId;
    h.state.queue = [
      { downloadId: 'dl1', state: 'importBlocked', message: REFUSAL, refKey: KEY },
      { downloadId: 'dl2', state: 'importBlocked', message: REFUSAL, refKey: second.key },
    ];
    h.state.files = [received({ score: 10 })];
    h.fake.inspectDownload.mockImplementationOnce(async () => {
      h.db.prepare("UPDATE replacements SET state = 'abandoned' WHERE id = ?").run(b);
      return h.state.files;
    });
    await h.r.tick();
    expect(h.row(a).state).toBe('needs_confirmation');
    expect(h.row(b).state).toBe('abandoned');
    expect(h.fake.inspectDownload).toHaveBeenCalledTimes(1);
  });

  it('writes neither the title nor the audit when the line moved while finishing', async () => {
    const h = harness();
    const id = await h.started();
    await h.r.tick();
    h.state.queue = [];
    h.fake.getUnit.mockImplementationOnce(async () => {
      h.db.prepare("UPDATE replacements SET state = 'abandoned' WHERE id = ?").run(id);
      return newFile();
    });
    await h.r.tick();
    expect(h.row(id).state).toBe('abandoned');
    expect(h.title()).toMatchObject({ size_bytes: 10 * GB, file_ids: '[1]' });
    expect(h.candidate(h.candidateId)).toBeDefined();
    expect(h.auditEvents().map((a) => a.event)).toEqual(['replacement_started']);
  });

  it('does not run the same line twice when ticks overlap', async () => {
    const h = harness();
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await Promise.all([h.r.tick(), h.r.tick()]);
    expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
    expect(h.row(id).state).toBe('forcing_import');
  });
});

describe('blocked imports', () => {
  it('forces the import when blocked and the received file keeps its promise', async () => {
    const h = harness();
    h.state.files = [received({ score: 150, rejections: [REFUSAL] })];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(h.fake.inspectDownload).toHaveBeenCalledWith('dl1');
    expect(h.fake.forceImport).toHaveBeenCalledWith('dl1', h.state.files);
    expect(h.row(id)).toMatchObject({ state: 'forcing_import', command_id: 42, real_score: 150 });
  });

  it.each([
    'Not an upgrade for existing movie file(s)',
    'Not an upgrade for existing episode file(s)',
    'Not a Custom Format upgrade for existing episode file(s). New: [] (1) do not improve on Existing: [] (2)',
  ])('accepts the refusal %s', async (message) => {
    const h = harness();
    await h.started({ state: 'importBlocked', message });
    await h.r.tick();
    expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
  });

  it.each([
    'Sample',
    'No files found are eligible for import',
    'Maybe Not an upgrade for existing movie file(s)',
    `${REFUSAL} ; Sample`,
    `Sample ; ${REFUSAL}`,
    'not a custom format upgrade for existing movie file(s).',
    null,
  ])('does not force the import for any other block reason: %s', async (message) => {
    const h = harness();
    const id = await h.started({ state: 'importBlocked', message });
    await h.r.tick();
    expect(h.fake.inspectDownload).not.toHaveBeenCalled();
    expect(h.fake.forceImport).not.toHaveBeenCalled();
    expect(h.row(id).state).toBe('failed');
    // The sentence says what happened in French; the service's own words stay apart, for the detail.
    if (message) expect(h.row(id).service_message).toContain(message);
    expect(h.row(id).error).toContain('old file');
    expect(h.row(id).error).toContain('does not recognize');
    expect(hasActiveReplacement(h.db, KEY)).toBe(false);
  });

  it('takes paths out of a service message', async () => {
    const h = harness();
    const id = await h.started({ state: 'importBlocked', message: 'No files found are eligible for import in /data/My Movies/Colony (2026)/x.mkv' });
    await h.r.tick();
    expect(h.row(id).service_message).toContain('No files found are eligible for import in');
    for (const text of [h.row(id).error, h.row(id).service_message]) {
      expect(text).not.toContain('/data');
      expect(text).not.toContain('Colony');
    }
  });

  describe('when the service also says the episode file was already imported', () => {
    const ALREADY = 'Episode file already imported at 11/13/2026 2:45:32PM';
    const SEASON_REFUSAL = 'Not a Custom Format upgrade for existing episode file(s). New: [A] (185) do not improve on Existing: [B] (205)';

    it.each([
      ['in the queue', 'queue'],
      ['on the received file', 'file'],
    ])('asks the user instead of failing or forcing alone, %s', async (_label, where) => {
      const h = harness();
      h.state.files = [received({ score: 150, rejections: where === 'file' ? [SEASON_REFUSAL, ALREADY] : [SEASON_REFUSAL] })];
      const id = await h.started({ state: 'importBlocked', message: `${SEASON_REFUSAL} ; ${ALREADY}`, messages: [SEASON_REFUSAL, ALREADY] });
      await h.r.tick();
      expect(h.fake.forceImport).not.toHaveBeenCalled();
      expect(h.row(id)).toMatchObject({ state: 'needs_confirmation', force_blocked: 0 });
      expect(h.row(id).error).toContain('already imported');
      expect(h.row(id).service_message).toContain(ALREADY);
      expect(hasActiveReplacement(h.db, KEY)).toBe(true);
    });

    it('forces the import only after the click of the user', async () => {
      const h = harness();
      h.state.files = [received({ score: 150, rejections: [SEASON_REFUSAL, ALREADY] })];
      const id = await h.started({ state: 'importBlocked', message: `${SEASON_REFUSAL} ; ${ALREADY}`, messages: [SEASON_REFUSAL, ALREADY] });
      await h.r.tick();
      await h.r.forceAfterConfirmation(id);
      expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
      expect(h.row(id).state).toBe('forcing_import');
    });

    it('still fails on a message it does not know next to it', async () => {
      const h = harness();
      const id = await h.started({ state: 'importBlocked', message: `${ALREADY} ; Sample`, messages: [ALREADY, 'Sample'] });
      await h.r.tick();
      expect(h.row(id).state).toBe('failed');
      expect(h.fake.forceImport).not.toHaveBeenCalled();
    });
  });

  it('takes the whole path out, even with a semicolon in it', async () => {
    const h = harness();
    const id = await h.started({ state: 'importBlocked', message: null, messages: ['Bad file /data/a;b ; c/secret.mkv', 'Sample'] });
    await h.r.tick();
    expect(h.row(id).state).toBe('failed');
    expect(h.row(id).error).not.toContain('secret');
    expect(h.row(id).service_message).not.toContain('secret');
    expect(h.row(id).service_message).toContain('Sample');
  });

  it('judges every message uncut, however long they are together', async () => {
    const h = harness();
    const messages = Array.from({ length: 20 }, (_, i) => `${REFUSAL} ${i}`);
    const cut = messages.join(' ; ').slice(0, 500);
    const good = await h.started({ state: 'importBlocked', message: cut, messages });
    await h.r.tick();
    expect(h.row(good).state).toBe('forcing_import');

    const other = harness();
    const bad = await other.started({ state: 'importBlocked', message: cut, messages: [...messages, 'Sample'] });
    await other.r.tick();
    expect(other.row(bad).state).toBe('failed');
    expect(other.fake.forceImport).not.toHaveBeenCalled();
    expect(other.row(bad).service_message.length).toBeLessThanOrEqual(500);
  });

  it('keeps only the file name, whatever the service sends as name', async () => {
    const h = harness();
    h.state.files = [received({ name: '/data/secret/Colony.mkv', score: 125 }), received({ name: 'C:\\data\\secret\\b.mkv', sizeBytes: 0, score: 125 })];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(JSON.parse(h.row(id).received_files).map((f: { name: string }) => f.name)).toEqual(['b.mkv', 'Colony.mkv']);
  });

  describe('a download that may not be ours', () => {
    const stopped = async (h: ReturnType<typeof harness>, id: number) => {
      await h.r.tick();
      expect(h.fake.forceImport).not.toHaveBeenCalled();
      expect(h.row(id).state).toBe('needs_confirmation');
      return h.row(id).error as string;
    };

    it('stops when more than one new entry appears for the title', async () => {
      const h = harness();
      const id = await h.started();
      h.state.queue.push({ downloadId: 'dl2', state: 'downloading', message: null, refKey: KEY });
      await h.r.tick();
      expect(h.row(id).download_id).toBe('dl1');
      h.state.queue = [{ downloadId: 'dl1', state: 'importBlocked', message: REFUSAL, refKey: KEY }];
      expect(await stopped(h, id)).toContain('Several');
    });

    it('stops when the received total is not lighter than the current file', async () => {
      const h = harness();
      h.state.releases = [release('g1', { score: 150, sizeBytes: 10 * GB })];
      h.db.prepare('UPDATE candidates SET size_bytes = ? WHERE id = ?').run(10 * GB, h.candidateId);
      h.state.files = [received({ sizeBytes: 10 * GB })];
      const id = await h.started({ state: 'importBlocked', message: REFUSAL });
      expect(await stopped(h, id)).toContain('not lighter');
    });

    it.each([3.5, 4.5])('stops when the received total of %d GB is more than 10 percent away from the 4 GB announced', async (gb) => {
      const h = harness();
      h.state.files = [received({ sizeBytes: gb * GB })];
      const id = await h.started({ state: 'importBlocked', message: REFUSAL });
      expect(await stopped(h, id)).toContain('size');
    });

    it('never sums two candidate files for a film: one file only is imported', async () => {
      const h = harness();
      h.state.files = [received({ sizeBytes: 2.1 * GB }), received({ name: 'b.mkv', sizeBytes: 2.2 * GB })];
      expect(await stopped(h, await h.started({ state: 'importBlocked', message: REFUSAL }))).toContain('Several received files');
    });

    it('counts all the files of a season in the total, and accepts a gap within the limit', async () => {
      const season = seasonUnit(1, 1, { fileIds: [1], scoreMin: 150, scoreMax: 150, profile: { upgradeAllowed: true, cutoffFormatScore: 200, minFormatScore: 150 } });
      const h = harness(season);
      h.state.files = [received({ sizeBytes: 2.1 * GB, refKey: season.key, episodeIds: [1] }), received({ name: 'b.mkv', sizeBytes: 2.2 * GB, refKey: season.key, episodeIds: [2] })];
      const id = await h.started({ state: 'importBlocked', message: REFUSAL });
      await h.r.tick();
      expect(h.row(id).state).toBe('forcing_import');
    });

    it('stops when the title shows another file than at the start, and the user can still force', async () => {
      const h = harness();
      const id = await h.started({ state: 'importBlocked', message: REFUSAL });
      h.state.unit = baseUnit({ sizeBytes: 9 * GB, fileIds: [5] });
      expect(await stopped(h, id)).toContain('no longer the one from when the replacement started');
      // From now on, the current file is the one to compare with.
      expect(h.row(id)).toMatchObject({ old_file_ids: '[5]', old_size_bytes: 9 * GB });
      await h.r.forceAfterConfirmation(id);
      expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
      await h.r.tick();
      expect(h.row(id).state).toBe('forcing_import');
    });

    it('stops when the title has no file any more', async () => {
      const h = harness();
      const id = await h.started({ state: 'importBlocked', message: REFUSAL });
      h.state.unit = null;
      expect(await stopped(h, id)).toContain('no longer the one from when the replacement started');
    });
  });

  it('stops in needs_confirmation when the received file scores lower than announced', async () => {
    const h = harness();
    h.state.files = [received({ score: 125 })];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(h.fake.forceImport).not.toHaveBeenCalled();
    expect(h.row(id)).toMatchObject({ state: 'needs_confirmation', announced_score: 150, real_score: 125, min_score: 150, service_message: REFUSAL });
    expect(JSON.parse(h.row(id).received_files)).toEqual([{ name: 'Colony.mkv', sizeBytes: 4 * GB, score: 125, excludedReason: null }]);
    expect(h.row(id).error).toMatch(/score/);
    expect(hasActiveReplacement(h.db, KEY)).toBe(true);
    await expect(h.r.start(h.addCandidate(KEY, { guid: 'g2' }), ok)).rejects.toMatchObject({ code: 'ALREADY_RUNNING' });
  });

  it('stops in needs_confirmation under the minimum of the profile, even above the announced score', async () => {
    const h = harness();
    h.state.files = [received({ score: 160 })];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    h.db.prepare('UPDATE replacements SET min_score = 200').run();
    await h.r.tick();
    expect(h.fake.forceImport).not.toHaveBeenCalled();
    expect(h.row(id).state).toBe('needs_confirmation');
  });

  it('takes the lowest score of the files', async () => {
    const season = seasonUnit(1, 1, { fileIds: [1], scoreMin: 150, scoreMax: 150, profile: { upgradeAllowed: true, cutoffFormatScore: 200, minFormatScore: 150 } });
    const h = harness(season);
    h.state.files = [received({ score: 300, sizeBytes: 2 * GB, refKey: season.key, episodeIds: [1] }), received({ name: 'b.mkv', score: 149, sizeBytes: 2 * GB, refKey: season.key, episodeIds: [2] })];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(h.fake.forceImport).not.toHaveBeenCalled();
    expect(h.row(id)).toMatchObject({ state: 'needs_confirmation', real_score: 149 });
  });

  it.each([
    ['without a title', null],
    ['of another title', 'radarr:movie:2'],
  ])('stops on a file %s and never imports it, even after confirmation', async (_label, refKey) => {
    const h = harness();
    h.state.files = [received(), received({ name: 'other.mkv', refKey })];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(h.row(id).state).toBe('needs_confirmation');
    expect(h.row(id).error).toMatch(/this title/);
    await expect(h.r.forceAfterConfirmation(id)).rejects.toMatchObject({ code: 'CANNOT_FORCE' });
    expect(h.fake.forceImport).not.toHaveBeenCalled();
    expect(h.row(id).state).toBe('needs_confirmation');
    h.r.abandon(id);
    expect(h.row(id).state).toBe('abandoned');
  });

  it('stops when the service lists no file', async () => {
    const h = harness();
    h.state.files = [];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'needs_confirmation', real_score: null });
    expect(h.fake.forceImport).not.toHaveBeenCalled();
    await expect(h.r.forceAfterConfirmation(id)).rejects.toMatchObject({ code: 'CANNOT_FORCE' });
  });

  it('asks the user when a received file carries another refusal', async () => {
    const h = harness();
    h.state.files = [received({ rejections: [REFUSAL, 'Sample'] })];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(h.fake.forceImport).not.toHaveBeenCalled();
    expect(h.row(id).state).toBe('needs_confirmation');
    expect(h.row(id).error).toContain('Sample');
  });

  it('never stores what the service sent about the files beyond names, sizes and scores', async () => {
    const h = harness();
    h.state.files = [received({ score: 125 })];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(JSON.stringify(h.row(id))).not.toContain('/data/secret');
    expect(JSON.stringify(listReplacements(h.db, 10))).not.toContain('/data/secret');
  });

  it('keeps the state when the inspection hits an outage', async () => {
    const h = harness();
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    h.fake.inspectDownload.mockRejectedValueOnce(outage());
    await h.r.tick();
    expect(h.row(id).state).toBe('downloading');
    expect(h.fake.forceImport).not.toHaveBeenCalled();
  });

  it('writes the intent and the audit before the request', async () => {
    const h = harness();
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    let seen: Record<string, any> = {};
    let events: string[] = [];
    h.fake.forceImport.mockImplementationOnce(async () => {
      seen = { ...h.row(id) };
      events = h.auditEvents().map((a) => a.event);
      return { commandId: 42 };
    });
    await h.r.tick();
    expect(seen).toMatchObject({ state: 'forcing_import', command_id: null });
    expect(seen.forcing_at).not.toBeNull();
    expect(events).toContain('forced_import');
    expect(h.row(id)).toMatchObject({ state: 'forcing_import', command_id: 42 });
  });

  const refusedConnection = () => new ArrError('unreachable', 'Unreachable', undefined, true);
  const events = (h: ReturnType<typeof harness>) => h.auditEvents().map((a) => a.event);

  it.each([
    ['an HTTP 400', () => new ArrError('http', 'Unexpected response (HTTP 400)', 400)],
    ['a refused key', () => new ArrError('unauthorized', 'API key rejected', 401)],
  ])('stops for the user after %s: one request only, and the journal says it was refused', async (_label, error) => {
    const h = harness();
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    h.fake.forceImport.mockImplementation(async () => {
      throw error();
    });
    for (let i = 0; i < 4; i++) await h.r.tick();
    expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
    expect(h.row(id)).toMatchObject({ state: 'needs_confirmation', forcing_at: null, command_id: null, real_score: 150, service_message: REFUSAL });
    expect(h.row(id).error).toContain('refused');
    expect(JSON.parse(h.row(id).received_files)).toEqual([{ name: 'Colony.mkv', sizeBytes: 4 * GB, score: 150, excludedReason: null }]);
    expect(events(h)).toEqual(['replacement_started', 'forced_import', 'forced_import_refused']);

    // The user can still decide, and that goes through once it is accepted.
    h.fake.forceImport.mockResolvedValue({ commandId: 42 });
    await h.r.forceAfterConfirmation(id);
    expect(h.row(id)).toMatchObject({ state: 'forcing_import', command_id: 42 });
    expect(events(h)).toEqual(['replacement_started', 'forced_import', 'forced_import_refused', 'forced_import']);
  });

  it('retries a refused connection on later ticks, audits it once, and the journal holds no false force', async () => {
    const h = harness();
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    for (let i = 0; i < 3; i++) h.fake.forceImport.mockRejectedValueOnce(refusedConnection());
    for (let i = 0; i < 3; i++) {
      await h.r.tick();
      expect(h.fake.forceImport).toHaveBeenCalledTimes(i + 1);
      expect(h.row(id)).toMatchObject({ state: 'downloading', forcing_at: null, command_id: null });
      expect(events(h)).toEqual(['replacement_started', 'forced_import', 'forced_import_refused']);
    }
    await h.r.tick();
    expect(h.fake.forceImport).toHaveBeenCalledTimes(4);
    expect(h.row(id)).toMatchObject({ state: 'forcing_import', command_id: 42 });
    expect(events(h)).toEqual(['replacement_started', 'forced_import', 'forced_import_refused', 'forced_import']);
    await h.r.tick();
    expect(h.fake.forceImport).toHaveBeenCalledTimes(4);
  });

  it('journals the force when a retry after a refused connection may have gone through', async () => {
    const h = harness();
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    h.fake.forceImport.mockRejectedValueOnce(refusedConnection());
    await h.r.tick();
    h.fake.forceImport.mockRejectedValueOnce(new ArrError('timeout', 'Request timed out'));
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'forcing_import', command_id: null });
    expect(events(h)).toEqual(['replacement_started', 'forced_import', 'forced_import_refused', 'forced_import']);
  });

  it('stops for the user when a retry after a refused connection gets a 4xx, without a second refusal entry', async () => {
    const h = harness();
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    h.fake.forceImport.mockRejectedValueOnce(refusedConnection());
    await h.r.tick();
    h.fake.forceImport.mockRejectedValueOnce(new ArrError('http', 'Unexpected response (HTTP 400)', 400));
    await h.r.tick();
    expect(h.row(id).state).toBe('needs_confirmation');
    await h.r.tick();
    expect(h.fake.forceImport).toHaveBeenCalledTimes(2);
    expect(events(h)).toEqual(['replacement_started', 'forced_import', 'forced_import_refused']);
  });

  describe.each([
    ['a timeout', () => new ArrError('timeout', 'Request timed out')],
    ['a connection lost', () => outage()],
    ['a cut-off response', () => new ArrError('http', 'Unexpected response (HTTP 201)', 201)],
    ['a server error', () => new ArrError('http', 'Unexpected response (HTTP 500)', 500)],
    ['an unexpected error', () => new Error('unexpected')],
  ])('after %s on the import', (_label, error) => {
    async function unknown() {
      const h = harness();
      const id = await h.started({ state: 'importBlocked', message: REFUSAL });
      h.fake.forceImport.mockRejectedValueOnce(error());
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await h.r.tick();
      log.mockRestore();
      expect(h.row(id)).toMatchObject({ state: 'forcing_import', command_id: null });
      return { h, id };
    }

    it('never sends it again, and replaced as soon as the file changes', async () => {
      const { h, id } = await unknown();
      h.state.unit = null;
      await h.r.tick();
      await h.make().tick();
      expect(h.row(id).state).toBe('forcing_import');
      h.state.unit = newFile();
      await h.r.tick();
      expect(h.row(id).state).toBe('replaced');
      expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
      expect(h.fake.commandStatus).not.toHaveBeenCalled();
    });

    it('fails at the 6 hour limit with the warning', async () => {
      const { h, id } = await unknown();
      h.advance(6 * 60 * MINUTE + MINUTE);
      await h.r.tick();
      expect(h.row(id).state).toBe('failed');
      expect(h.row(id).error).toContain('old file');
      expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
    });
  });
});

describe('confirmation', () => {
  async function waitingForUser(h: ReturnType<typeof harness>) {
    h.state.files = [received({ score: 125 })];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    return id;
  }

  it('forces only after confirmation, re-inspecting first, and audits', async () => {
    const h = harness();
    const id = await waitingForUser(h);
    for (let i = 0; i < 3; i++) await h.r.tick();
    expect(h.fake.forceImport).not.toHaveBeenCalled();

    h.fake.inspectDownload.mockClear();
    await h.r.forceAfterConfirmation(id);
    expect(h.fake.inspectDownload).toHaveBeenCalledWith('dl1');
    expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
    expect(h.row(id)).toMatchObject({ state: 'forcing_import', command_id: 42 });
    expect(h.auditEvents().at(-1)).toMatchObject({ event: 'forced_import', details: { titleKey: KEY, confirmed: 1, announcedScore: 150, realScore: 125 } });
  });

  it('refuses a second call', async () => {
    const h = harness();
    const id = await waitingForUser(h);
    await h.r.forceAfterConfirmation(id);
    await expect(h.r.forceAfterConfirmation(id)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
  });

  it('refuses two simultaneous calls, and an abandon during a call', async () => {
    const h = harness();
    const id = await waitingForUser(h);
    const first = h.r.forceAfterConfirmation(id);
    await expect(h.r.forceAfterConfirmation(id)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(() => h.r.abandon(id)).toThrowError(expect.objectContaining({ code: 'INVALID_STATE' }));
    await first;
    expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
    expect(h.row(id).state).toBe('forcing_import');
  });

  it('refuses from any other state, and an unknown id', async () => {
    const h = harness();
    const id = await h.started();
    await expect(h.r.forceAfterConfirmation(id)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(() => h.r.abandon(id)).toThrowError(expect.objectContaining({ code: 'INVALID_STATE' }));
    await expect(h.r.forceAfterConfirmation(999)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(() => h.r.abandon(999)).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }));
    expect(h.fake.forceImport).not.toHaveBeenCalled();
  });

  it('asks again when the files changed since what the user saw', async () => {
    const h = harness();
    const id = await waitingForUser(h);
    h.state.files = [received({ score: 10 })];
    await expect(h.r.forceAfterConfirmation(id)).rejects.toMatchObject({ code: 'CONFIRM_REQUIRED' });
    expect(h.fake.forceImport).not.toHaveBeenCalled();
    expect(h.row(id)).toMatchObject({ state: 'needs_confirmation', real_score: 10 });
    await h.r.forceAfterConfirmation(id);
    expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
  });

  it('stays waiting, says why, and journals it when the service refuses the force', async () => {
    const h = harness();
    const id = await waitingForUser(h);
    h.fake.forceImport.mockRejectedValueOnce(new ArrError('http', 'Unexpected response (HTTP 400)', 400));
    await expect(h.r.forceAfterConfirmation(id)).rejects.toBeInstanceOf(ArrError);
    expect(h.row(id)).toMatchObject({ state: 'needs_confirmation', forcing_at: null });
    expect(h.row(id).error).toContain('refused');
    expect(h.auditEvents().slice(-2).map((a) => a.event)).toEqual(['forced_import', 'forced_import_refused']);
    expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
  });

  it('stays waiting with its reason when the connection is refused, and each click is journaled', async () => {
    const h = harness();
    const id = await waitingForUser(h);
    const reason = h.row(id).error;
    h.fake.forceImport.mockRejectedValueOnce(new ArrError('unreachable', 'Unreachable', undefined, true));
    await expect(h.r.forceAfterConfirmation(id)).rejects.toBeInstanceOf(ArrError);
    expect(h.row(id)).toMatchObject({ state: 'needs_confirmation', error: reason, forcing_at: null });
    await h.r.forceAfterConfirmation(id);
    expect(h.auditEvents().slice(-3).map((a) => a.event)).toEqual(['forced_import', 'forced_import_refused', 'forced_import']);
  });

  it('never sends a confirmed force again after a timeout', async () => {
    const h = harness();
    const id = await waitingForUser(h);
    h.fake.forceImport.mockRejectedValueOnce(new ArrError('timeout', 'Request timed out'));
    await h.r.forceAfterConfirmation(id);
    expect(h.row(id)).toMatchObject({ state: 'forcing_import', command_id: null });
    await expect(h.r.forceAfterConfirmation(id)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
  });

  it('asks again when the file of the title changed since what the user saw', async () => {
    const h = harness();
    const id = await waitingForUser(h);
    h.state.unit = baseUnit({ sizeBytes: 9 * GB, fileIds: [5] });
    await expect(h.r.forceAfterConfirmation(id)).rejects.toMatchObject({ code: 'CONFIRM_REQUIRED' });
    expect(h.fake.forceImport).not.toHaveBeenCalled();
    expect(h.row(id)).toMatchObject({ state: 'needs_confirmation', old_file_ids: '[5]', old_size_bytes: 9 * GB });
    expect(h.row(id).error).toContain('no longer the one from when the replacement started');
    await h.r.forceAfterConfirmation(id);
    expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
  });

  it('abandon keeps the old file and the queue, says where the download is, and frees the title', async () => {
    const h = harness();
    const id = await waitingForUser(h);
    const calls = h.order.length;
    h.r.abandon(id);
    expect(h.order.length).toBe(calls);
    expect(h.fake.forceImport).not.toHaveBeenCalled();
    expect(h.row(id).state).toBe('abandoned');
    expect(h.row(id).error).toContain('client');
    expect(h.row(id).error).toContain('Radarr');
    expect(h.auditEvents().at(-1)).toEqual({ event: 'replacement_abandoned', details: { titleKey: KEY } });
    expect(hasActiveReplacement(h.db, KEY)).toBe(false);
    expect(isReplacementRunning(h.db, 'radarr')).toBe(false);
    await expect(h.r.forceAfterConfirmation(id)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(() => h.r.abandon(id)).toThrowError(expect.objectContaining({ code: 'INVALID_STATE' }));
    await h.r.start(h.candidateId, ok);
    expect(hasActiveReplacement(h.db, KEY)).toBe(true);
  });
});

describe('forcing the import', () => {
  async function forcing(h: ReturnType<typeof harness>) {
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(h.row(id).state).toBe('forcing_import');
    return id;
  }

  it('reports importing while the manual import runs, and replaced only when the command succeeded', async () => {
    const h = harness();
    const id = await forcing(h);
    for (const status of ['queued', 'started']) {
      h.state.command = { status, result: null };
      h.state.unit = null; // No file during the import is normal.
      await h.r.tick();
      expect(h.row(id).state).toBe('forcing_import');
      expect(listReplacements(h.db, 10)[0]).toMatchObject({ state: 'importing' });
    }
    h.state.command = { status: 'completed', result: 'successful' };
    h.state.unit = newFile();
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'replaced', new_size_bytes: 4 * GB, gain_bytes: 6 * GB });
    expect(listReplacements(h.db, 10)[0]).toMatchObject({ state: 'replaced', gainBytes: 6 * GB });
  });

  it('never reads the queue while forcing: the entry leaving it means nothing', async () => {
    const h = harness();
    const id = await forcing(h);
    h.state.queue = [];
    await h.r.tick();
    expect(h.row(id).state).toBe('forcing_import');
  });

  it('waits for the new file when the command succeeded but the title does not show it yet', async () => {
    const h = harness();
    const id = await forcing(h);
    h.state.command = { status: 'completed', result: 'successful' };
    h.state.unit = null;
    await h.r.tick();
    expect(h.row(id).state).toBe('forcing_import');
    h.state.unit = baseUnit(); // Still the old file.
    await h.r.tick();
    expect(h.row(id).state).toBe('forcing_import');
    h.state.unit = newFile();
    await h.r.tick();
    expect(h.row(id).state).toBe('replaced');
  });

  it.each([
    [{ status: 'failed', result: 'unsuccessful' }],
    [{ status: 'aborted', result: null }],
    [{ status: 'completed', result: 'unsuccessful' }],
    [{ status: 'orphaned', result: null }],
  ])('fails with the reason when the import command ends with %j', async (command) => {
    const h = harness();
    const id = await forcing(h);
    h.state.command = command;
    await h.r.tick();
    expect(h.row(id).state).toBe('failed');
    expect(h.row(id).error).toContain('Radarr');
    expect(h.row(id).error).toContain('old file');
    expect(hasActiveReplacement(h.db, KEY)).toBe(false);
  });

  it('reads the file of the title when the command is gone after a restart, until the 6 hour limit', async () => {
    const h = harness();
    const id = await forcing(h);
    h.fake.commandStatus.mockRejectedValue(new ArrError('http', 'Unexpected response (HTTP 404)', 404));
    h.state.unit = null;
    await h.make().tick();
    expect(h.row(id).state).toBe('forcing_import');
    h.state.unit = newFile();
    await h.r.tick();
    expect(h.row(id).state).toBe('replaced');
  });

  it('fails with the warning at 6 hours when the command is gone and the file never changes', async () => {
    const h = harness();
    const id = await forcing(h);
    h.fake.commandStatus.mockRejectedValue(new ArrError('http', 'Unexpected response (HTTP 404)', 404));
    await h.r.tick();
    expect(h.row(id).state).toBe('forcing_import');
    h.advance(6 * 60 * MINUTE + MINUTE);
    await h.r.tick();
    expect(h.row(id).state).toBe('failed');
    expect(h.row(id).error).toContain('old file');
  });

  it('keeps the state through an outage or another HTTP error', async () => {
    const h = harness();
    const id = await forcing(h);
    h.fake.commandStatus.mockRejectedValueOnce(outage());
    await h.r.tick();
    expect(h.row(id).state).toBe('forcing_import');
    h.fake.commandStatus.mockRejectedValueOnce(new ArrError('http', 'Unexpected response (HTTP 500)', 500));
    await h.r.tick();
    expect(h.row(id).state).toBe('forcing_import');
    h.state.command = { status: 'completed', result: 'successful' };
    h.fake.getUnit.mockRejectedValueOnce(outage());
    await h.r.tick();
    expect(h.row(id).state).toBe('forcing_import');
    h.state.unit = newFile();
    await h.r.tick();
    expect(h.row(id).state).toBe('replaced');
  });
});

describe('hard timeouts', () => {
  it('fails a download running for more than 7 days', async () => {
    const h = harness();
    const id = await h.started();
    h.advance(7 * 24 * 60 * MINUTE - MINUTE);
    await h.r.tick();
    expect(h.row(id).state).toBe('downloading');
    h.advance(2 * MINUTE);
    await h.r.tick();
    expect(h.row(id).state).toBe('failed');
    expect(h.row(id).error).toMatch(/days/);
  });

  it('fails an import forced for more than 6 hours, with the warning', async () => {
    const h = harness();
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    h.advance(6 * 24 * 60 * MINUTE); // The long download does not count.
    await h.r.tick();
    h.advance(6 * 60 * MINUTE - MINUTE);
    await h.r.tick();
    expect(h.row(id).state).toBe('forcing_import');
    h.advance(2 * MINUTE);
    await h.r.tick();
    expect(h.row(id).state).toBe('failed');
    expect(h.row(id).error).toContain('old file');
  });

  it('ends a followed line whose start date is missing or unreadable, instead of following it forever', async () => {
    for (const grabbedAt of [null, 'not a date']) {
      const h = harness();
      const id = await h.started();
      // Only an old or damaged row can look like this: the date is what every limit counts from.
      h.db.prepare('UPDATE replacements SET grabbed_at = ? WHERE id = ?').run(grabbedAt, id);
      h.state.queue = [];
      await h.r.tick();
      expect(h.row(id).state, String(grabbedAt)).toBe('failed');
    }
  });

  it('a finished import wins over the timeout', async () => {
    const h = harness();
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    h.advance(7 * 60 * MINUTE);
    h.state.command = { status: 'completed', result: 'successful' };
    h.state.unit = newFile();
    await h.r.tick();
    expect(h.row(id).state).toBe('replaced');
  });

  it('never times out a line waiting for the user', async () => {
    const h = harness();
    h.state.files = [received({ score: 125 })];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    h.advance(30 * 24 * 60 * MINUTE);
    await h.r.tick();
    expect(h.row(id).state).toBe('needs_confirmation');
  });
});

describe('real scenario: Colony', () => {
  it('announced 150, received 125, minimum 150: confirmation, force, 7 minutes without a file, replaced', async () => {
    const h = harness(baseUnit({ sizeBytes: 10 * GB }));
    const { replacementId: id } = await h.r.start(h.candidateId, ok);
    h.state.queue = [{ downloadId: 'dl1', state: 'downloading', message: null, refKey: KEY }];
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'downloading', download_id: 'dl1' });

    h.advance(30 * MINUTE);
    h.state.files = [received({ score: 125, rejections: [REFUSAL] })];
    h.state.queue = [{ downloadId: 'dl1', state: 'importBlocked', message: REFUSAL, refKey: KEY }];
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'needs_confirmation', announced_score: 150, real_score: 125, min_score: 150, service_message: REFUSAL });
    expect(h.fake.forceImport).not.toHaveBeenCalled();
    expect(listReplacements(h.db, 10)[0]).toMatchObject({ state: 'needs_confirmation', announcedScore: 150, realScore: 125, minScore: 150, redownloadRisk: true, receivedFiles: [{ name: 'Colony.mkv', sizeBytes: 4 * GB, score: 125, excludedReason: null }] });

    await h.r.forceAfterConfirmation(id);
    expect(h.row(id).state).toBe('forcing_import');

    // Radarr removes the old file, then registers the new one 7 minutes later. The entry has left the queue.
    h.state.queue = [];
    h.state.unit = null;
    h.state.command = { status: 'started', result: null };
    for (let minute = 0; minute < 7; minute++) {
      await h.r.tick();
      expect(h.row(id).state).toBe('forcing_import');
      expect(listReplacements(h.db, 10)[0]!.state).toBe('importing');
      h.advance(MINUTE);
    }

    h.state.command = { status: 'completed', result: 'successful' };
    h.state.unit = newFile();
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'replaced', old_size_bytes: 10 * GB, new_size_bytes: 4 * GB, gain_bytes: 6 * GB, error: null });
    expect(h.title()).toMatchObject({ size_bytes: 4 * GB, score_min: 125 });
    expect(h.candidate(h.candidateId)).toBeUndefined();
    expect(h.auditEvents().map((a) => a.event)).toEqual(['replacement_started', 'forced_import', 'replacement_done']);
    expect(hasActiveReplacement(h.db, KEY)).toBe(false);
  });
});

describe('reads', () => {
  it('lists every replacement, latest first, forever, without what must stay inside', async () => {
    const h = harness();
    const first = await h.started();
    await h.r.tick();
    h.state.queue = [];
    await h.r.tick();
    h.advance(16 * MINUTE);
    await h.r.tick();
    expect(h.row(first).state).toBe('failed');
    h.state.queue = [];
    const second = (await h.r.start(h.candidateId, ok)).replacementId;

    const list = listReplacements(h.db, 10);
    expect(list.map((r) => r.id)).toEqual([second, first]);
    expect(list[1]).toMatchObject({ titleKey: KEY, title: 'Movie 1', service: 'radarr', state: 'failed', releaseTitle: 'Release g1', indexer: 'Indexer', oldSizeBytes: 10 * GB, reason: 'The download disappeared from the queue.' });
    expect(JSON.stringify(list)).not.toContain('guid');
    expect(h.row(first).candidate).not.toContain('guid');
    expect(listReplacements(h.db, 1)).toHaveLength(1);
  });

  it('isReplacementRunning looks at the service and the active states only', async () => {
    const h = harness();
    expect(isReplacementRunning(h.db, 'radarr')).toBe(false);
    const id = await h.started();
    expect(isReplacementRunning(h.db, 'radarr')).toBe(true);
    expect(isReplacementRunning(h.db, 'sonarr')).toBe(false);
    for (const state of ['importing', 'needs_confirmation', 'forcing_import', 'starting']) {
      h.db.prepare('UPDATE replacements SET state = ? WHERE id = ?').run(state, id);
      expect(isReplacementRunning(h.db, 'radarr')).toBe(true);
    }
    for (const state of ['replaced', 'failed', 'abandoned']) {
      h.db.prepare('UPDATE replacements SET state = ? WHERE id = ?').run(state, id);
      expect(isReplacementRunning(h.db, 'radarr')).toBe(false);
    }
  });
});
