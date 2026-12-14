import type { Db } from '../db/index.js';

export interface Scope {
  scope: 'ip' | 'account';
  id: string;
  /** Only delays, never locks: a count that anyone can feed must not let them keep the owner out. */
  throttleOnly?: boolean;
}

// Every login from a browser not seen before counts here, from any address. It slows down guesses spread over many addresses (one every 15 s at most once
// they pile up) but never locks: otherwise a few requests from anyone would keep the owner out for good.
export const ACCOUNT_SCOPE: Scope = { scope: 'account', id: 'account', throttleOnly: true };
// Password confirmations inside a session have their own count: failed logins from anyone else never block the owner there.
export const CONFIRM_SCOPE: Scope = { scope: 'account', id: 'confirm' };
// Wrong second-factor codes: only a right password with a right code clears them, never a confirmation of the password alone.
export const CONFIRM_CODE_SCOPE: Scope = { scope: 'account', id: 'confirm-code' };

// Delay after the 1st..4th consecutive failure; the 5th and later lock, or keep the last delay for a throttle-only scope.
const DELAYS_SECONDS = [0, 2, 5, 15];
export const MAX_FAILURES = DELAYS_SECONDS.length + 1;
export const LOCK_SECONDS = 15 * 60;
// A failure older than this no longer counts. Inside the window the escalation (and the relock after a lock expires) is immediate.
export const FAILURE_DECAY_MS = 60 * 60 * 1000;

export type Gate = { allowed: false; retryAfterSeconds: number } | { allowed: true; delaySeconds: number; locked: boolean };

interface Row {
  failures: number;
  last_failure_at: string | null;
  locked_until: string | null;
}

/**
 * Checks the delay or lock on every scope and, if none applies, counts an attempt right away.
 * Counting before the (slow, async) password check means parallel guesses see each other's delay.
 * A refused attempt neither counts nor extends the delay. The caller clears the scopes on success.
 */
export function reserveAttempt(db: Db, scopes: Scope[], now: Date): Gate {
  return db.transaction((): Gate => {
    const get = db.prepare('SELECT failures, last_failure_at, locked_until FROM login_attempts WHERE scope = ? AND identifier = ?');
    const rows = scopes.map((s) => {
      const row = get.get(s.scope, s.id) as Row | undefined;
      const stale = !row?.last_failure_at || now.getTime() - Date.parse(row.last_failure_at) > FAILURE_DECAY_MS;
      return row && !stale ? row : { failures: 0, locked_until: null };
    });

    const remaining = Math.max(0, ...rows.map((r) => (r.locked_until ? Math.ceil((Date.parse(r.locked_until) - now.getTime()) / 1000) : 0)));
    if (remaining > 0) return { allowed: false, retryAfterSeconds: remaining };

    const upsert = db.prepare(
      `INSERT INTO login_attempts (scope, identifier, failures, last_failure_at, locked_until) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (scope, identifier) DO UPDATE SET failures = excluded.failures, last_failure_at = excluded.last_failure_at, locked_until = excluded.locked_until`,
    );
    let delaySeconds = 0;
    let locked = false;
    scopes.forEach((s, i) => {
      const failures = rows[i]!.failures + 1;
      const isLock = failures >= MAX_FAILURES && !s.throttleOnly;
      const delay = isLock ? LOCK_SECONDS : DELAYS_SECONDS[Math.min(failures, DELAYS_SECONDS.length) - 1]!;
      locked ||= isLock;
      delaySeconds = Math.max(delaySeconds, delay);
      upsert.run(s.scope, s.id, failures, now.toISOString(), delay > 0 ? new Date(now.getTime() + delay * 1000).toISOString() : null);
    });
    return { allowed: true, delaySeconds, locked };
  })();
}

export function clearAttempts(db: Db, scopes: Scope[]): void {
  const del = db.prepare('DELETE FROM login_attempts WHERE scope = ? AND identifier = ?');
  db.transaction(() => scopes.forEach((s) => del.run(s.scope, s.id)))();
}
