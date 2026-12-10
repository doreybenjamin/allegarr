import type { Db } from '../db/index.js';
import type { ArrConnector, LibraryUnit, Service } from '../arr/types.js';

/** Rows `sonarr:episode:*` are created by the episode by episode search: they are not part of the library listing. */
export const EPISODE_KEY_LIKE = 'sonarr:episode:%';

/** Above this number of known titles, a listing that shrinks by more than half is not believed. */
const SHRINK_GUARD_MIN_KNOWN = 20;

export interface SyncResult {
  /** Services whose listing failed: their titles were left untouched. */
  failed: Service[];
  /** Services whose listing looked truncated: their titles were left untouched and the scan is paused. */
  suspicious: Service[];
}

const SERVICE_NAME: Record<Service, string> = { radarr: 'Radarr', sonarr: 'Sonarr' };

/**
 * Aligns the titles with what Radarr and Sonarr list. Titles that left the library are removed with their candidates;
 * replacements keep their history (no foreign key). A listing that fails, or that loses more than half of the known
 * titles, changes nothing: a wrong base path or a broken proxy must never wipe the records.
 */
export async function syncLibrary(db: Db, connectors: ArrConnector[]): Promise<SyncResult> {
  const result: SyncResult = { failed: [], suspicious: [] };

  for (const connector of connectors) {
    const service = connector.service;
    let units: LibraryUnit[];
    try {
      units = await connector.listUnits();
    } catch {
      result.failed.push(service);
      continue;
    }

    const known = (db.prepare('SELECT COUNT(*) AS n FROM titles WHERE service = ? AND key NOT LIKE ?').get(service, EPISODE_KEY_LIKE) as { n: number }).n;
    if (known > SHRINK_GUARD_MIN_KNOWN && units.length < known / 2) {
      result.suspicious.push(service);
      db.prepare("UPDATE scan_state SET paused_reason = 'errors', paused_detail = ? WHERE paused_reason IS NULL").run(
        `The list from ${SERVICE_NAME[service]} is incomplete (${units.length} titles received for ${known} known). The library was not changed: check the connection address.`,
      );
      continue;
    }

    apply(db, service, units);
  }
  return result;
}

function apply(db: Db, service: Service, units: LibraryUnit[]): void {
  // The library lists carry no score, and Sonarr's carry no quality or file ids: keep what a scan stored.
  const upsert = db.prepare(`
    INSERT INTO titles (key, service, ref, title, size_bytes, file_ids, quality_name, score_min, score_max, runtime_minutes, episode_count, profile, tmdb_id, imdb_id, tvdb_id)
    VALUES (@key, @service, @ref, @title, @size, @fileIds, @quality, @scoreMin, @scoreMax, @runtime, @episodes, @profile, @tmdbId, @imdbId, @tvdbId)
    ON CONFLICT (key) DO UPDATE SET
      title = excluded.title,
      size_bytes = excluded.size_bytes,
      file_ids = CASE WHEN excluded.file_ids = '[]' THEN file_ids ELSE excluded.file_ids END,
      quality_name = COALESCE(NULLIF(excluded.quality_name, ''), quality_name),
      score_min = COALESCE(excluded.score_min, score_min),
      score_max = COALESCE(excluded.score_max, score_max),
      runtime_minutes = excluded.runtime_minutes,
      episode_count = excluded.episode_count,
      profile = excluded.profile,
      tmdb_id = COALESCE(excluded.tmdb_id, tmdb_id),
      imdb_id = COALESCE(excluded.imdb_id, imdb_id),
      tvdb_id = COALESCE(excluded.tvdb_id, tvdb_id)`);
  const remove = db.prepare('DELETE FROM titles WHERE key = ?');

  db.transaction(() => {
    const live = new Set<string>();
    for (const u of units) {
      live.add(u.key);
      upsert.run({
        key: u.key,
        service,
        ref: JSON.stringify(u.ref),
        title: u.title,
        size: u.sizeBytes,
        fileIds: JSON.stringify(u.fileIds),
        quality: u.qualityName,
        scoreMin: u.scoreMin,
        scoreMax: u.scoreMax,
        runtime: u.runtimeMinutes,
        episodes: u.episodeCount,
        profile: JSON.stringify(u.profile),
        tmdbId: u.tmdbId ?? null,
        imdbId: u.imdbId ?? null,
        tvdbId: u.tvdbId ?? null,
      });
    }

    const rows = db.prepare('SELECT key, ref FROM titles WHERE service = ?').all(service) as { key: string; ref: string }[];
    for (const row of rows) {
      if (row.key.startsWith('sonarr:episode:')) {
        // An episode row lives as long as its season does.
        const ref = JSON.parse(row.ref) as { seriesId: number; seasonNumber: number };
        if (!live.has(`sonarr:season:${ref.seriesId}:${ref.seasonNumber}`)) remove.run(row.key);
      } else if (!live.has(row.key)) {
        remove.run(row.key);
      }
    }
  })();
}
