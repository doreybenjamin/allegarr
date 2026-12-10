import type { Db } from '../db/index.js';

// What the scan did with each title of a batch. Only the last batches keep their lines.

export type ScanLogKind = 'found' | 'none' | 'error' | 'gone';

export const KEPT_BATCHES = 30;
const MAX_MESSAGE_LENGTH = 500;

export interface ScanLogEntry {
  batchKey: string;
  titleKey: string;
  title: string;
  service: 'radarr' | 'sonarr';
  at: string;
  kind: ScanLogKind;
  candidates?: number;
  /** Already sanitized by the scanner: it never holds a key, an address or a response body. */
  message?: string;
}

export function logScan(db: Db, entry: ScanLogEntry): void {
  db.prepare('INSERT INTO scan_log (batch_key, title_key, title, service, at, kind, candidates, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    entry.batchKey,
    entry.titleKey,
    entry.title,
    entry.service,
    entry.at,
    entry.kind,
    entry.candidates ?? 0,
    entry.message?.slice(0, MAX_MESSAGE_LENGTH) ?? null,
  );
}

/** Drops the lines of every batch but the last ones. Runs in the transaction that starts a batch. */
export function pruneScanLog(db: Db): void {
  db.prepare('DELETE FROM scan_log WHERE batch_key NOT IN (SELECT key FROM scan_batches ORDER BY id DESC LIMIT ?)').run(KEPT_BATCHES);
}
