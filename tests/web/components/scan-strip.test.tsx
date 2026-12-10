import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ScanBatchView } from '../../../src/shared/types.js';
import { barHeights, ScanStrip } from '../../../src/web/components/ScanStrip.js';

const batch = (over: Partial<ScanBatchView>): ScanBatchView => ({
  id: 1,
  kind: 'night',
  service: null,
  startedAt: new Date(2026, 10, 10, 2).toISOString(),
  finishedAt: new Date(2026, 10, 10, 3).toISOString(),
  planned: 40,
  processed: 40,
  found: 4,
  errors: 0,
  ...over,
});

describe('barHeights', () => {
  it('scales every passage to the longest one and keeps what was found inside what was processed', () => {
    const [a, b] = barHeights([batch({ processed: 40, found: 10 }), batch({ processed: 20, found: 30 })], 40);
    expect(a).toEqual({ total: 40, found: 10, errors: 0 });
    expect(b?.total).toBe(20);
    expect(b?.found).toBe(20);
  });

  it('keeps a passage that processed something visible', () => {
    expect(barHeights([batch({ processed: 400 }), batch({ processed: 1, found: 0 })], 40)[1]?.total).toBe(1);
  });
});

describe('ScanStrip', () => {
  it('draws the oldest passage first, one bar each, and says what it shows', () => {
    const { container } = render(<ScanStrip batches={[batch({ id: 2 }), batch({ id: 1, kind: 'manual', service: 'radarr' })]} />);
    const bars = container.querySelectorAll('rect[data-part="run"]');
    expect(bars.length).toBe(2);
    expect(bars[0]?.getAttribute('data-kind')).toBe('manual');
    expect(container.textContent).toContain('2 recent batches');
  });

  it('renders nothing without a passage', () => {
    const { container } = render(<ScanStrip batches={[]} />);
    expect(container.firstChild).toBeNull();
  });
});
