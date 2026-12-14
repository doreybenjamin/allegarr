import type { Db } from '../db/index.js';
import { audit } from './audit.js';
import { safeEqual } from './crypto.js';
import { deviceScope } from './device.js';
import { verifyDummy, verifyPassword } from './password.js';
import { ACCOUNT_SCOPE, clearAttempts, reserveAttempt, type Scope } from './rate-limit.js';
import { getAccount } from './setup.js';
import { checkSecondFactor } from './totp.js';

export type AuthResult = { ok: true } | { ok: false; retryAfterSeconds?: number };

export interface LoginInput {
  username: string;
  password: string;
  code?: string;
  ip: string;
  now: Date;
  /** The token of a browser that already signed in, see `device.ts`. */
  device?: string;
}

/**
 * Every failure (unknown user, wrong password, missing or wrong code) looks the same to the caller.
 * Delays and locks are returned, never slept: the caller answers right away.
 */
export async function authenticate(db: Db, key: Buffer, input: LoginInput): Promise<AuthResult> {
  const { ip, now } = input;
  const scopes: Scope[] = [{ scope: 'ip', id: ip }, deviceScope(db, key, input.device) ?? ACCOUNT_SCOPE];

  const gate = reserveAttempt(db, scopes, now);
  if (!gate.allowed) return { ok: false, retryAfterSeconds: gate.retryAfterSeconds };

  const row = getAccount(db);
  const knownUser = !!row?.password_hash && !!row.username && safeEqual(input.username.trim(), row.username);
  // One argon2 verification whatever the cause, so timing does not reveal the username.
  const verified = knownUser ? await verifyPassword(row!.password_hash!, input.password) : await verifyDummy(input.password);
  // The password may have changed during the verification: a session must never come from a password already replaced.
  const passwordOk = verified && getAccount(db)?.password_hash === row!.password_hash;

  // Only try the code once the password is right: a wrong password never burns a code.
  if (passwordOk && checkSecondFactor(db, key, input.code, now)) {
    clearAttempts(db, scopes);
    audit(db, 'login_success', { ip }, now);
    return { ok: true };
  }

  audit(db, 'login_failure', { ip, reason: !knownUser ? 'unknown_user' : !passwordOk ? 'bad_password' : 'bad_code' }, now);
  if (gate.locked) audit(db, 'login_locked', { ip, seconds: gate.delaySeconds }, now);
  return gate.delaySeconds > 0 ? { ok: false, retryAfterSeconds: gate.delaySeconds } : { ok: false };
}
