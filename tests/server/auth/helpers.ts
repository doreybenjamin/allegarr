import { createCipheriv } from 'node:crypto';
import { openDb, type Db } from '../../../src/server/db/index.js';
import { createAccount } from '../../../src/server/auth/setup.js';

export const KEY = Buffer.alloc(32, 7);
export const PASSWORD = 'correct horse battery';
export const T0 = new Date('2026-11-06T12:00:00.000Z');
export const at = (base: Date, seconds: number) => new Date(base.getTime() + seconds * 1000);

export async function dbWithAccount(): Promise<Db> {
  const db = openDb(':memory:');
  await createAccount(db, { username: 'admin', password: PASSWORD });
  return db;
}

export const login = (code?: string, overrides: Record<string, unknown> = {}) => ({
  username: 'admin',
  password: PASSWORD,
  ip: '203.0.113.9',
  now: T0,
  ...(code === undefined ? {} : { code }),
  ...overrides,
});

/** A blob as Allegarr wrote it before secrets were bound to their place: base64 of nonce | tag | ciphertext, no associated data. */
export function legacyBlob(plain: string, key: Buffer): string {
  const iv = Buffer.alloc(12, 3);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}
