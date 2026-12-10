import { describe, expect, it } from 'vitest';
import { openDb } from '../../src/server/db/index.js';
import { listCandidateTitles } from '../../src/server/library/candidates.js';
import { getSettings } from '../../src/server/settings.js';
import { replaceCandidates, selectForUnit } from '../../src/server/library/store-candidates.js';
import { getOverview } from '../../src/server/library/candidates.js';
import { GB, movieUnit, release } from './scanner/helpers.js';

// A film kept for its quality may be heavier than the file it replaces: it is listed, with a negative gain, and gains nothing in the totals.
const KEY = 'radarr:movie:1';
const setup = (qualityUpgrade: boolean) => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes) VALUES (?, 'radarr', '{}', 'Film', ?)").run(KEY, 12 * GB);
  const heavy = { ...release('a', { sizeBytes: 18 * GB, score: 200 }), gainBytes: -6 * GB, qualityUpgrade, outOfRange: false, scoreDelta: 0, lowerScore: false, redownloadRisk: false };
  replaceCandidates(db, KEY, [heavy], 'x');
  return db;
};

describe('the weight window of one film', () => {
  const unit = movieUnit(1, { sizeBytes: 36 * GB, runtimeMinutes: 120, resolution: 2160, scoreMin: 200, scoreMax: 200 });
  const releases = [release('light', { sizeBytes: 10 * GB, score: 200 }), release('good', { sizeBytes: 26 * GB, score: 200 })];
  const settings = getSettings(openDb(':memory:'));

  it('applies when the film asks for it, even with the global switch off', () => {
    expect(selectForUnit(releases, unit, settings, true).map((c) => c.guid)).toEqual(['good']);
  });
  it('leaves the other films on the gain rule', () => {
    expect(selectForUnit(releases, unit, settings).map((c) => c.guid)).toEqual(['light', 'good']);
  });
});

describe('the order of the choices of a film on max quality', () => {
  const insert = (hunt: number) => {
    const db = openDb(':memory:');
    db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes, quality_hunt) VALUES (?, 'radarr', '{}', 'Film', ?, ?)").run(KEY, 40 * GB, hunt);
    const c = (guid: string, gb: number) => ({ ...release(guid, { sizeBytes: gb * GB, score: 200 }), gainBytes: (40 - gb) * GB, qualityUpgrade: false, outOfRange: false, scoreDelta: 0, lowerScore: false, redownloadRisk: false });
    replaceCandidates(db, KEY, [c('a', 20), c('b', 30), c('c', 25)], 'x');
    return db;
  };
  it('lists the heaviest first for a film on max quality', () => {
    expect(listCandidateTitles(insert(1))[0]?.choices.map((x) => x.sizeBytes / GB)).toEqual([30, 25, 20]);
  });
  it('lists the lightest first otherwise', () => {
    expect(listCandidateTitles(insert(0))[0]?.choices.map((x) => x.sizeBytes / GB)).toEqual([20, 25, 30]);
  });
});

describe('the closest releases shown when nothing fits', () => {
  const setup = () => {
    const db = openDb(':memory:');
    db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes, runtime_minutes, quality_hunt) VALUES (?, 'radarr', '{}', 'Film', ?, 120, 1)").run(KEY, 40 * GB);
    const c = (guid: string, gb: number) => ({ ...release(guid, { sizeBytes: gb * GB, score: 200 }), gainBytes: (40 - gb) * GB, qualityUpgrade: false, outOfRange: true, scoreDelta: 0, lowerScore: false, redownloadRisk: false });
    replaceCandidates(db, KEY, [c('a', 18), c('b', 39)], 'x');
    return db;
  };
  it('keeps the film in the list with them, even under the minimum gain, flagged with their weight per hour', () => {
    const [title] = listCandidateTitles(setup());
    expect(title?.choices.map((x) => [x.outOfRange, x.gbPerHour])).toEqual([[true, 19.5], [true, 9]]);
  });
  it('counts their gain in the space to gain, like any other best choice, never below 0', () => {
    expect(getOverview(setup())).toMatchObject({ candidatesCount: 1, recoverableBytes: 1 * GB });
    const db = setup();
    db.prepare('UPDATE titles SET size_bytes = ?').run(30 * GB);
    expect(getOverview(db).recoverableBytes).toBe(0);
  });
});

describe('the max quality filter', () => {
  it('keeps only the films on max quality', () => {
    const db = openDb(':memory:');
    const c = (guid: string) => ({ ...release(guid, { sizeBytes: 10 * GB }), gainBytes: 30 * GB, qualityUpgrade: false, outOfRange: false, scoreDelta: 0, lowerScore: false, redownloadRisk: false });
    for (const [key, hunt] of [['radarr:movie:1', 1], ['radarr:movie:2', 0]] as const) {
      db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes, quality_hunt) VALUES (?, 'radarr', '{}', ?, ?, ?)").run(key, key, 40 * GB, hunt);
      replaceCandidates(db, key, [c(key)], 'x');
    }
    expect(listCandidateTitles(db).map((t) => t.key).sort()).toEqual(['radarr:movie:1', 'radarr:movie:2']);
    expect(listCandidateTitles(db, undefined, undefined, { qualityMax: true }).map((t) => t.key)).toEqual(['radarr:movie:1']);
  });
});

describe('listing a quality upgrade', () => {
  it('lists a heavier choice that was kept for its quality, with a negative gain', () => {
    const [title] = listCandidateTitles(setup(true));
    expect(title?.choices).toHaveLength(1);
    expect(title?.choices[0]).toMatchObject({ gainBytes: -6 * GB, qualityUpgrade: true });
  });

  it('drops a heavier choice that was not kept for its quality', () => {
    expect(listCandidateTitles(setup(false))).toEqual([]);
  });

  it('counts no recoverable space for it', () => {
    expect(getOverview(setup(true))).toMatchObject({ recoverableBytes: 0, candidatesCount: 1 });
  });
});
