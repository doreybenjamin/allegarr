import { describe, expect, it } from 'vitest';
import { listReplacements } from '../../src/server/replacer/replacer.js';
import { isIgnorableImportRejection } from '../../src/server/selection/rejections.js';
import { GB, seasonUnit } from './scanner/helpers.js';
import { harness, received, REFUSAL } from './replacer-harness.js';

// A scene release: the film and its sample. Radarr lists the sample with a `Sample` refusal.
const film = (over = {}) => received({ name: 'Film.mkv', rejections: [REFUSAL], ...over });
const sample = (over = {}) => received({ name: 'Sample/film-sample.mkv', sizeBytes: 0.6 * GB, score: 0, rejections: ['Sample'], ...over });
const SCORE_REFUSAL = "Custom Formats 4K Light, FRENCH, MULTI have score 125 below Movie's profile minimum 150";

const view = (h: ReturnType<typeof harness>) => listReplacements(h.db, 10)[0]!;

describe('which received files can be imported', () => {
  it('ignores only the not-an-upgrade refusals and a custom format score refusal', () => {
    expect(isIgnorableImportRejection(REFUSAL)).toBe(true);
    expect(isIgnorableImportRejection('Not an upgrade for existing episode file(s)')).toBe(true);
    expect(isIgnorableImportRejection(SCORE_REFUSAL)).toBe(true);
    expect(isIgnorableImportRejection("Custom Formats  have score 0 below Series's profile minimum 10")).toBe(true);
    for (const other of ['Sample', 'Unknown Movie', 'Custom Formats MULTI have score 100', 'Not parsable', 'custom formats x have score 1 below Movie\'s profile minimum 2']) {
      expect(isIgnorableImportRejection(other)).toBe(false);
    }
  });

  it('automatic path: imports the film alone, never its sample, and judges the film alone', async () => {
    const h = harness();
    h.state.files = [film(), sample()];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(h.fake.forceImport).toHaveBeenCalledTimes(1);
    expect(h.fake.forceImport).toHaveBeenCalledWith('dl1', [h.state.files[0]]);
    // The sample is neither in the total (4.6 GB would be 15 % away from the 4 GB announced) nor in the score.
    expect(h.row(id)).toMatchObject({ state: 'forcing_import', real_score: 150 });
    const files = JSON.parse(h.row(id).received_files) as { name: string; excludedReason: string | null }[];
    expect(files.find((f) => f.name === 'Film.mkv')!.excludedReason).toBeNull();
    expect(files.find((f) => f.name === 'film-sample.mkv')!.excludedReason).toContain('Sample');
  });

  it('confirmed path: shows what is excluded and why, then forces the film alone', async () => {
    const h = harness();
    h.state.files = [film({ score: 125, rejections: [REFUSAL, SCORE_REFUSAL] }), sample()];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(h.fake.forceImport).not.toHaveBeenCalled();
    expect(view(h)).toMatchObject({ state: 'needs_confirmation', canForce: true, realScore: 125 });
    expect(view(h).receivedFiles).toHaveLength(2);
    expect(view(h).receivedFiles).toEqual(expect.arrayContaining([
      { name: 'Film.mkv', sizeBytes: 4 * GB, score: 125, excludedReason: null },
      { name: 'film-sample.mkv', sizeBytes: 0.6 * GB, score: 0, excludedReason: expect.stringContaining('Sample') },
    ]));
    await h.r.forceAfterConfirmation(id);
    expect(h.fake.forceImport).toHaveBeenCalledWith('dl1', [h.state.files[0]]);
  });

  it('never imports a film from two candidate files, even when the user asks', async () => {
    const h = harness();
    h.state.files = [film({ sizeBytes: 2 * GB }), film({ name: 'Film.part2.mkv', sizeBytes: 2 * GB })];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(view(h)).toMatchObject({ state: 'needs_confirmation', canForce: false });
    expect(view(h).reason).toContain('Several received files');
    await expect(h.r.forceAfterConfirmation(id)).rejects.toMatchObject({ code: 'CANNOT_FORCE' });
    expect(h.fake.forceImport).not.toHaveBeenCalled();
  });

  it('never imports a sample alone', async () => {
    const h = harness();
    h.state.files = [sample({ rejections: [REFUSAL, 'Sample'] })];
    const id = await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(view(h)).toMatchObject({ state: 'needs_confirmation', canForce: false });
    expect(view(h).reason).toContain('No received file');
    expect(view(h).reason).toContain('Sample');
    await expect(h.r.forceAfterConfirmation(id)).rejects.toMatchObject({ code: 'CANNOT_FORCE' });
    expect(h.fake.forceImport).not.toHaveBeenCalled();
  });

  it('offers the force again only while the line can be forced', async () => {
    const h = harness();
    h.state.files = [film({ score: 125 })];
    await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(view(h)).toMatchObject({ state: 'needs_confirmation', canForce: true });
  });

  it('a file of the title with an unknown refusal is excluded, not imported', async () => {
    const h = harness();
    h.state.files = [film(), received({ name: 'Extras/making-of.mkv', sizeBytes: 1 * GB, rejections: ['Unknown Movie'] })];
    await h.started({ state: 'importBlocked', message: REFUSAL });
    await h.r.tick();
    expect(h.fake.forceImport).toHaveBeenCalledWith('dl1', [h.state.files[0]]);
  });
});

describe('a season pack', () => {
  const season = seasonUnit(1, 1, { fileIds: [1, 2], sizeBytes: 10 * GB, scoreMin: 150, scoreMax: 150, profile: { upgradeAllowed: true, cutoffFormatScore: 200, minFormatScore: 150 } });
  const SEASON_REFUSAL = 'Not a Custom Format upgrade for existing episode file(s). New: [] (150) do not improve on Existing: [] (150)';
  const episodeFile = (episodeId: number, over = {}) =>
    received({ name: `S01E0${episodeId}.mkv`, sizeBytes: 2 * GB, refKey: season.key, episodeIds: [episodeId], rejections: [SEASON_REFUSAL], ...over });

  it('imports one file per episode and leaves the sample out', async () => {
    const h = harness(season);
    h.state.files = [episodeFile(1), episodeFile(2), sample({ refKey: season.key, episodeIds: [1] })];
    await h.started({ state: 'importBlocked', message: SEASON_REFUSAL });
    await h.r.tick();
    expect(h.fake.forceImport).toHaveBeenCalledWith('dl1', [h.state.files[0], h.state.files[1]]);
  });

  it('never imports two files for the same episode, even when the user asks', async () => {
    const h = harness(season);
    h.state.files = [episodeFile(1), episodeFile(1, { name: 'S01E01.proper.mkv' })];
    const id = await h.started({ state: 'importBlocked', message: SEASON_REFUSAL });
    await h.r.tick();
    expect(view(h)).toMatchObject({ state: 'needs_confirmation', canForce: false });
    expect(view(h).reason).toContain('same episode');
    await expect(h.r.forceAfterConfirmation(id)).rejects.toMatchObject({ code: 'CANNOT_FORCE' });
    expect(h.fake.forceImport).not.toHaveBeenCalled();
  });

  it('excludes a file that names no episode', async () => {
    const h = harness(season);
    h.state.files = [episodeFile(1), episodeFile(2), episodeFile(3, { name: 'notes.mkv', episodeIds: [], sizeBytes: 0.1 * GB })];
    await h.started({ state: 'importBlocked', message: SEASON_REFUSAL });
    await h.r.tick();
    expect(h.fake.forceImport).toHaveBeenCalledWith('dl1', [h.state.files[0], h.state.files[1]]);
  });
});

