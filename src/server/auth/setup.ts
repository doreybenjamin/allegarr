import type { Db } from '../db/index.js';
import { audit } from './audit.js';
import { AuthError, SecondFactorError } from './errors.js';
import { assertPasswordPolicy, hashPassword, verifyDummy, verifyPassword } from './password.js';
import { CONFIRM_CODE_SCOPE, CONFIRM_SCOPE, clearAttempts, reserveAttempt } from './rate-limit.js';
import { revokeAllSessions } from './sessions.js';

interface AccountRow {
  username: string | null;
  password_hash: string | null;
}

export const getAccount = (db: Db) => db.prepare('SELECT * FROM account WHERE id = 1').get() as (AccountRow & Record<string, unknown>) | undefined;

// Databases with a creation in progress: hashing is slow, so a second call is refused instead of hashing too.
const creating = new WeakSet<Db>();

/**
 * Creates the only account, like the first launch of Radarr or Sonarr: no secret is asked. The first writer wins.
 * Hashing only happens while no account exists and never twice at once, so it is bounded by the first success.
 * The check is made again inside the transaction, after the (async) hashing, so two calls cannot both succeed.
 * Every refusal is the same error and writes nothing.
 */
export async function createAccount(
  db: Db,
  input: { username: string; password: string; ip?: string; now?: Date },
): Promise<void> {
  const refuse = () => new AuthError('Account already exists');
  if (getAccount(db)?.password_hash || creating.has(db)) throw refuse();
  const username = input.username.trim();
  if (username.length < 1 || username.length > 64) throw new AuthError('Username must be 1 to 64 characters');
  assertPasswordPolicy(input.password);
  creating.add(db);
  try {
    const passwordHash = await hashPassword(input.password);
    db.transaction(() => {
      if (getAccount(db)?.password_hash) throw refuse();
      db.prepare(
        'INSERT INTO account (id, username, password_hash) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET username = excluded.username, password_hash = excluded.password_hash',
      ).run(username, passwordHash);
      audit(db, 'account_created', { username }, input.now ?? new Date());
    })();
  } finally {
    creating.delete(db);
  }
}

/**
 * Checks the current password for sensitive changes. Wrong guesses have their own lockout, so a stolen session cannot be used to brute-force
 * the password, and failed logins from someone else do not block the owner.
 */
/**
 * With `alsoRequire`, a second check (the code of the second factor) must pass too before the count is cleared: both share one
 * attempt, also counted apart, so a right password never resets the count of wrong codes.
 */
export async function confirmPassword(db: Db, password: string, now: Date, alsoRequire?: () => boolean): Promise<void> {
  const scopes = alsoRequire ? [CONFIRM_SCOPE, CONFIRM_CODE_SCOPE] : [CONFIRM_SCOPE];
  const gate = reserveAttempt(db, scopes, now);
  if (!gate.allowed) throw new AuthError('Too many attempts', gate.retryAfterSeconds);
  const row = getAccount(db);
  const ok = row?.password_hash ? await verifyPassword(row.password_hash, password) : await verifyDummy(password);
  if (!ok) throw new AuthError('Invalid credentials', gate.delaySeconds > 0 ? gate.delaySeconds : undefined);
  if (alsoRequire && !alsoRequire()) throw new SecondFactorError(gate.delaySeconds > 0 ? gate.delaySeconds : undefined);
  clearAttempts(db, scopes);
}

export async function changePassword(db: Db, input: { current: string; next: string; now: Date }): Promise<void> {
  assertPasswordPolicy(input.next);
  await confirmPassword(db, input.current, input.now);
  const passwordHash = await hashPassword(input.next);
  db.transaction(() => {
    db.prepare('UPDATE account SET password_hash = ? WHERE id = 1').run(passwordHash);
    revokeAllSessions(db);
    audit(db, 'password_changed', {}, input.now);
  })();
}
