import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ProgressBanner } from '../../src/web/components/ProgressBanner.js';
import { ScanBanner } from '../../src/web/components/ScanBanner.js';
import type { ScanProgress, Service } from '../../src/shared/types.js';
import { apiError, mockFetch } from './helpers.js';
import { renderLive } from './live.js';
import { radarr, sonarr } from './pages/fixtures.js';

const base: ScanProgress = { scanned: 3, total: 10, percent: 30, stoppable: false, lastBatch: null, state: { kind: 'waiting', nextWindowAt: '2026-11-08T01:00:00Z' } };
const withState = (state: ScanProgress['state']): ScanProgress => ({ ...base, state });
const noop = () => {};
const show = (progress: ScanProgress, scanServices: Service[] = ['radarr', 'sonarr'], onScanNow: (service?: Service) => void = noop) =>
  render(<ProgressBanner progress={progress} onPause={noop} onResume={noop} onScanNow={onScanNow} scanServices={scanServices} busy={false} />);

const SCAN = 'Scan';
const FILMS = 'Scan movies';
const SERIES = 'Scan series';
const BOTH = 'Movies and series';

describe('Scanner: one button, then the choice', () => {
  it('is offered while the scan waits for its window, and only then', () => {
    const { unmount } = show(base);
    expect(screen.getByRole('button', { name: SCAN })).toBeTruthy();
    unmount();
    for (const state of [
      { kind: 'scanning', nextSearchAt: '2026-11-07T12:00:30Z', processed: 1, planned: 50, manual: true, service: 'radarr' },
      { kind: 'running', title: 'Film A' },
      { kind: 'paused', reason: 'manual', detail: null },
    ] as ScanProgress['state'][]) {
      const view = show(withState(state));
      expect(screen.queryByRole('button', { name: SCAN })).toBeNull();
      view.unmount();
    }
  });

  it('replaces the two buttons by one that opens the choice: both, films or series', async () => {
    show(base);
    expect(screen.queryByRole('button', { name: FILMS })).toBeNull();
    expect(screen.queryByRole('button', { name: SERIES })).toBeNull();
    const open = screen.getByRole('button', { name: SCAN });
    expect(open.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(open);
    expect(open.getAttribute('aria-expanded')).toBe('true');
    const choice = screen.getByRole('group', { name: /what to scan/i });
    expect(within(choice).getAllByRole('button').map((b) => b.textContent)).toEqual([BOTH, 'Movies', 'Series']);
  });

  it.each([
    [BOTH, undefined],
    ['Movies', 'radarr'],
    ['Series', 'sonarr'],
  ] as const)('starts the scan chosen: %s', async (name, service) => {
    const onScanNow = vi.fn();
    show(base, ['radarr', 'sonarr'], onScanNow);
    await userEvent.click(screen.getByRole('button', { name: SCAN }));
    await userEvent.click(screen.getByRole('button', { name }));
    expect(onScanNow).toHaveBeenCalledTimes(1);
    expect(onScanNow).toHaveBeenCalledWith(service);
    expect(screen.queryByRole('group', { name: /what to scan/i })).toBeNull();
  });

  it('closes the choice with Escape and gives the focus back to the button', async () => {
    const onScanNow = vi.fn();
    show(base, ['radarr', 'sonarr'], onScanNow);
    const open = screen.getByRole('button', { name: SCAN });
    await userEvent.click(open);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: /what to scan/i })).toBeNull();
    expect(document.activeElement).toBe(open);
    expect(onScanNow).not.toHaveBeenCalled();
  });

  it('asks nothing when only one service is connected', async () => {
    const onScanNow = vi.fn();
    const { unmount } = show(base, ['sonarr'], onScanNow);
    expect(screen.queryByRole('button', { name: SCAN })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: SERIES }));
    expect(onScanNow).toHaveBeenCalledWith('sonarr');
    unmount();
    show(base, ['radarr'], onScanNow);
    expect(screen.queryByRole('button', { name: SERIES })).toBeNull();
    expect(screen.getByRole('button', { name: FILMS })).toBeTruthy();
  });

  it('offers nothing without a connected service', () => {
    show(base, []);
    expect(screen.queryByRole('button', { name: SCAN })).toBeNull();
    expect(screen.queryByRole('button', { name: FILMS })).toBeNull();
  });

  it.each([
    ['radarr', /^Manual movie scan : 3 \/ 50 titles/],
    ['sonarr', /^Manual series scan : 3 \/ 50 titles/],
    [null, /^Manual movie and series scan : 3 \/ 50 titles/],
  ] as const)('names a manual batch of %s as such', (service, text) => {
    show(withState({ kind: 'scanning', nextSearchAt: '2026-11-07T12:00:30Z', processed: 3, planned: 50, manual: true, service }));
    expect(screen.getByRole('status').textContent).toMatch(text);
  });

  it('starts a manual batch of the series through the API', async () => {
    let current = base;
    const fn = mockFetch({
      'GET /api/progress': () => ({ body: current }),
      'GET /api/connections': { body: [radarr, { ...sonarr, enabled: true }] },
      'POST /api/scan/now': () => {
        current = withState({ kind: 'scanning', nextSearchAt: '2026-11-07T12:00:30Z', processed: 0, planned: 50, manual: true, service: 'sonarr' });
        return { body: { ok: true } };
      },
    });
    renderLive(<ScanBanner />);
    await userEvent.click(await screen.findByRole('button', { name: SCAN }));
    await userEvent.click(screen.getByRole('button', { name: 'Series' }));
    expect(fn).toHaveBeenCalledWith('/api/scan/now', expect.objectContaining({ method: 'POST', body: JSON.stringify({ service: 'sonarr' }) }));
    expect(await screen.findByText(/Manual series scan : 0 \/ 50/)).toBeTruthy();
  });

  it('starts one manual batch on films and series together, naming no service', async () => {
    let current = base;
    const fn = mockFetch({
      'GET /api/progress': () => ({ body: current }),
      'GET /api/connections': { body: [radarr, { ...sonarr, enabled: true }] },
      'POST /api/scan/now': () => {
        current = withState({ kind: 'scanning', nextSearchAt: '2026-11-07T12:00:30Z', processed: 0, planned: 50, manual: true, service: null });
        return { body: { ok: true } };
      },
    });
    renderLive(<ScanBanner />);
    await userEvent.click(await screen.findByRole('button', { name: SCAN }));
    await userEvent.click(screen.getByRole('button', { name: BOTH }));
    const calls = fn.mock.calls.filter((c) => c[0] === '/api/scan/now');
    expect(calls).toHaveLength(1);
    expect(JSON.parse((calls[0]![1] as RequestInit).body as string)).toEqual({});
    expect(await screen.findByText(/Manual movie and series scan : 0 \/ 50/)).toBeTruthy();
  });

  it('leaves out a disabled connection', async () => {
    mockFetch({
      'GET /api/progress': { body: base },
      'GET /api/connections': { body: [radarr, sonarr] }, // the sonarr fixture is disabled
    });
    renderLive(<ScanBanner />);
    expect(await screen.findByRole('button', { name: FILMS })).toBeTruthy();
    expect(screen.queryByRole('button', { name: SCAN })).toBeNull();
    expect(screen.queryByRole('button', { name: SERIES })).toBeNull();
  });

  it('shows the reason of a refusal', async () => {
    mockFetch({
      'GET /api/progress': { body: base },
      'GET /api/connections': { body: [radarr] },
      'POST /api/scan/now': { status: 409, body: apiError('NIGHT_RUNNING', 'The overnight scan is running: the manual scan will wait until it finishes.') },
    });
    renderLive(<ScanBanner />);
    await userEvent.click(await screen.findByRole('button', { name: FILMS }));
    expect(await screen.findByText(/The overnight scan is running/)).toBeTruthy();
  });
});
