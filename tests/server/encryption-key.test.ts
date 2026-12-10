import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { encryptSecret, decryptSecret } from '../../src/server/auth/crypto.js';
import { ENCRYPTION_KEY_FILE, ensureEncryptionKey, parseEncryptionKey } from '../../src/server/encryption-key.js';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'allegarr-key-'));
  made.push(dir);
  return dir;
};

describe('encryption key file', () => {
  it('creates a 32-byte key the first time and reuses it, with mode 0600', () => {
    const dir = temp();
    const first = ensureEncryptionKey(dir, null);
    const second = ensureEncryptionKey(dir, null);
    expect(first).toEqual(second);
    expect(first).toHaveLength(32);
    expect(statSync(join(dir, ENCRYPTION_KEY_FILE)).mode & 0o777).toBe(0o600);
    const round = decryptSecret(encryptSecret('secret-value', first, 'app_secrets:registry_token'), second, 'app_secrets:registry_token');
    expect(round).toBe('secret-value');
  });

  it('prefers the environment key and does not write a file', () => {
    const dir = temp();
    const fromEnv = parseEncryptionKey(Buffer.alloc(32, 7).toString('base64'));
    expect(ensureEncryptionKey(dir, fromEnv)).toEqual(fromEnv);
    expect(() => statSync(join(dir, ENCRYPTION_KEY_FILE))).toThrow();
  });

  it('refuses a file that is not a key, without quoting it', () => {
    const dir = temp();
    const path = join(dir, ENCRYPTION_KEY_FILE);
    writeFileSync(path, 'not-a-key\n');
    chmodSync(path, 0o600);
    expect(() => ensureEncryptionKey(dir, null)).toThrow(/not a 32-byte/);
    try {
      ensureEncryptionKey(dir, null);
    } catch (e) {
      expect((e as Error).message).not.toContain('not-a-key');
    }
    expect(readFileSync(path, 'utf8')).toBe('not-a-key\n');
  });

  it('keeps the key in a file of its own, on another volume, with mode 0600', () => {
    const data = temp();
    const volume = temp();
    const keyFile = join(volume, 'keys', 'allegarr.key');
    const first = ensureEncryptionKey(data, null, keyFile);
    expect(ensureEncryptionKey(data, null, keyFile)).toEqual(first);
    expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    expect(() => statSync(join(data, ENCRYPTION_KEY_FILE))).toThrow();
  });

  it('still lets the environment key win over the key file', () => {
    const volume = temp();
    const keyFile = join(volume, 'allegarr.key');
    const fromEnv = parseEncryptionKey(Buffer.alloc(32, 9).toString('base64'));
    expect(ensureEncryptionKey(temp(), fromEnv, keyFile)).toEqual(fromEnv);
    expect(() => statSync(keyFile)).toThrow();
  });

  it('refuses to start a new key when the old one is still in the data directory', () => {
    const data = temp();
    const old = ensureEncryptionKey(data, null);
    const keyFile = join(temp(), 'allegarr.key');
    expect(() => ensureEncryptionKey(data, null, keyFile)).toThrow(/move/i);
    expect(() => statSync(keyFile)).toThrow();
    expect(ensureEncryptionKey(data, null)).toEqual(old);
  });

  it('names the key file, not its contents, when it is not a key', () => {
    const keyFile = join(temp(), 'allegarr.key');
    writeFileSync(keyFile, 'not-a-key\n', { mode: 0o600 });
    expect(() => ensureEncryptionKey(temp(), null, keyFile)).toThrow(/allegarr\.key.*not a 32-byte/);
  });
});
