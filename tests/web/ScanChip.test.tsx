import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ScanChip } from '../../src/web/components/ScanChip.js';
import { mockFetch } from './helpers.js';
import { renderLive } from './live.js';
import { candidates, overview, progress, radarr } from './pages/fixtures.js';

const live = (body: unknown) => {
  mockFetch({
    'GET /api/progress': { body },
    'GET /api/connections': { body: [radarr] },
    'GET /api/candidates?limit=1': { body: candidates() },
    'GET /api/overview': { body: overview },
  });
  renderLive(<ScanChip />);
};

describe('Scan chip', () => {
  it('gives the library, not the batch, while a manual scan is open', async () => {
    live({
      ...progress,
      scanned: 661,
      total: 2930,
      percent: 22,
      state: { kind: 'scanning', nextSearchAt: '2026-11-09T14:00:00.000Z', processed: 4, planned: 500, manual: true, service: 'sonarr' },
    });
    const status = await screen.findByRole('status');
    expect(status.textContent).toMatch(/Scan in progress/);
    expect(status.textContent).toMatch(/661\s*\/\s*2,930/);
    expect(status.textContent).toMatch(/22%/);
    expect(status.textContent).not.toMatch(/4\s*\/\s*500/);
  });

  it('names the title being searched, and keeps the library beside it', async () => {
    live({
      ...progress,
      scanned: 661,
      total: 2930,
      percent: 22,
      state: { kind: 'running', title: 'Dragon Ball Z', nextSearchAt: '2026-11-09T14:00:00.000Z' },
    });
    const status = await screen.findByRole('status');
    expect(status.textContent).toBe('Dragon Ball Z');
    expect(status.parentElement?.textContent).toMatch(/661\s*\/\s*2,930/);
  });
});
