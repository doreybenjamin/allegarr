import { describe, expect, it } from 'vitest';
import { cachedCount, cachedRead } from '../../../src/server/library/read-cache.js';

describe('read cache', () => {
  it('drops expired entries instead of leaving them in the bucket', async () => {
    const scope = {};
    let now = 1_000;
    await cachedRead(scope, 'old', 100, async () => 'stale', () => now);
    await cachedRead(scope, 'live', 500, async () => 'keep', () => now);
    expect(cachedCount(scope)).toBe(2);
    now = 1_200;
    expect(await cachedRead(scope, 'live', 500, async () => 'fresh', () => now)).toBe('keep');
    expect(cachedCount(scope)).toBe(1);
  });
});

describe('read cache fallback', () => {
  it('answers with the last good read when a fresh one fails, until the stale window ends', async () => {
    const scope = {};
    let now = 1_000;
    await cachedRead(scope, 'list', 100, async () => 'good', () => now, 1_000);
    now = 1_200;
    const failing = async (): Promise<string> => {
      throw new Error('down');
    };
    expect(await cachedRead(scope, 'list', 100, failing, () => now, 1_000)).toBe('good');
    now = 2_500;
    await expect(cachedRead(scope, 'list', 100, failing, () => now, 1_000)).rejects.toThrow('down');
  });

  it('still throws when nothing was read before', async () => {
    await expect(cachedRead({}, 'list', 100, async () => Promise.reject(new Error('down')), () => 1, 1_000)).rejects.toThrow('down');
  });
});
