// Shared by the scanner tests: a scanner over fake connectors, with a clock the test moves.
import { ArrError } from '../../../src/server/arr/http.js';
import { openDb, type Db } from '../../../src/server/db/index.js';
import { syncLibrary } from '../../../src/server/library/sync.js';
import { getProgress } from '../../../src/server/scanner/progress.js';
import { Scanner } from '../../../src/server/scanner/scanner.js';
import { SearchGate } from '../../../src/server/scanner/search-gate.js';
import { updateSettings, type Settings } from '../../../src/server/settings.js';
import { GB, movieUnit, type FakeConnector } from './helpers.js';

export const PARIS = 'Europe/Paris';
export const NIGHT = '2026-06-10T00:30:00Z'; // 2:30 in Paris, inside the 2-6 window
export const NEXT_NIGHT = '2026-06-11T00:30:00Z';
export const unavailable = () => new ArrError('unreachable', 'Unreachable');

export function harness(connectors: FakeConnector[], start = NIGHT, settings: Partial<Settings> = {}, db: Db = openDb(':memory:')) {
  updateSettings(db, { searchPauseSeconds: 5, ...settings });
  let t = Date.parse(start);
  const clock = {
    set: (iso: string) => void (t = Date.parse(iso)),
    advance: (seconds: number) => void (t += seconds * 1000),
    now: () => new Date(t),
  };
  let active = connectors;
  // Waiting for the pause between searches moves the clock, as time would pass.
  const gate = new SearchGate({ db, now: clock.now, sleep: async (ms) => void (t += ms) });
  const make = () => new Scanner({ db, connectors: () => active, now: clock.now, timeZone: PARIS, gate });
  const scanner = make();
  return {
    db,
    clock,
    scanner,
    gate,
    make,
    setConnectors: (c: FakeConnector[]) => void (active = c),
    /** Ticks `n` times, `step` seconds apart (the pause between searches is 5 s here). */
    async ticks(n: number, step = 5) {
      for (let i = 0; i < n; i++) {
        await scanner.tick();
        clock.advance(step);
      }
    },
    sync: () => syncLibrary(db, connectors),
    progress: () => getProgress(db, clock.now(), PARIS),
    batch: () => db.prepare('SELECT * FROM scan_batches ORDER BY id DESC LIMIT 1').get() as Record<string, any>,
    title: (key: string) => db.prepare('SELECT * FROM titles WHERE key = ?').get(key) as Record<string, any> | undefined,
    candidates: (key: string) => (db.prepare('SELECT guid FROM candidates WHERE title_key = ? ORDER BY id').all(key) as { guid: string }[]).map((r) => r.guid),
  };
}

export const movies = (...sizesGb: number[]) => sizesGb.map((gb, i) => movieUnit(i + 1, { sizeBytes: gb * GB }));
export const daysAgo = (days: number, from = NIGHT) => new Date(Date.parse(from) - days * 86_400_000).toISOString();

