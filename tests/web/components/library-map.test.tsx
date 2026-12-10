import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { OverviewResponse } from '../../../src/shared/types.js';
import { LibraryMap, mapCells } from '../../../src/web/components/overview/LibraryMap.js';

describe('mapCells', () => {
  it('gives one square a title when the library is small', () => {
    expect(mapCells(100, 7, 2)).toEqual({ per: 1, cells: { replaced: 2, replaceable: 7, kept: 91 } });
  });

  it('groups titles per square on a large library, and keeps a small state visible', () => {
    const { per, cells } = mapCells(4000, 3, 0);
    expect(per).toBe(10);
    expect(cells.replaceable).toBe(1);
    expect(cells.replaced + cells.replaceable + cells.kept).toBe(400);
  });
});

const data = {
  library: { films: { count: 20, bytes: 1 }, series: { count: 10, bytes: 1 } },
  gained: { bytes: 5, count: 2 },
  services: [],
  recoverableBytes: 1,
  candidatesCount: 5,
  activeReplacements: 0,
  newerVersion: null,
} as unknown as OverviewResponse;

describe('LibraryMap', () => {
  it('says in words what the squares show', () => {
    const { container } = render(<LibraryMap data={data} />);
    expect(container.querySelectorAll('rect[data-state="replaced"]').length).toBe(2);
    expect(container.querySelectorAll('rect[data-state="replaceable"]').length).toBe(5);
    expect(container.querySelector('[data-slot=map-legend]')?.textContent).toContain('23 unchanged titles');
  });
});
