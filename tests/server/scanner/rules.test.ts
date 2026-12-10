import { describe, expect, it } from 'vitest';
import { ArrError } from '../../../src/server/arr/http.js';
import { hasActiveReplacement } from '../../../src/server/replacer/replacer.js';
import { fakeConnector, seasonUnit } from './helpers.js';
import { harness, movies } from './harness.js';

describe('resume', () => {
  it('starts the count of consecutive errors again', async () => {
    const radarr = fakeConnector('radarr', movies(10, 9, 8, 7));
    for (let i = 1; i <= 4; i++) radarr.releases.set(`radarr:movie:${i}`, new ArrError('timeout', 'Request timed out'));
    const h = harness([radarr], undefined, { maxConsecutiveErrors: 2 });
    await h.ticks(3);
    expect(h.progress().state).toMatchObject({ kind: 'paused', reason: 'errors' });
    h.scanner.resume();
    expect(h.batch()).toMatchObject({ consecutive_errors: 0 });
    await h.ticks(1);
    // One more error alone does not pause again.
    expect(h.progress().state.kind).not.toBe('paused');
  });
});

describe('one rule for "under replacement"', () => {
  it('a season whose episode is under replacement is left alone by the scan and the rescan, even without the episode row', async () => {
    const sonarr = fakeConnector('sonarr', [seasonUnit(1, 1), seasonUnit(2, 1)]);
    const h = harness([sonarr]);
    await h.sync();
    // The replacer writes the reference of the episode on its line; the episode row itself may be gone.
    h.db
      .prepare("INSERT INTO replacements (title_key, service, ref, candidate, state, created_at, updated_at) VALUES ('sonarr:episode:101', 'sonarr', ?, '{}', 'downloading', 'x', 'x')")
      .run(JSON.stringify({ kind: 'episode', seriesId: 1, seasonNumber: 1, episodeId: 101 }));
    expect(hasActiveReplacement(h.db, 'sonarr:season:1:1')).toBe(true);
    await expect(h.scanner.rescan('sonarr:season:1:1')).rejects.toMatchObject({ code: 'REPLACEMENT_RUNNING' });
    await h.ticks(3);
    expect(sonarr.searches()).toEqual(['sonarr:season:2:1']);
  });
});
