import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildDemo, prepareDemoDir } from '../../scripts/demo/build.js';
import { startFakeServices, type FakeServices } from '../../scripts/demo/services.js';
import { DB_FILENAME, openDb } from '../../src/server/db/index.js';

const made: string[] = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'allegarr-demo-'));
  made.push(dir);
  return dir;
};

let services: FakeServices;
let dir: string;
beforeAll(async () => {
  services = await startFakeServices({ radarr: 0, sonarr: 0, qbittorrent: 0, prowlarr: 0, tautulli: 0 });
  dir = join(temp(), 'demo');
  await buildDemo(dir, services.urls, new Date('2026-06-15T12:00:00Z'));
}, 60_000);
afterAll(async () => {
  await services?.close();
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('demo environment', () => {
  it('connects to the simulated services and gets its choices from a real scan of them', () => {
    const db = openDb(join(dir, DB_FILENAME));
    const one = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    expect(one('SELECT COUNT(*) AS n FROM arr_instances WHERE last_test_ok = 1')).toBe(2);
    expect(one('SELECT COUNT(*) AS n FROM integrations WHERE last_test_ok = 1')).toBe(3);
    expect(one('SELECT COUNT(DISTINCT title_key) AS n FROM candidates')).toBeGreaterThanOrEqual(12);
    expect(one("SELECT COUNT(*) AS n FROM candidates c JOIN titles t ON t.key = c.title_key WHERE t.service = 'sonarr'")).toBeGreaterThan(0);
    expect(one("SELECT COUNT(*) AS n FROM titles WHERE scan_status = 'error'")).toBe(0);
    expect(one("SELECT COUNT(*) AS n FROM replacements WHERE state = 'replaced'")).toBeGreaterThanOrEqual(5);
    db.close();
  });

  it('refuses every request that would change something', async () => {
    const attempts: [string, string][] = [
      ['POST', `${services.urls.radarr}/api/v3/release`],
      ['POST', `${services.urls.radarr}/api/v3/command`],
      ['DELETE', `${services.urls.radarr}/api/v3/movie/1`],
      ['DELETE', `${services.urls.sonarr}/api/v3/series/1`],
      ['PUT', `${services.urls.sonarr}/api/v3/episode/monitor`],
      ['POST', `${services.urls.qbittorrent}/api/v2/torrents/delete`],
    ];
    for (const [method, url] of attempts) expect((await fetch(url, { method })).status, `${method} ${url}`).toBe(405);
  });

  it('never empties a directory it did not create', () => {
    const real = temp();
    writeFileSync(join(real, 'allegarr.db'), 'a real database');
    expect(() => prepareDemoDir(real)).toThrow(/not a demo folder/);
    expect(() => prepareDemoDir(dir)).not.toThrow();
  });
});
