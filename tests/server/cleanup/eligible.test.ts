import { describe, expect, it } from 'vitest';
import { readyToClean } from '../../../src/server/cleanup/eligible.js';
import type { QbitTorrent } from '../../../src/server/qbit/client.js';

const DAY = 86_400;
const t = (over: Partial<QbitTorrent> = {}): QbitTorrent => ({
  hash: 'a'.repeat(40),
  name: 'Film',
  sizeBytes: 10,
  complete: true,
  seedingSeconds: 30 * DAY,
  completedAt: 1,
  ratio: 1,
  category: 'radarr',
  trackerHost: 'tracker.example',
  ...over,
});
const rules = { seedMinDays: 30, categories: ['radarr', 'Sonarr'] };

describe('readyToClean', () => {
  it('keeps the finished torrents of the chosen categories that seeded long enough, longest first', () => {
    const list = [t({ hash: '1'.repeat(40) }), t({ hash: '2'.repeat(40), category: 'SONARR', seedingSeconds: 90 * DAY })];
    expect(readyToClean(list, rules).map((x) => x.hash)).toEqual(['2'.repeat(40), '1'.repeat(40)]);
  });

  it('leaves out a torrent under the days of seed, unfinished, or of another category', () => {
    expect(readyToClean([t({ seedingSeconds: 30 * DAY - 1 })], rules)).toEqual([]);
    expect(readyToClean([t({ complete: false })], rules)).toEqual([]);
    expect(readyToClean([t({ category: 'music' })], rules)).toEqual([]);
    expect(readyToClean([t({ category: '' })], rules)).toEqual([]);
    expect(readyToClean([t({ category: 'radarr-old' })], rules)).toEqual([]);
  });

  it('proposes nothing without a category', () => {
    expect(readyToClean([t()], { ...rules, categories: [] })).toEqual([]);
  });
});
