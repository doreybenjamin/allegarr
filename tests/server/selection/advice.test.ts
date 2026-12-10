import { describe, expect, it } from 'vitest';
import { bestTradeoff, type TradeoffChoice } from '../../../src/server/selection/advice.js';

const GB = 1024 ** 3;
const c = (id: number, over: Partial<TradeoffChoice> = {}): TradeoffChoice => ({ id, gainBytes: 20 * GB, downloadCostBytes: 10 * GB, freeleech: false, lowerScore: false, outOfRange: false, ...over });

describe('bestTradeoff', () => {
  it('names the choice that frees the most space for each gigabyte counted, when it is not already the first', () => {
    // 20 for 30 counted, then 15 for 5 counted: the second frees three times what it costs.
    expect(bestTradeoff([c(1, { downloadCostBytes: 30 * GB }), c(2, { gainBytes: 15 * GB, downloadCostBytes: 5 * GB })])).toBe(2);
  });

  it('prefers a choice that costs nothing, the larger gain first', () => {
    expect(bestTradeoff([c(1), c(2, { gainBytes: 5 * GB, freeleech: true, downloadCostBytes: 0 }), c(3, { gainBytes: 8 * GB, freeleech: true, downloadCostBytes: 0 })])).toBe(3);
  });

  it('names nothing when the first choice is already the best, or there is only one', () => {
    expect(bestTradeoff([c(1, { downloadCostBytes: 2 * GB }), c(2)])).toBeNull();
    expect(bestTradeoff([c(1)])).toBeNull();
    expect(bestTradeoff([])).toBeNull();
  });

  it('never advises a choice with a lower score, out of range, without gain, or whose cost is unknown', () => {
    expect(bestTradeoff([c(1), c(2, { downloadCostBytes: 0, freeleech: true, lowerScore: true })])).toBeNull();
    expect(bestTradeoff([c(1), c(2, { downloadCostBytes: 0, freeleech: true, outOfRange: true })])).toBeNull();
    expect(bestTradeoff([c(1), c(2, { downloadCostBytes: 0, freeleech: true, gainBytes: -GB })])).toBeNull();
    expect(bestTradeoff([c(1), c(2, { downloadCostBytes: null })])).toBeNull();
  });

  it('may advise when the first choice has no known cost', () => {
    expect(bestTradeoff([c(1, { downloadCostBytes: null }), c(2)])).toBe(2);
  });
});
