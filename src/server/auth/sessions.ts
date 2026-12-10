import { randomBytes } from 'node:crypto';
import type { Db } from '../db/index.js';
import { sha256Hex } from './crypto.js';

const DAY_MS = 86_400_000;
export const IDLE_EXPIRY_MS = 7 * DAY_MS;
export const ABSOLUTE_EXPIRY_MS = 30 * DAY_MS;

export interface SessionMeta {
  ip?: string;
  userAgent?: string;
}

export interface SessionInfo {
  id: number;
  createdAt: string;
  lastSeenAt: string;
  ip: string | null;
  userAgent: string | null;
}

export function createSession(db: Db, now: Date, meta: SessionMeta = {}): { token: string; id: number } {
  // 256 random bits: a plain SHA-256 is enough for storage, there is nothing to brute-force.
  const token = randomBytes(32).toString('base64url');
  const iso = now.toISOString();
  const result = db
    .prepare('INSERT INTO sessions (token_hash, created_at, last_seen_at, ip, user_agent) VALUES (?, ?, ?, ?, ?)')
    .run(sha256Hex(token), iso, iso, meta.ip ?? null, meta.userAgent ?? null);
  return { token, id: Number(result.lastInsertRowid) };
}

export function validateSession(db: Db, token: string, now: Date): { id: number } | null {
  // ISO timestamps compare chronologically as strings.
  const idleCutoff = new Date(now.getTime() - IDLE_EXPIRY_MS).toISOString();
  const absoluteCutoff = new Date(now.getTime() - ABSOLUTE_EXPIRY_MS).toISOString();
  return db.transaction(() => {
    db.prepare('DELETE FROM sessions WHERE last_seen_at < ? OR created_at < ?').run(idleCutoff, absoluteCutoff);
    if (!token) return null;
    const row = db.prepare('SELECT id FROM sessions WHERE token_hash = ?').get(sha256Hex(token)) as { id: number } | undefined;
    if (!row) return null;
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(now.toISOString(), row.id);
    return { id: row.id };
  })();
}

export function listSessions(db: Db): SessionInfo[] {
  return (
    db.prepare('SELECT id, created_at, last_seen_at, ip, user_agent FROM sessions ORDER BY id').all() as {
      id: number;
      created_at: string;
      last_seen_at: string;
      ip: string | null;
      user_agent: string | null;
    }[]
  ).map((r) => ({ id: r.id, createdAt: r.created_at, lastSeenAt: r.last_seen_at, ip: r.ip, userAgent: r.user_agent }));
}

export function revokeSession(db: Db, id: number): void {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
}

/** Every session but the one given: the one making the change stays signed in. */
export function revokeOtherSessions(db: Db, keepId: number): void {
  db.prepare('DELETE FROM sessions WHERE id != ?').run(keepId);
}

export function revokeAllSessions(db: Db): void {
  db.prepare('DELETE FROM sessions').run();
}
