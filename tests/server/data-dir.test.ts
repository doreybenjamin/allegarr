import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertWritableDir } from '../../src/server/data-dir.js';
import { ENCRYPTION_KEY_FILE, ensureEncryptionKey } from '../../src/server/encryption-key.js';
import { startServer } from '../../src/server/main.js';

// A folder owned by another user cannot be made on every platform: the access check itself is refused.
const refused = vi.hoisted(() => new Set<string>());
vi.mock('node:fs', async (orig) => {
  const real = await orig<typeof import('node:fs')>();
  return {
    ...real,
    accessSync: (path: string, mode?: number) => {
      if (refused.has(path)) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      real.accessSync(path, mode);
    },
  };
});

const made: string[] = [];
afterEach(() => {
  refused.clear();
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'allegarr-dir-'));
  made.push(dir);
  return dir;
};

describe('a folder Allegarr must write to', () => {
  it('accepts a writable folder, creating it when missing', () => {
    const dir = join(temp(), 'config');
    assertWritableDir(dir);
    expect(existsSync(dir)).toBe(true);
  });

  it('says which folder is refused and how to give it to the process user', () => {
    const dir = temp();
    refused.add(dir);
    expect(() => assertWritableDir(dir)).toThrow(`Allegarr cannot write to ${dir}`);
    expect(() => assertWritableDir(dir)).toThrow(/sudo chown -R \d+:\d+ <folder>/);
  });

  it('stops the start with that explanation, before any key is written', async () => {
    const dir = temp();
    refused.add(dir);
    const env = { ALLEGARR_PUBLIC_ORIGIN: 'https://allegarr.example.com', DATA_DIR: dir };
    await expect(startServer(env, { port: 0, hostname: '127.0.0.1', log: () => undefined })).rejects.toThrow(/sudo chown -R/);
    expect(existsSync(join(dir, ENCRYPTION_KEY_FILE))).toBe(false);
  });

  it('explains a refused key volume too', () => {
    const volume = temp();
    refused.add(volume);
    expect(() => ensureEncryptionKey(temp(), null, join(volume, 'allegarr.key'))).toThrow(/sudo chown -R/);
    expect(existsSync(join(volume, 'allegarr.key'))).toBe(false);
  });
});
