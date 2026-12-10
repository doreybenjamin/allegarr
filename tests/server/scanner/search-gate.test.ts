import { describe, expect, it } from 'vitest';
import { openDb } from '../../../src/server/db/index.js';
import { SearchGate } from '../../../src/server/scanner/search-gate.js';
import { updateSettings } from '../../../src/server/settings.js';

// One search at a time on the indexers, whoever asks, with the pause of the settings between two.
function gateHarness(pauseSeconds = 30) {
  const db = openDb(':memory:');
  updateSettings(db, { searchPauseSeconds: pauseSeconds });
  let t = Date.parse('2026-06-10T12:00:00Z');
  const slept: number[] = [];
  const gate = new SearchGate({
    db,
    now: () => new Date(t),
    sleep: async (ms) => {
      slept.push(ms);
      t += ms;
    },
  });
  const lastSearch = () => (db.prepare('SELECT last_search_at FROM scan_state WHERE id = 1').get() as { last_search_at: string | null }).last_search_at;
  return { db, gate, slept, lastSearch, advance: (ms: number) => void (t += ms), at: () => t };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('search gate', () => {
  it('stamps the last search before the call and again when it ends', async () => {
    const h = gateHarness();
    let during: string | null = null;
    await h.gate.run(async () => {
      during = h.lastSearch();
      h.advance(90_000);
    });
    expect(during).toBe('2026-06-10T12:00:00.000Z');
    expect(h.lastSearch()).toBe('2026-06-10T12:01:30.000Z');
  });

  it('makes a user search wait for the pause instead of failing', async () => {
    const h = gateHarness(30);
    await h.gate.run(async () => undefined);
    h.advance(10_000);
    await h.gate.run(async () => undefined);
    expect(h.slept).toEqual([20_000]);
  });

  it('runs two searches asked together one after the other, the pause between them', async () => {
    const h = gateHarness(30);
    const order: string[] = [];
    const first = deferred();
    const a = h.gate.run(async () => {
      order.push('a:start');
      await first.promise;
      order.push('a:end');
    });
    const b = h.gate.run(async () => {
      order.push(`b:start@${h.at()}`);
    });
    await Promise.resolve();
    expect(order).toEqual(['a:start']);
    first.resolve();
    await Promise.all([a, b]);
    expect(order).toEqual(['a:start', 'a:end', `b:start@${Date.parse('2026-06-10T12:00:30Z')}`]);
  });

  it('lets the scan skip its turn, without waiting, while a search runs or during the pause', async () => {
    const h = gateHarness(30);
    const first = deferred();
    const running = h.gate.run(() => first.promise);
    expect(await h.gate.tryRun(async () => 'scan')).toBeNull();
    first.resolve();
    await running;
    expect(await h.gate.tryRun(async () => 'scan')).toBeNull();
    h.advance(30_000);
    expect(await h.gate.tryRun(async () => 'scan')).toEqual({ value: 'scan' });
    expect(h.slept).toEqual([]);
  });

  it('frees the gate when a search fails', async () => {
    const h = gateHarness(5);
    await expect(h.gate.run(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    h.advance(5_000);
    expect(await h.gate.tryRun(async () => 1)).toEqual({ value: 1 });
  });
});
