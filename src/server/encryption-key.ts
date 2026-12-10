import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { assertWritableDir } from './data-dir.js';

/** File in the data directory. Mode 0600: the process user can read it, and nobody else. */
export const ENCRYPTION_KEY_FILE = 'encryption.key';

const KEY_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export function parseEncryptionKey(raw: string): Buffer {
  const value = raw.trim();
  if (!KEY_PATTERN.test(value) || Buffer.from(value, 'base64').length !== 32) {
    throw new Error('ALLEGARR_ENCRYPTION_KEY must be 32 bytes encoded in base64');
  }
  return Buffer.from(value, 'base64');
}

/**
 * The key that encrypts secrets at rest. An environment value wins. Otherwise the key file is read, or created on the first
 * start: `keyFile` when given (a path on another volume keeps a copy of the database from carrying its key), else the file in the
 * data directory. The file contents are never put in an error.
 */
export function ensureEncryptionKey(dataDir: string, fromEnv: Buffer | null, keyFile: string | null = null): Buffer {
  if (fromEnv) return fromEnv;
  const legacy = join(dataDir, ENCRYPTION_KEY_FILE);
  const path = keyFile ?? legacy;
  const name = keyFile ? basename(keyFile) : ENCRYPTION_KEY_FILE;
  const where = keyFile ? 'the key file' : 'the data directory';
  if (existsSync(path)) {
    let text = '';
    try {
      text = readFileSync(path, 'utf8');
    } catch {
      throw new Error(`Cannot read ${name} in ${where}.`);
    }
    try {
      return parseEncryptionKey(text);
    } catch {
      throw new Error(`${name} in ${where} is not a 32-byte base64 key.`);
    }
  }
  // A new key next to a database that the old one encrypted would make its stored secrets unreadable.
  if (path !== legacy && existsSync(legacy)) {
    throw new Error(`${ENCRYPTION_KEY_FILE} still exists in the data directory: move it to ${name} instead of starting a new key.`);
  }
  assertWritableDir(dirname(path));
  const key = randomBytes(32);
  writeFileSync(path, key.toString('base64') + '\n', { mode: 0o600 });
  chmodSync(path, 0o600);
  return key;
}
