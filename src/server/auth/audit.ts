import type { AuditEvent } from '../../shared/audit-events.js';
import type { Db } from '../db/index.js';

export type { AuditEvent };

/** Details must never hold passwords, tokens, codes or secrets: callers pass identifiers and reasons only. */
export function audit(db: Db, event: AuditEvent, details: Record<string, string | number> = {}, now: Date = new Date()): void {
  db.prepare('INSERT INTO audit_log (at, event, details) VALUES (?, ?, ?)').run(now.toISOString(), event, JSON.stringify(details));
}
