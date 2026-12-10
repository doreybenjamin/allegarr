import { describe, expect, it } from 'vitest';
import { openDb } from '../../src/server/db/index.js';
import { indexerRatio, listCandidateTitles, listIndexers } from '../../src/server/library/candidates.js';
import { replaceCandidates } from '../../src/server/library/store-candidates.js';
import { GB, release } from './scanner/helpers.js';

// Three films: (name, current size, announced choice size, lower score).
const FILMS = [
  ['Charlie', 60, 50, false],
  ['Alpha', 40, 10, true],
  ['Bravo', 90, 40, false],
] as const;

const setup = () => {
  const db = openDb(':memory:');
  for (const [i, [name, size, choice, lower]] of FILMS.entries()) {
    const key = `radarr:movie:${i}`;
    db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes) VALUES (?, 'radarr', '{}', ?, ?)").run(key, name, size * GB);
    const candidate = { ...release(`g${i}`, { sizeBytes: choice * GB, score: 200 }), gainBytes: (size - choice) * GB, qualityUpgrade: false, outOfRange: false, scoreDelta: 0, lowerScore: lower, redownloadRisk: false };
    replaceCandidates(db, key, [candidate], 'x');
  }
  return db;
};
const names = (titles: { title: string }[]) => titles.map((t) => t.title);

describe('filtering and sorting the candidate titles', () => {
  it('sorts by gain by default, then by current size or by title on request', () => {
    const db = setup();
    expect(names(listCandidateTitles(db))).toEqual(['Bravo', 'Alpha', 'Charlie']);
    expect(names(listCandidateTitles(db, undefined, undefined, { sort: 'size' }))).toEqual(['Bravo', 'Charlie', 'Alpha']);
    expect(names(listCandidateTitles(db, undefined, undefined, { sort: 'title' }))).toEqual(['Alpha', 'Bravo', 'Charlie']);
  });

  it('keeps the titles whose best choice frees at least the gain asked for', () => {
    expect(names(listCandidateTitles(setup(), undefined, undefined, { minGainGb: 40 }))).toEqual(['Bravo']);
  });

  it('leaves out the titles whose best choice has a lower score when asked', () => {
    expect(names(listCandidateTitles(setup(), undefined, undefined, { hideLowerScore: true }))).toEqual(['Bravo', 'Charlie']);
  });

  it('keeps only the choices of one tracker, and the titles that have one', () => {
    const db = setup();
    db.prepare('UPDATE candidates SET indexer = ? WHERE title_key = ?').run('NORD', 'radarr:movie:1');
    db.prepare('UPDATE candidates SET indexer = ? WHERE title_key != ?').run('V3X', 'radarr:movie:1');
    const nord = listCandidateTitles(db, undefined, undefined, { indexer: 'NORD' });
    expect(names(nord)).toEqual(['Alpha']);
    expect(nord[0]!.choices.every((c) => c.indexer === 'NORD')).toBe(true);
    expect(listCandidateTitles(db, undefined, undefined, { indexer: 'Autre' })).toEqual([]);
    expect(listIndexers(db)).toEqual(['NORD', 'V3X']);
  });

  describe('when filtering on a tracker', () => {
    // One film with a choice on V3X (the better one: 200) and one on NORD (150).
    const twoTrackers = () => {
      const db = openDb(':memory:');
      db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes) VALUES ('radarr:movie:1', 'radarr', '{}', 'Alpha', ?)").run(60 * GB);
      const choice = (id: string, indexer: string, size: number, score: number) => ({
        ...release(id, { sizeBytes: size * GB, score, indexer }),
        gainBytes: (60 - size) * GB, qualityUpgrade: false, outOfRange: false, scoreDelta: 0, lowerScore: false, redownloadRisk: false,
      });
      replaceCandidates(db, 'radarr:movie:1', [choice('a', 'V3X', 20, 200), choice('b', 'NORD', 30, 150)], 'x');
      return db;
    };

    it('says which better choice the title has on another tracker', () => {
      const db = twoTrackers();
      const nord = listCandidateTitles(db, undefined, undefined, { indexer: 'NORD' });
      expect(nord[0]!.betterElsewhere).toEqual({ indexer: 'V3X', gainBytes: 40 * GB });
    });

    it('compares the space freed, not the score', () => {
      const db = twoTrackers();
      // NORD now frees more (45 GB) with the lower score; V3X keeps the higher score but frees 40 GB.
      db.prepare("UPDATE candidates SET size_bytes = ? WHERE indexer = 'NORD'").run(15 * GB);
      expect(listCandidateTitles(db, undefined, undefined, { indexer: 'NORD' })[0]!.betterElsewhere).toBeNull();
      expect(listCandidateTitles(db, undefined, undefined, { indexer: 'V3X' })[0]!.betterElsewhere).toEqual({ indexer: 'NORD', gainBytes: 45 * GB });
    });

    it('says nothing when the choice of the tracker is the best of the title', () => {
      const db = twoTrackers();
      expect(listCandidateTitles(db, undefined, undefined, { indexer: 'V3X' })[0]!.betterElsewhere).toBeNull();
      expect(listCandidateTitles(db)[0]!.betterElsewhere).toBeNull();
    });

    it('gives the ratio entered for the tracker, and none when there is none', () => {
      const db = twoTrackers();
      const now = new Date('2026-11-10T00:00:00Z');
      expect(indexerRatio(db, 'NORD', now)).toBeNull();
      db.prepare("INSERT INTO trackers (name, privacy, updated_at, ratio, downloaded_bytes, min_ratio, ratio_updated_at) VALUES ('NORD', 'private', ?, 1.2, ?, 1, ?)").run(now.toISOString(), 100 * GB, '2026-11-09T00:00:00.000Z');
      expect(indexerRatio(db, 'nord', now)).toEqual({ indexer: 'NORD', ratio: 1.2, minRatio: 1, stale: false });
    });
  });
});
