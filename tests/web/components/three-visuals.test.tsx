import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CleanupTorrentView, ConnectionView, ReplacementView } from '../../../src/shared/types.js';
import { categoryShares } from '../../../src/web/components/CategoryBar.js';
import { cumulativeGain, GainCurve } from '../../../src/web/components/GainCurve.js';
import { tileOf } from '../../../src/web/pages/settings/HealthStrip.js';

const torrent = (category: string, sizeBytes: number, hash = category + sizeBytes): CleanupTorrentView => ({
  hash,
  name: hash,
  category,
  sizeBytes,
  seedingDays: 20,
  ratio: 1,
  trackerHost: null,
});

describe('categoryShares', () => {
  it('sorts by weight and folds the lightest into Autres past four colours', () => {
    const shares = categoryShares([torrent('a', 5), torrent('b', 4), torrent('c', 3), torrent('d', 2), torrent('e', 1), torrent('', 1, 'x')]);
    expect(shares.map((s) => s.name)).toEqual(['a', 'b', 'c', 'Autres']);
    expect(shares[3]).toMatchObject({ bytes: 4, count: 3, slot: 3 });
  });
});

const done = (gainBytes: number, day: number, over: Partial<ReplacementView> = {}) =>
  ({ state: 'replaced', gainBytes, updatedAt: new Date(2026, 10, day, 12).toISOString(), ...over }) as ReplacementView;

describe('cumulativeGain', () => {
  it('adds up the gain day after day and ignores what did not succeed', () => {
    const points = cumulativeGain([done(4, 10), done(6, 10), done(5, 12), done(9, 11, { state: 'failed' })]);
    expect(points.map((p) => p.total)).toEqual([10, 15]);
  });

  it('draws nothing before two days of results', () => {
    const { container } = render(<GainCurve list={[done(4, 10), done(6, 10)]} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('tileOf', () => {
  const connection = (over: Partial<ConnectionView>): ConnectionView => ({
    service: 'radarr',
    baseUrl: 'http://x',
    publicUrl: null,
    enabled: true,
    hasApiKey: true,
    lastTestedAt: null,
    lastTestOk: null,
    lastTestError: null,
    version: null,
    ...over,
  });
  const when = new Date(2026, 10, 10, 9).toISOString();

  it('says what each state is', () => {
    expect(tileOf('Radarr', undefined).text).toBe('Not connected');
    expect(tileOf('Radarr', connection({ enabled: false })).text).toBe('Disabled');
    expect(tileOf('Radarr', connection({})).text).toBe('Never tested');
    expect(tileOf('Radarr', connection({ lastTestOk: true, lastTestedAt: when, version: '5.1' }))).toMatchObject({ tone: 'ok' });
    expect(tileOf('Radarr', connection({ lastTestOk: false, lastTestedAt: when }))).toMatchObject({ tone: 'bad' });
  });

  it('writes one “v” before a version, whether or not the service sends its own', () => {
    for (const version of ['5.0.2', 'v5.0.2']) expect(tileOf('qBittorrent', connection({ lastTestOk: true, lastTestedAt: when, version })).text).toMatch(/^v5\.0\.2 · /);
  });
});
