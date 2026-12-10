import type { Candidate, LibraryUnit, Release, SelectionInput } from '../arr/types.js';
import type { Db } from '../db/index.js';
import { hasExcludedTerm } from '../selection/excluded-terms.js';
import { isExcludedIndexer } from '../selection/excluded-indexers.js';
import { selectCandidates } from '../selection/select.js';
import { BYTES_PER_GB, type Settings } from '../settings.js';

// The choices of a title, from a search: selected by the pure selector, then stored in place of the previous ones.

/** The weight windows of the films, in bytes per hour of runtime, or null when the setting is off. */
export function movieWeightWindow(settings: Settings, forced = false): SelectionInput['movieWeightWindow'] {
  if (!settings.movieByWeight && !forced) return null;
  const window = (min: number, max: number) => ({ minBytesPerHour: min * BYTES_PER_GB, maxBytesPerHour: max * BYTES_PER_GB });
  return {
    2160: window(settings.movie2160MinGbPerHour, settings.movie2160MaxGbPerHour),
    1080: window(settings.movie1080MinGbPerHour, settings.movie1080MaxGbPerHour),
  };
}

/** `qualityHunt`: the film asks for a good quality, so its weight window applies whatever the global setting says. */
export function selectForUnit(releases: Release[], unit: LibraryUnit, settings: Settings, qualityHunt = false): Candidate[] {
  return selectCandidates(releases, {
    runtimeMinutes: unit.runtimeMinutes,
    movieWeightWindow: movieWeightWindow(settings, qualityHunt),
    currentSizeBytes: unit.sizeBytes,
    currentScoreMin: unit.scoreMin ?? 0,
    currentResolution: unit.resolution,
    minGainBytes: settings.minGainGb * BYTES_PER_GB,
    packsOnly: settings.seasonPacksOnly,
    allowLowerResolution: settings.allowLowerResolution,
    excludedTerms: settings.excludedTerms,
    excludedIndexers: settings.excludedIndexers,
    maxScoreDrop: settings.maxScoreDrop,
    unitKind: unit.ref.kind,
    profile: unit.profile,
  });
}

export const wantsQualityHunt = (db: Db, key: string): boolean =>
  (db.prepare('SELECT quality_hunt AS q FROM titles WHERE key = ?').get(key) as { q: number } | undefined)?.q === 1;

/** Replaces the choices of a title. Call it inside a transaction when other writes must go with it. */
export function replaceCandidates(db: Db, key: string, candidates: Candidate[], at: string): void {
  db.prepare('DELETE FROM candidates WHERE title_key = ?').run(key);
  const insert = db.prepare(
    `INSERT INTO candidates (title_key, guid, indexer_id, indexer, title, size_bytes, score, quality_name, languages, protocol, seeders, age_hours,
       gain_bytes, score_delta, lower_score, redownload_risk, quality_upgrade, out_of_range, freeleech, scanned_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const c of candidates) {
    insert.run(
      key, c.guid, c.indexerId, c.indexer, c.title, c.sizeBytes, c.score, c.qualityName, JSON.stringify(c.languages), c.protocol, c.seeders,
      Math.round(c.ageHours), c.gainBytes, c.scoreDelta, c.lowerScore ? 1 : 0, c.redownloadRisk ? 1 : 0, c.qualityUpgrade ? 1 : 0, c.outOfRange ? 1 : 0, c.freeleech ? 1 : 0, at,
    );
  }
}

/** An indexer was excluded: its stored choices go now. */
export function dropExcludedIndexers(db: Db, excluded: string[]): void {
  if (excluded.length > 0) dropCandidates(db, (c) => isExcludedIndexer(c.indexer, excluded));
}

/** A term was excluded: the stored choices whose name holds it go now. */
export function dropExcludedTerms(db: Db, terms: string[]): void {
  if (terms.length > 0) dropCandidates(db, (c) => hasExcludedTerm(c.title, terms));
}

/**
 * Stored choices the settings now exclude go at once. A title left with no choice at all is marked to be searched again by the
 * scan, ahead of the titles already done, so that another release can take the place; the others keep their remaining choices.
 * Nothing is searched here.
 */
function dropCandidates(db: Db, excluded: (c: { indexer: string; title: string }) => boolean): void {
  const rows = db.prepare('SELECT id, title_key, indexer, title FROM candidates').all() as { id: number; title_key: string; indexer: string; title: string }[];
  const gone = rows.filter(excluded);
  if (gone.length === 0) return;
  db.transaction(() => {
    const remove = db.prepare('DELETE FROM candidates WHERE id = ?');
    const again = db.prepare("UPDATE titles SET scan_status = 'pending', last_scanned_at = NULL WHERE key = ?");
    for (const c of gone) remove.run(c.id);
    const left = db.prepare('SELECT 1 FROM candidates WHERE title_key = ? LIMIT 1');
    for (const key of new Set(gone.map((c) => c.title_key))) if (!left.get(key)) again.run(key);
  })();
}
