import { describe, expect, it } from 'vitest';
import { ratioImpact, type RatioStanding } from '../../../src/server/selection/ratio-impact.js';

const GB = 1024 ** 3;
const now = new Date('2026-11-13T12:00:00Z');
const standing = (over: Partial<RatioStanding> = {}): RatioStanding => ({ ratio: 1.2, downloadedBytes: 300 * GB, minRatio: 1, enteredAt: '2026-11-10T12:00:00.000Z', ...over });

describe('ratioImpact', () => {
  it('computes the ratio once the cost is added to what was downloaded', () => {
    const impact = ratioImpact(18 * GB, standing(), now)!;
    expect(impact.before).toBe(1.2);
    expect(impact.after).toBeCloseTo((1.2 * 300) / 318, 5);
  });

  it('does not weigh the same cost the same at 4 and at 1.2', () => {
    const low = ratioImpact(18 * GB, standing({ ratio: 1.2, downloadedBytes: 300 * GB }), now)!;
    const high = ratioImpact(18 * GB, standing({ ratio: 4, downloadedBytes: 2000 * GB }), now)!;
    expect(low.level).toBe('tight');
    expect(high.level).toBe('comfortable');
  });

  it('says below the minimum when the result falls under it', () => {
    expect(ratioImpact(100 * GB, standing({ ratio: 1.05 }), now)!.level).toBe('below');
  });

  it('is tight under 1.2 times the minimum and comfortable from there', () => {
    expect(ratioImpact(0.0001 * GB, standing({ ratio: 1.19 }), now)!.level).toBe('tight');
    expect(ratioImpact(0.0001 * GB, standing({ ratio: 1.21 }), now)!.level).toBe('comfortable');
  });

  it('says nothing without a known cost or without a ratio entered', () => {
    expect(ratioImpact(null, standing(), now)).toBeNull();
    expect(ratioImpact(18 * GB, null, now)).toBeNull();
  });

  it('says nothing for a cost of 0: the ratio does not move', () => {
    expect(ratioImpact(0, standing(), now)).toBeNull();
  });

  it('marks an entry older than 14 days as to be checked', () => {
    expect(ratioImpact(1 * GB, standing({ enteredAt: '2026-10-30T12:00:00.000Z' }), now)!.stale).toBe(false);
    expect(ratioImpact(1 * GB, standing({ enteredAt: '2026-10-29T11:59:59.000Z' }), now)!.stale).toBe(true);
  });
});
