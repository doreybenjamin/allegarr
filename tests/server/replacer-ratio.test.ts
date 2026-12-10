import { describe, expect, it } from 'vitest';
import { listTrackers, addTracker, updateTracker } from '../../src/server/trackers/store.js';
import { GB, release } from './scanner/helpers.js';
import { harness } from './replacer-harness.js';

// A replacement that starts adds its cost to the downloaded volume of the tracker the user keeps a ratio for:
// what was uploaded stays, so the ratio follows without a new entry. The user can still correct it by hand.
const ENTERED = new Date('2026-06-01T12:00:00Z');

function withTracker(over: { privacy?: 'private' | 'public'; ratio?: boolean } = {}) {
  const h = harness();
  const t = addTracker(h.db, { name: 'Indexer', privacy: over.privacy ?? 'private' }, ENTERED);
  if (over.ratio !== false) updateTracker(h.db, t.id, { ratio: 2, downloadedGb: 100, minRatio: 1 }, ENTERED);
  return { h, id: t.id };
}

const tracker = (h: ReturnType<typeof harness>) => listTrackers(h.db, h.clock())[0]!;

describe('ratio kept up to date by a replacement', () => {
  it('adds the cost to the downloaded volume and lowers the ratio, uploaded total unchanged', async () => {
    const { h } = withTracker();
    h.state.releases = [release('g1', { score: 150, indexerId: 7, sizeBytes: 4 * GB })];
    await h.started();
    // 2 × 100 Go uploaded, 104 Go downloaded.
    expect(tracker(h).downloadedGb).toBeCloseTo(104);
    expect(tracker(h).ratio).toBeCloseTo(200 / 104);
    // The date of the entry is the user's: the result stays "to check" once it is old.
    expect(tracker(h).ratioEnteredAt).toBe(ENTERED.toISOString());
    expect(h.auditEvents().find((a) => a.event === 'tracker_ratio_adjusted')).toBeTruthy();
  });

  it('leaves the entry alone for a freeleech release, a public tracker, a tracker without entry, or a refused grab', async () => {
    const cases: { setup: Parameters<typeof withTracker>[0]; free?: boolean }[] = [{ setup: {}, free: true }, { setup: { privacy: 'public' } }, { setup: { ratio: false } }];
    for (const c of cases) {
      const { h } = withTracker(c.setup);
      h.state.releases = [release('g1', { score: 150, indexerId: 7, sizeBytes: 4 * GB, freeleech: c.free ?? false })];
      await h.started();
      expect(tracker(h).downloadedGb === null ? null : tracker(h).downloadedGb).toBe(c.setup?.ratio === false ? null : 100);
      expect(h.auditEvents().some((a) => a.event === 'tracker_ratio_adjusted')).toBe(false);
    }
  });

  it('does not touch it when the grab is refused', async () => {
    const { ArrError } = await import('../../src/server/arr/http.js');
    const { h } = withTracker();
    h.fake.grab.mockRejectedValueOnce(new ArrError('http', 'refus', 400));
    await expect(h.r.start(h.candidateId, { confirmLowerScore: false })).rejects.toBeDefined();
    expect(tracker(h).downloadedGb).toBeCloseTo(100);
  });
});
