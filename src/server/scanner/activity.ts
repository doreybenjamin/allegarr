import type { Service } from '../arr/types.js';
import type { Db } from '../db/index.js';
import type { ScanBatchDetailResponse, ScanBatchesResponse, ScanBatchView, ScanEntryView } from '../../shared/types.js';
import { MANUAL_PREFIX } from './batches.js';

// What the Activity page and the overview tell about the scan: its batches, and what each did with each title.

interface BatchRow {
  id: number;
  key: string;
  service: Service | null;
  started_at: string;
  finished_at: string | null;
  planned: number;
  processed: number;
  found: number;
  errors: number;
}

const COLUMNS = 'id, key, service, started_at, finished_at, planned, processed, found, errors';
const MAX_ENTRIES = 500;

const toView = (r: BatchRow): ScanBatchView => ({
  id: r.id,
  kind: r.key.startsWith(MANUAL_PREFIX) ? 'manual' : 'night',
  service: r.service,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
  planned: r.planned,
  processed: r.processed,
  found: r.found,
  errors: r.errors,
});

/** The batches, latest first. */
export function listBatches(db: Db, limit: number, offset: number): ScanBatchesResponse {
  const rows = db.prepare(`SELECT ${COLUMNS} FROM scan_batches ORDER BY id DESC LIMIT ? OFFSET ?`).all(limit, offset) as BatchRow[];
  const total = (db.prepare('SELECT COUNT(*) AS n FROM scan_batches').get() as { n: number }).n;
  return { batches: rows.map(toView), total };
}

/** A batch with its lines in the order the titles were scanned; null if there is no such batch. */
export function batchDetail(db: Db, id: number): ScanBatchDetailResponse | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM scan_batches WHERE id = ?`).get(id) as BatchRow | undefined;
  if (!row) return null;
  const entries = (
    db.prepare('SELECT id, title, service, at, kind, candidates, message FROM scan_log WHERE batch_key = ? ORDER BY id LIMIT ?').all(row.key, MAX_ENTRIES) as {
      id: number;
      title: string;
      service: Service;
      at: string;
      kind: ScanEntryView['result'];
      candidates: number;
      message: string | null;
    }[]
  ).map((e): ScanEntryView => ({ id: e.id, title: e.title, service: e.service, at: e.at, result: e.kind, candidates: e.candidates, message: e.message }));
  return { batch: toView(row), entries };
}
