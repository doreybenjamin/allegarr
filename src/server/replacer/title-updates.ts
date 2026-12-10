import type { LibraryUnit, UnitRef } from '../arr/types.js';
import type { Db } from '../db/index.js';
import { BYTES_PER_GB, getSettings } from '../settings.js';

// What the replacer writes on titles and candidates, outside of the replacement lines.

/** The new values replace the old ones on the title, or the next click would stop here again. */
export function refreshAfterFileChange(db: Db, key: string, fresh: LibraryUnit): void {
  const minGain = getSettings(db).minGainGb * BYTES_PER_GB;
  const score = fresh.scoreMin ?? 0;
  db.transaction(() => {
    db.prepare('UPDATE titles SET size_bytes = ?, file_ids = ?, quality_name = ?, score_min = ?, score_max = ?, episode_count = ?, profile = ? WHERE key = ?').run(
      fresh.sizeBytes, JSON.stringify(fresh.fileIds), fresh.qualityName, fresh.scoreMin, fresh.scoreMax, fresh.episodeCount, JSON.stringify(fresh.profile), key,
    );
    const candidates = db.prepare('SELECT id, size_bytes, score FROM candidates WHERE title_key = ?').all(key) as { id: number; size_bytes: number; score: number | null }[];
    for (const c of candidates) {
      const gain = fresh.sizeBytes - c.size_bytes;
      if (gain < minGain) {
        db.prepare('DELETE FROM candidates WHERE id = ?').run(c.id);
      } else {
        const candidateScore = c.score ?? 0;
        db.prepare('UPDATE candidates SET gain_bytes = ?, score_delta = ?, lower_score = ?, redownload_risk = ? WHERE id = ?').run(
          gain, candidateScore - score, candidateScore < score ? 1 : 0, fresh.profile.upgradeAllowed && candidateScore < fresh.profile.cutoffFormatScore ? 1 : 0, c.id,
        );
      }
    }
  })();
}

/** Its candidates go with it (cascade), and a season with its episode rows. No other replacement can be running on them: the caller holds the claim. */
export function removeTitle(db: Db, key: string, ref: UnitRef): void {
  db.transaction(() => {
    db.prepare('DELETE FROM titles WHERE key = ?').run(key);
    if (ref.kind === 'season') {
      db.prepare("DELETE FROM titles WHERE key LIKE 'sonarr:episode:%' AND json_extract(ref, '$.seriesId') = ? AND json_extract(ref, '$.seasonNumber') = ?").run(ref.seriesId, ref.seasonNumber);
    }
  })();
}

/** After an import: the title holds the new file. It may be absent: a listing made while it had no file drops it, and the next one brings it back. */
export function storeNewFile(db: Db, key: string, unit: LibraryUnit): void {
  db.prepare('UPDATE titles SET size_bytes = ?, file_ids = ?, quality_name = ?, score_min = ?, score_max = ?, episode_count = ? WHERE key = ?').run(
    unit.sizeBytes, JSON.stringify(unit.fileIds), unit.qualityName, unit.scoreMin, unit.scoreMax, unit.episodeCount, key,
  );
  db.prepare('DELETE FROM candidates WHERE title_key = ?').run(key);
}
