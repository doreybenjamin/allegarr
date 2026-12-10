import type { Service } from '../arr/types.js';
import type { Db } from '../db/index.js';
import type { ReceivedFileSummary, ReplacementView } from '../../shared/types.js';
import { torrentHash } from '../qbit/client.js';
import { ACTIVE_STATE_SQL, type Row, type StoredRelease } from './model.js';

/**
 * The one rule for "this title is under replacement", as an SQL condition on a title row aliased `alias` (columns `key`
 * and `ref`): a running replacement of the title itself, of one of the episodes of a season, or of the season of an
 * episode. It reads the replacements only, whose lines hold their own reference: an episode row may be gone.
 */
export function underReplacementSql(alias: string): string {
  const active = `r.state ${ACTIVE_STATE_SQL}`;
  return `EXISTS (SELECT 1 FROM replacements r WHERE ${active} AND (
    r.title_key = ${alias}.key
    OR (${alias}.key LIKE 'sonarr:season:%' AND r.title_key LIKE 'sonarr:episode:%'
      AND json_extract(r.ref, '$.seriesId') = json_extract(${alias}.ref, '$.seriesId')
      AND json_extract(r.ref, '$.seasonNumber') = json_extract(${alias}.ref, '$.seasonNumber'))
    OR (${alias}.key LIKE 'sonarr:episode:%'
      AND r.title_key = 'sonarr:season:' || json_extract(${alias}.ref, '$.seriesId') || ':' || json_extract(${alias}.ref, '$.seasonNumber'))))`;
}

/** Anything but a replacement that has ended, for the title or for a season or episode that holds the same files. */
export function hasActiveReplacement(db: Db, titleKey: string): boolean {
  const title = db.prepare('SELECT ref FROM titles WHERE key = ?').get(titleKey) as { ref: string } | undefined;
  return !!db.prepare(`SELECT 1 FROM (SELECT ? AS key, ? AS ref) t WHERE ${underReplacementSql('t')}`).get(titleKey, title?.ref ?? null);
}

/** To inject in the connections: their address cannot change while a replacement depends on it. */
export function isReplacementRunning(db: Db, service: Service): boolean {
  return !!db.prepare(`SELECT 1 FROM replacements WHERE service = ? AND state ${ACTIVE_STATE_SQL}`).get(service);
}

export type ReplacementResult = 'replaced' | 'failed' | 'abandoned' | 'active';

/** The whole history, latest first; `result` keeps one outcome (or the ones still running), `offset` skips the first lines. */
export function listReplacements(db: Db, limit: number, opts: { offset?: number; result?: ReplacementResult } = {}): ReplacementView[] {
  const { offset = 0, result } = opts;
  const where = result === undefined ? '' : result === 'active' ? `WHERE state ${ACTIVE_STATE_SQL}` : 'WHERE state = ?';
  const params = result === undefined || result === 'active' ? [limit, offset] : [result, limit, offset];
  const rows = db.prepare(`SELECT * FROM replacements ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params) as Row[];
  return rows.map((row) => {
    const release = JSON.parse(row.candidate) as Partial<StoredRelease>;
    const worstScore = Math.min(row.announced_score, row.real_score ?? row.announced_score);
    const files = (JSON.parse(row.received_files ?? '[]') as Partial<ReceivedFileSummary>[]).map((f) => ({
      name: f.name ?? '',
      sizeBytes: f.sizeBytes ?? 0,
      score: f.score ?? 0,
      excludedReason: f.excludedReason ?? null,
    }));
    return {
      id: row.id,
      titleKey: row.title_key,
      title: row.title,
      service: row.service,
      state: row.state === 'forcing_import' ? 'importing' : row.state === 'starting' ? 'downloading' : row.state,
      progress: row.state === 'downloading' ? row.progress : null,
      releaseTitle: release.releaseTitle ?? null,
      indexer: row.indexer,
      oldSizeBytes: row.old_size_bytes,
      newSizeBytes: row.new_size_bytes,
      gainBytes: row.gain_bytes,
      announcedScore: row.announced_score,
      realScore: row.real_score,
      minScore: row.min_score,
      receivedFiles: files,
      canForce: row.state === 'needs_confirmation' && row.force_blocked === 0,
      redownloadRisk: !!release.upgradeAllowed && worstScore < (release.cutoffFormatScore ?? 0),
      monitoring: row.state === 'replaced' && row.stop_monitoring === 1 ? (row.monitoring_result ?? 'pending') : null,
      oldTorrent: row.state === 'replaced' && row.remove_old_torrent === 1 ? (row.old_torrent_result ?? 'pending') : null,
      reason: row.error,
      serviceMessage: row.service_message,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

/** The downloads of the replacements under way, as torrent hashes: no cleanup ever removes one. */
export function downloadsUnderReplacement(db: Db): Set<string> {
  const rows = db.prepare(`SELECT download_id FROM replacements WHERE state ${ACTIVE_STATE_SQL} AND download_id IS NOT NULL`).all() as { download_id: string }[];
  return new Set(rows.flatMap((r) => torrentHash(r.download_id) ?? []));
}
