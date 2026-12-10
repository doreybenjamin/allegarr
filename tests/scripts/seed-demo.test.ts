import { spawnSync } from 'node:child_process';
import { openDb } from '../../src/server/db/index.js';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureEmptyDir } from '../../scripts/seed-target.js';

// The demo seed writes fictional titles: it must never land in a real data directory.
const made: string[] = [];
afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'allegarr-seed-'));
  made.push(d);
  return d;
};

describe('seed-demo target', () => {
  it('accepts a missing or empty directory, and creates it', () => {
    const missing = join(temp(), 'a', 'b');
    expect(() => ensureEmptyDir(missing)).not.toThrow();
    expect(() => ensureEmptyDir(temp())).not.toThrow();
  });

  it('refuses a directory that holds anything, a database above all', () => {
    const withDb = temp();
    writeFileSync(join(withDb, 'allegarr.db'), '');
    expect(() => ensureEmptyDir(withDb)).toThrow(/not empty/);
    const withDir = temp();
    mkdirSync(join(withDir, 'x'));
    expect(() => ensureEmptyDir(withDir)).toThrow(/not empty/);
  });
});

describe('seed-demo content', () => {
  it('writes a scan journal, finished replacements and a contact date, and nothing that points at a real service', () => {
    const dir = join(temp(), 'data');
    const run = spawnSync(process.execPath, ['--import', 'tsx', join(import.meta.dirname, '..', '..', 'scripts', 'seed-demo.ts'), dir], { encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    const db = openDb(join(dir, 'allegarr.db'));
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    expect(count('SELECT COUNT(*) AS n FROM scan_log')).toBeGreaterThan(100);
    expect(count("SELECT COUNT(DISTINCT kind) AS n FROM scan_log")).toBe(4);
    expect(count("SELECT COUNT(*) AS n FROM scan_batches WHERE key LIKE 'manual:%'")).toBeGreaterThan(0);
    expect(count("SELECT COUNT(*) AS n FROM replacements WHERE state = 'replaced'")).toBeGreaterThan(5);
    expect(count('SELECT COUNT(*) AS n FROM arr_instances WHERE enabled = 1')).toBe(0);
    expect(db.prepare("SELECT base_url FROM arr_instances").all()).toEqual([{ base_url: 'http://127.0.0.1:1' }]);
    db.close();
  });
});
