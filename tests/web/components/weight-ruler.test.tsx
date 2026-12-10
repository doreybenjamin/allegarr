import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { rulerScale, WeightRuler } from '../../../src/web/pages/settings/WeightRuler.js';

describe('rulerScale', () => {
  it('ends the ruler on a round number above the largest bound', () => {
    expect(rulerScale([8, 20])).toBe(30);
    expect(rulerScale([4])).toBe(10);
  });
});

describe('WeightRuler', () => {
  it('draws one band per resolution, from its minimum to its maximum', () => {
    const { container } = render(<WeightRuler bands={[{ label: '1080p', min: 4, max: 8 }, { label: '2160p', min: 12, max: 20 }]} />);
    const bands = container.querySelectorAll('rect[data-part="band"]');
    expect(bands.length).toBe(2);
    expect(container.textContent).toContain('2160p');
    expect(container.textContent).toContain('12 – 20 GB per hour');
  });

  it('leaves out a band whose values do not hold together', () => {
    const { container } = render(<WeightRuler bands={[{ label: '1080p', min: 9, max: 3 }, { label: '2160p', min: Number.NaN, max: 20 }]} />);
    expect(container.firstChild).toBeNull();
  });
});