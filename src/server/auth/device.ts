import { createHmac, randomBytes } from 'node:crypto';
import type { Db } from '../db/index.js';
import { safeEqual, sha256Hex } from './crypto.js';
import type { Scope } from './rate-limit.js';
import { getAccount } from './setup.js';

/**
 * A browser that signed in once keeps a signed token. It opens nothing: it only gives that browser its own attempt count, so
 * that strangers feeding the shared count cannot delay the owner. The password hash is part of the signature, so a password
 * change or reset revokes every token.
 */
function sign(key: Buffer, nonce: string, passwordHash: string): string {
  return createHmac('sha256', key).update(`allegarr-device\0${nonce}\0${passwordHash}`).digest('base64url');
}

export function issueDeviceToken(db: Db, key: Buffer): string | null {
  const passwordHash = getAccount(db)?.password_hash;
  if (!passwordHash) return null;
  const nonce = randomBytes(16).toString('base64url');
  return `${nonce}.${sign(key, nonce, passwordHash)}`;
}

/** The attempt count of a recognised browser; null for a missing, forged or revoked token. */
export function deviceScope(db: Db, key: Buffer, token: string | undefined): Scope | null {
  const passwordHash = getAccount(db)?.password_hash;
  const [nonce, mac, ...rest] = token?.split('.') ?? [];
  if (!passwordHash || !nonce || !mac || rest.length > 0 || !safeEqual(mac, sign(key, nonce, passwordHash))) return null;
  return { scope: 'account', id: `device:${sha256Hex(nonce)}` };
}
