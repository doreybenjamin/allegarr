import type { Service } from '../arr/types.js';
import type { Db } from '../db/index.js';
import type { ScanProgress } from '../../shared/types.js';
import { EPISODE_KEY_LIKE } from '../library/sync.js';
import { getSettings } from '../settings.js';
import { currentBatch, openManualBatch } from './batches.js';
import { batchKey, isInWindow, nextWindowStart } from './window.js';

const DAY_MS = 86_400_000;

/** Episode rows are left out of the counts: their season already counts. */
export function getProgress(db: Db, now: Date, timeZone: string): ScanProgress {
  const settings = getSettings(db);
  const staleBefore = new Date(now.getTime() - settings.rescanAfterDays * DAY_MS).toISOString();

  const total = (db.prepare('SELECT COUNT(*) AS n FROM titles WHERE key NOT LIKE ?').get(EPISODE_KEY_LIKE) as { n: number }).n;
  const scanned = (
    db
      .prepare("SELECT COUNT(*) AS n FROM titles WHERE key NOT LIKE ? AND scan_status = 'ok' AND last_scanned_at >= ?")
      .get(EPISODE_KEY_LIKE, staleBefore) as { n: number }
  ).n;
  const percent = total === 0 ? 0 : Math.floor((scanned * 100) / total);

  const batch = db.prepare('SELECT key, processed, planned, found, errors, finished_at FROM scan_batches ORDER BY id DESC LIMIT 1').get() as
    | { key: string; processed: number; planned: number; found: number; errors: number; finished_at: string | null }
    | undefined;
  const lastBatch = batch
    ? { key: batch.key, processed: batch.processed, planned: batch.planned, found: batch.found, errors: batch.errors, finishedAt: batch.finished_at }
    : null;

  const state = db.prepare('SELECT paused_reason, paused_detail, running_title_key, last_search_at FROM scan_state WHERE id = 1').get() as {
    paused_reason: 'manual' | 'errors' | null;
    paused_detail: string | null;
    running_title_key: string | null;
    last_search_at: string | null;
  };

  const open = currentBatch(db, now, settings, timeZone);
  const stoppable = open !== null && !open.batch?.finished_at;

  if (state.paused_reason) {
    return { scanned, total, percent, stoppable, lastBatch, state: { kind: 'paused', reason: state.paused_reason, detail: state.paused_detail } };
  }
  if (state.running_title_key) {
    const row = db.prepare('SELECT title FROM titles WHERE key = ?').get(state.running_title_key) as { title: string } | undefined;
    return { scanned, total, percent, stoppable, lastBatch, state: { kind: 'running', title: row?.title ?? state.running_title_key } };
  }
  // In the window with tonight's batch unfinished: the scan is going on, whatever the date of the next window.
  // Otherwise an open manual batch is.
  type Open = { planned: number; processed: number; finished_at: string | null; service: Service | null };
  const tonight = isInWindow(now, settings.windowStartHour, settings.windowEndHour, timeZone)
    ? (db.prepare('SELECT planned, processed, finished_at, service FROM scan_batches WHERE key = ?').get(batchKey(now, settings.windowStartHour, settings.windowEndHour, timeZone)) as Open | undefined)
    : undefined;
  const nightOpen = tonight && !tonight.finished_at && tonight.processed < tonight.planned ? tonight : undefined;
  const manual = nightOpen ? undefined : (openManualBatch(db) as Open | undefined);
  const running = nightOpen ?? (manual && manual.processed < manual.planned ? manual : undefined);
  if (running) {
    const dueMs = state.last_search_at ? Date.parse(state.last_search_at) + settings.searchPauseSeconds * 1000 : 0;
    return {
      scanned,
      total,
      percent,
      stoppable,
      lastBatch,
      state: { kind: 'scanning', nextSearchAt: new Date(Math.max(dueMs, now.getTime())).toISOString(), processed: running.processed, planned: running.planned, manual: !nightOpen, service: running.service },
    };
  }
  return {
    scanned,
    total,
    percent,
    stoppable,
    lastBatch,
    state: { kind: 'waiting', nextWindowAt: nextWindowStart(now, settings.windowStartHour, timeZone).toISOString() },
  };
}
