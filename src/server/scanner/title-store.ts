import type { Candidate, LibraryUnit, Service, UnitRef } from '../arr/types.js';
import type { Db } from '../db/index.js';
import { replaceCandidates } from '../library/store-candidates.js';
import { EPISODE_KEY_LIKE } from '../library/sync.js';
import { ACTIVE_STATE_SQL, underReplacementSql } from '../replacer/replacer.js';
import type { Settings } from '../settings.js';

// What the scanner reads and writes on titles: which one comes next, and what a scan stores.

export interface TitleRow {
  key: string;
  service: Service;
  ref: string;
}

const DAY_MS = 86_400_000;

/**
 * Episodes left to search first (they belong to a season already searched, and only while episodes are searched at all):
 * pending ones, then errors, then stale ones. Then the titles of the current batch: never tried, heaviest first,
 * then errors, heaviest first, then scans older than the rescan delay. An error waits while a never-tried title remains.
 * A title under replacement is left alone, by the one rule of the replacer.
 */
export function nextTitle(db: Db, key: string, services: Service[], settings: Settings, now: Date): TitleRow | undefined {
  const marks = services.map(() => '?').join(', ');
  const staleBefore = new Date(now.getTime() - settings.rescanAfterDays * DAY_MS).toISOString();
  const notDoneInThisBatch = '(t.last_batch_key IS NULL OR t.last_batch_key <> ?)';
  const free = `NOT ${underReplacementSql('t')}`;

  if (!settings.seasonPacksOnly) {
    const episode = db
      .prepare(
        `SELECT key, service, ref FROM titles t
         WHERE t.key LIKE ? AND t.service IN (${marks}) AND (t.scan_status = 'pending' OR (t.scan_status = 'error' AND ${notDoneInThisBatch}) OR (t.scan_status = 'ok' AND t.last_scanned_at < ?))
           AND ${free}
         ORDER BY CASE WHEN t.scan_status = 'pending' THEN 0 WHEN t.scan_status = 'error' THEN 1 ELSE 2 END, t.id LIMIT 1`,
      )
      .get(EPISODE_KEY_LIKE, ...services, key, staleBefore) as TitleRow | undefined;
    if (episode) return episode;
  }

  return db
    .prepare(
      `SELECT key, service, ref FROM titles t
       WHERE t.key NOT LIKE ? AND t.service IN (${marks}) AND ${notDoneInThisBatch} AND ${free}
         AND (t.last_scanned_at IS NULL OR t.scan_status = 'error' OR t.last_scanned_at < ?)
       ORDER BY CASE WHEN t.last_scanned_at IS NULL AND t.scan_status IS NOT 'error' THEN 0 WHEN t.scan_status = 'error' THEN 1 ELSE 2 END, t.size_bytes DESC, t.key
       LIMIT 1`,
    )
    .get(EPISODE_KEY_LIKE, ...services, key, staleBefore) as TitleRow | undefined;
}

/** A title that left the library goes with its candidates, and a season with its episode rows. */
export function removeScannedTitle(db: Db, row: TitleRow): void {
  db.transaction(() => {
    db.prepare('DELETE FROM titles WHERE key = ?').run(row.key);
    const ref = JSON.parse(row.ref) as UnitRef;
    if (ref.kind === 'season') syncEpisodeRows(db, ref, []);
  })();
}

/**
 * Stores a scan: the fresh unit, its choices, and the episode rows of a season ([] drops them, null leaves them alone).
 * false when the title is gone since the search started (for instance a connection change cleared it): nothing is written.
 */
export function storeScan(
  db: Db,
  key: string,
  fresh: LibraryUnit,
  candidates: Candidate[],
  episodes: { id: number; episodeNumber: number }[] | null,
  at: string,
  batchKey: string | null,
): boolean {
  return db.transaction(() => {
    const updated = db
      .prepare(
        `UPDATE titles SET title = ?, size_bytes = ?, file_ids = ?, quality_name = ?, score_min = ?, score_max = ?, runtime_minutes = ?, episode_count = ?, profile = ?,
           last_scanned_at = ?, last_batch_key = COALESCE(?, last_batch_key), scan_status = 'ok', scan_error = NULL WHERE key = ?`,
      )
      .run(
        fresh.title, fresh.sizeBytes, JSON.stringify(fresh.fileIds), fresh.qualityName, fresh.scoreMin, fresh.scoreMax, fresh.runtimeMinutes, fresh.episodeCount,
        JSON.stringify(fresh.profile), at, batchKey, key,
      );
    if (updated.changes === 0) return false;
    replaceCandidates(db, key, candidates, at);
    if (fresh.ref.kind === 'season' && episodes !== null) syncEpisodeRows(db, fresh.ref, episodes, fresh.title);
    return true;
  })();
}

/**
 * Aligns the episode rows of a season with the episodes to search: rows no longer listed are dropped, new ones are
 * created as still to search, and a row already there keeps its candidates. A row under replacement is never dropped.
 */
function syncEpisodeRows(db: Db, season: Extract<UnitRef, { kind: 'season' }>, episodes: { id: number; episodeNumber: number }[], seasonTitle = ''): void {
  const listed = new Set(episodes.map((e) => `sonarr:episode:${e.id}`));
  const existing = db
    .prepare(`SELECT key FROM titles WHERE service = 'sonarr' AND key LIKE ? AND json_extract(ref, '$.seriesId') = ? AND json_extract(ref, '$.seasonNumber') = ?`)
    .all(EPISODE_KEY_LIKE, season.seriesId, season.seasonNumber) as { key: string }[];
  const underReplacement = db.prepare(`SELECT 1 FROM replacements WHERE title_key = ? AND state ${ACTIVE_STATE_SQL}`);
  const remove = db.prepare('DELETE FROM titles WHERE key = ?');
  for (const { key } of existing) {
    if (!listed.has(key) && !underReplacement.get(key)) remove.run(key);
  }
  const upsert = db.prepare(
    `INSERT INTO titles (key, service, ref, title, scan_status) VALUES (?, 'sonarr', ?, ?, 'pending') ON CONFLICT (key) DO UPDATE SET ref = excluded.ref`,
  );
  for (const e of episodes) {
    const ref: UnitRef = { kind: 'episode', seriesId: season.seriesId, seasonNumber: season.seasonNumber, episodeId: e.id };
    upsert.run(`sonarr:episode:${e.id}`, JSON.stringify(ref), `${seasonTitle} - Episode ${e.episodeNumber}`);
  }
}
