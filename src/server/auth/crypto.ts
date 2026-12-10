import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const IV_BYTES = 12;
const TAG_BYTES = 16;
const PREFIX = 'v2:';

/**
 * AES-256-GCM. The blob is `v2:` then base64 of nonce | auth tag | ciphertext. `context` says where the secret lives (its table,
 * its service, the address it was saved for) and is authenticated with it: a blob copied to another row, or a row whose address
 * was changed behind Allegarr's back, no longer decrypts, so the secret is never sent where it was not saved for.
 */
export function encryptSecret(plain: string, key: Buffer, context: string): string {
  if (key.length !== 32) throw new Error('Encryption key must be 32 bytes');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

function open(raw: Buffer, key: Buffer, context: string | null): string {
  if (key.length !== 32) throw new Error('bad key');
  if (raw.length < IV_BYTES + TAG_BYTES) throw new Error('short blob');
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES));
  if (context !== null) decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
}

export function decryptSecret(blob: string, key: Buffer, context: string): string {
  try {
    if (!blob.startsWith(PREFIX)) throw new Error('unbound blob');
    return open(Buffer.from(blob.slice(PREFIX.length), 'base64'), key, context);
  } catch {
    // Never leak which step failed, nor any part of the input.
    throw new Error('Unable to decrypt secret');
  }
}

/** True for a blob written before secrets were bound to their place. Only the upgrade at start-up reads those. */
export const isLegacySecret = (blob: string): boolean => !blob.startsWith(PREFIX);

/** Reads a blob written before secrets were bound to their place, so that the upgrade at start-up can bind it. */
export function decryptLegacySecret(blob: string, key: Buffer): string {
  try {
    if (!isLegacySecret(blob)) throw new Error('not legacy');
    return open(Buffer.from(blob, 'base64'), key, null);
  } catch {
    throw new Error('Unable to decrypt secret');
  }
}

export const sha256Hex = (value: string): string => createHash('sha256').update(value).digest('hex');

/** Constant-time comparison of two strings, whatever their lengths. */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}
