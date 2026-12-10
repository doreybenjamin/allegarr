import { randomBytes } from 'node:crypto';
import { generateSecret, generateURI, verifySync } from 'otplib';
import type { Db } from '../db/index.js';
import { audit } from './audit.js';
import { decryptSecret, encryptSecret, safeEqual, sha256Hex } from './crypto.js';
import { AuthError } from './errors.js';
import { confirmPassword, getAccount } from './setup.js';

const ISSUER = 'Allegarr';
/** Where the TOTP secret lives: it decrypts only there. */
export const TOTP_SECRET_CONTEXT = 'account:totp';
const RECOVERY_CODE_COUNT = 10;

// A window of one 30 s step either side of the current one.
const TOLERANCE_SECONDS = 30;

/** 80 random bits per code, shown as four groups of five hex characters. */
function newRecoveryCode(): string {
  return randomBytes(10).toString('hex').match(/.{5}/g)!.join('-');
}

const normalizeRecoveryCode = (code: string) => code.replace(/[\s-]/g, '').toLowerCase();
// Recovery codes are random with 80 bits, so a plain SHA-256 cannot be brute-forced.
const hashRecoveryCode = (code: string) => sha256Hex(normalizeRecoveryCode(code));

/** Returns the time step of a valid code that is newer than `lastStep`, or null. */
function checkTotp(secret: string, code: string, now: Date, lastStep: number | null): number | null {
  try {
    const result = verifySync({ secret, token: code, epoch: Math.floor(now.getTime() / 1000), epochTolerance: TOLERANCE_SECONDS });
    if (!result.valid || !('timeStep' in result)) return null;
    return result.timeStep > (lastStep ?? -1) ? result.timeStep : null;
  } catch {
    return null;
  }
}

/**
 * Checks the second factor of a login that already passed the password. Synchronous on purpose:
 * reading and recording the used step or code happen with no await in between, so a code cannot be replayed concurrently.
 * Returns true when two-factor authentication is not enabled.
 */
export function checkSecondFactor(db: Db, key: Buffer, code: string | undefined, now: Date): boolean {
  const row = getAccount(db) as { totp_enabled: number; encrypted_totp_secret: string | null; recovery_codes: string | null; totp_last_step: number | null } | undefined;
  if (!row?.totp_enabled) return true;
  const submitted = code?.trim();
  if (!submitted) return false;

  if (/^\d{6}$/.test(submitted)) {
    try {
      const step = checkTotp(decryptSecret(row.encrypted_totp_secret ?? '', key, TOTP_SECRET_CONTEXT), submitted, now, row.totp_last_step);
      if (step === null) return false;
      db.prepare('UPDATE account SET totp_last_step = ? WHERE id = 1').run(step);
      return true;
    } catch {
      return false;
    }
  }

  const hashes = JSON.parse(row.recovery_codes ?? '[]') as string[];
  const wanted = hashRecoveryCode(submitted);
  let index = -1;
  hashes.forEach((h, i) => {
    if (safeEqual(h, wanted) && index < 0) index = i; // no early exit: the loop always runs fully
  });
  if (index < 0) return false;
  hashes.splice(index, 1);
  db.prepare('UPDATE account SET recovery_codes = ? WHERE id = 1').run(JSON.stringify(hashes));
  audit(db, 'recovery_code_used', { remaining: hashes.length }, now);
  return true;
}

/**
 * Starts enrollment: stores an encrypted pending secret and the hashed recovery codes. Nothing is enforced
 * until the user proves they can produce a code. Recovery codes are returned once, in plaintext.
 */
export async function beginTotpEnrollment(db: Db, key: Buffer): Promise<{ uri: string; secret: string; recoveryCodes: string[] }> {
  const row = getAccount(db);
  if (!row?.password_hash) throw new AuthError('No account');
  if (row.totp_enabled === 1) throw new AuthError('Two-factor authentication is already enabled');

  const secret = generateSecret();
  const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
  db.prepare('UPDATE account SET encrypted_totp_secret = ?, recovery_codes = ?, totp_enabled = 0, totp_last_step = NULL WHERE id = 1').run(
    encryptSecret(secret, key, TOTP_SECRET_CONTEXT),
    JSON.stringify(recoveryCodes.map(hashRecoveryCode)),
  );
  return { uri: generateURI({ issuer: ISSUER, label: row.username!, secret }), secret, recoveryCodes };
}

export async function confirmTotpEnrollment(db: Db, key: Buffer, input: { code: string; now: Date }): Promise<void> {
  const row = getAccount(db) as { totp_enabled: number; encrypted_totp_secret: string | null } | undefined;
  if (!row?.encrypted_totp_secret || row.totp_enabled) throw new AuthError('No enrollment in progress');
  const step = checkTotp(decryptSecret(row.encrypted_totp_secret, key, TOTP_SECRET_CONTEXT), input.code.trim(), input.now, null);
  if (step === null) throw new AuthError('Invalid code');
  db.prepare('UPDATE account SET totp_enabled = 1, totp_last_step = ? WHERE id = 1').run(step);
  audit(db, 'totp_enabled', {}, input.now);
}

/** Needs the password and a code (TOTP or recovery): a session and a password alone must not drop the second factor. */
export async function disableTotp(db: Db, key: Buffer, input: { password: string; code: string; now: Date }): Promise<void> {
  await confirmPassword(db, input.password, input.now, () => checkSecondFactor(db, key, input.code, input.now));
  db.prepare('UPDATE account SET totp_enabled = 0, encrypted_totp_secret = NULL, recovery_codes = NULL, totp_last_step = NULL WHERE id = 1').run();
  audit(db, 'totp_disabled', {}, input.now);
}
