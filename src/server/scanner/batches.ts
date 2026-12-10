import type { Service } from '../arr/types.js';
import type { Db } from '../db/index.js';
import type { Settings } from '../settings.js';
import { batchKey, isInWindow } from './window.js';

// The batches of the scan: one per night, keyed by its local date, and manual ones, keyed `manual:<ISO start>`.

export const MANUAL_PREFIX = 'manual:';

export interface BatchRow {
  key: string;
  planned: number;
  processed: number;
  finished_at: string | null;
  /** JSON array of the services listed at the start of the batch; null until then. */
  listed_services: string | null;
  /** The one service a manual batch scans; null for a night batch, which scans both. */
  service: Service | null;
}

const COLUMNS = 'key, planned, processed, finished_at, listed_services, service';

export function openManualBatch(db: Db): BatchRow | undefined {
  return db.prepare(`SELECT ${COLUMNS} FROM scan_batches WHERE key LIKE '${MANUAL_PREFIX}%' AND finished_at IS NULL ORDER BY id DESC LIMIT 1`).get() as BatchRow | undefined;
}

/** In the window, the night batch runs until it is finished, even before its first tick has created it. */
export function nightBatchRunning(db: Db, now: Date, settings: Settings, timeZone: string): boolean {
  if (!isInWindow(now, settings.windowStartHour, settings.windowEndHour, timeZone)) return false;
  const night = db.prepare('SELECT finished_at FROM scan_batches WHERE key = ?').get(batchKey(now, settings.windowStartHour, settings.windowEndHour, timeZone)) as
    | { finished_at: string | null }
    | undefined;
  return !night?.finished_at;
}

/**
 * The batch a tick works on: the night batch while it runs (`batch` undefined until its first tick creates it), otherwise
 * the open manual batch, whatever the hour. null when there is neither.
 */
export function currentBatch(db: Db, now: Date, settings: Settings, timeZone: string): { key: string; batch: BatchRow | undefined; night: boolean } | null {
  if (nightBatchRunning(db, now, settings, timeZone)) {
    const key = batchKey(now, settings.windowStartHour, settings.windowEndHour, timeZone);
    return { key, batch: db.prepare(`SELECT ${COLUMNS} FROM scan_batches WHERE key = ?`).get(key) as BatchRow | undefined, night: true };
  }
  const manual = openManualBatch(db);
  return manual ? { key: manual.key, batch: manual, night: false } : null;
}
