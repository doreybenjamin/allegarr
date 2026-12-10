import { describe, expect, it } from 'vitest';
import { fakeConnector, movieUnit, GB } from './helpers.js';
import { harness, movies, unavailable } from './harness.js';

// The library is read from Radarr and Sonarr without waiting for the night: never the indexers.
const NOON = '2026-06-10T10:00:00Z';
const titles = (h: ReturnType<typeof harness>) => (h.db.prepare('SELECT key FROM titles ORDER BY key').all() as { key: string }[]).map((r) => r.key);

describe('library sync now', () => {
  it('lists the library and searches nothing', async () => {
    const radarr = fakeConnector('radarr', movies(10, 5));
    const h = harness([radarr], NOON);
    await h.scanner.syncLibraryNow();
    expect(titles(h)).toEqual(['radarr:movie:1', 'radarr:movie:2']);
    expect(radarr.calls).toEqual([]);
  });

  it('runs once a day', async () => {
    const radarr = fakeConnector('radarr', movies(10));
    const h = harness([radarr], NOON);
    await h.scanner.syncIfDue();
    radarr.list = movies(10, 5);
    h.clock.advance(23 * 3600);
    await h.scanner.syncIfDue();
    expect(titles(h)).toEqual(['radarr:movie:1']);
    h.clock.advance(2 * 3600);
    await h.scanner.syncIfDue();
    expect(titles(h)).toEqual(['radarr:movie:1', 'radarr:movie:2']);
  });

  it('changes nothing when a listing fails, and keeps the shrink guard', async () => {
    const big = Array.from({ length: 30 }, (_, i) => movieUnit(i + 1, { sizeBytes: GB }));
    const radarr = fakeConnector('radarr', big);
    const h = harness([radarr], NOON);
    await h.scanner.syncLibraryNow();
    radarr.list = unavailable();
    await h.scanner.syncLibraryNow();
    expect(titles(h)).toHaveLength(30);
    radarr.list = big.slice(0, 5);
    await h.scanner.syncLibraryNow();
    expect(titles(h)).toHaveLength(30);
    expect(h.progress().state).toMatchObject({ kind: 'paused', reason: 'errors' });
  });

  it('never runs during a scan search: it waits for the scanner', async () => {
    const radarr = fakeConnector('radarr', movies(10));
    const h = harness([radarr]);
    await h.sync();
    const order: string[] = [];
    let finish!: () => void;
    const search = radarr.search.bind(radarr);
    radarr.search = async (ref) => {
      order.push('search starts');
      await new Promise<void>((r) => (finish = r));
      order.push('search ends');
      return search(ref);
    };
    const list = radarr.listUnits.bind(radarr);
    radarr.listUnits = async () => {
      order.push('listing');
      return list();
    };
    const tick = h.scanner.tick();
    for (let i = 0; i < 20 && !order.includes('search starts'); i++) await new Promise((r) => setTimeout(r, 0));
    const sync = h.scanner.syncLibraryNow();
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    finish();
    await Promise.all([tick, sync]);
    expect(order.slice(-3)).toEqual(['search starts', 'search ends', 'listing']);
  });
});
