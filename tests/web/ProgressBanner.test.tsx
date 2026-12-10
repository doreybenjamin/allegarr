import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProgressBanner } from '../../src/web/components/ProgressBanner.js';
import { ScanBanner } from '../../src/web/components/ScanBanner.js';
import type { ScanProgress } from '../../src/shared/types.js';
import { apiError, mockFetch, styleAttributes } from './helpers.js';
import { renderLive } from './live.js';
import { overview, radarr } from './pages/fixtures.js';

const liveRoutes = { 'GET /api/overview': { body: overview }, 'GET /api/candidates?limit=1': { body: { titles: [], total: 0 } } };

const base: ScanProgress = {
  scanned: 340,
  total: 1200,
  percent: 28,
  stoppable: false,
  lastBatch: null,
  state: { kind: 'waiting', nextWindowAt: '2026-11-07T01:00:00Z' },
};
const withState = (state: ScanProgress['state']): ScanProgress => ({ ...base, state });
const noop = () => {};
const show = (progress: ScanProgress) => render(<ProgressBanner progress={progress} onPause={noop} onResume={noop} busy={false} />);
const localTime = (iso: string) => new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

describe('ProgressBanner', () => {
  it.each([
    [{ kind: 'waiting', nextWindowAt: '2026-11-07T01:00:00Z' }, /next scan/i],
    [{ kind: 'running', title: 'Film A' }, /Film A/],
    [{ kind: 'scanning', nextSearchAt: '2026-11-07T01:00:30Z', processed: 12, planned: 50, manual: false, service: null }, /12 \/ 50 titles/i],
    [{ kind: 'paused', reason: 'errors', detail: 'Indexer unavailable' }, /Indexer unavailable/],
    [{ kind: 'paused', reason: 'manual', detail: null }, /paused/i],
  ] as [ScanProgress['state'], RegExp][])('shows the scan state %j', (state, text) => {
    show(withState(state));
    expect(screen.getByRole('status').textContent).toMatch(text);
  });

  it('gives the local time of the next search while scanning', () => {
    const nextSearchAt = '2026-11-07T01:00:30Z';
    show(withState({ kind: 'scanning', nextSearchAt, processed: 12, planned: 50, manual: false, service: null }));
    expect(screen.getByRole('status').textContent).toContain(`Next search at ${localTime(nextSearchAt)}`);
  });

  it('writes times with the en locale formatter', () => {
    show(withState({ kind: 'waiting', nextWindowAt: '2026-11-07T01:00:00Z' }));
    expect(screen.getByRole('status').textContent).toContain(localTime('2026-11-07T01:00:00Z'));
  });

  it('gives the next window in a short form that keeps its time', () => {
    show(withState({ kind: 'waiting', nextWindowAt: '2026-11-08T01:00:00Z' }));
    const text = screen.getByRole('status').textContent!;
    const d = new Date('2026-11-08T01:00:00Z');
    const day = new Intl.DateTimeFormat('en', { weekday: 'short', day: 'numeric', month: 'short' }).format(d);
    expect(text).toBe(`Next scan: ${day}, ${localTime('2026-11-08T01:00:00Z')}`);
  });

  it('marks the errors of the last batch in a form that stays on a phone', () => {
    show({ ...base, lastBatch: { key: 'b1', processed: 50, planned: 50, found: 6, errors: 1, finishedAt: '2026-11-06T02:10:00Z' } });
    const mark = document.querySelector('[data-slot=scan-errors]')!;
    expect(mark.textContent).toMatch(/1 error/);
    expect(mark.querySelector('svg')).toBeTruthy();
  });

  it('shows no error mark when the last batch had none', () => {
    show({ ...base, lastBatch: { key: 'b1', processed: 50, planned: 50, found: 6, errors: 0, finishedAt: '2026-11-06T02:10:00Z' } });
    expect(document.querySelector('[data-slot=scan-errors]')).toBeNull();
  });

  it('shows counter and percent in en format', () => {
    show(base);
    expect(screen.getByText(/340\s\/\s1,200\stitles scanned \(28%\)/)).toBeTruthy();
  });

  it('exposes a progressbar role with its value and a label', () => {
    show(base);
    const bar = screen.getByRole('progressbar', { name: /scan progress/i }) as HTMLProgressElement;
    expect(bar.value).toBe(340);
    expect(bar.max).toBe(1200);
  });

  it('shows the last batch with its date, results and errors, outside the live region', () => {
    show({ ...base, lastBatch: { key: 'b1', processed: 50, planned: 50, found: 6, errors: 1, finishedAt: '2026-11-06T02:10:00Z' } });
    const last = screen.getByText(/last batch/i);
    expect(last.textContent).toMatch(/Nov/);
    expect(last.textContent).toMatch(/50\s\/\s50 titles/);
    expect(last.textContent).toMatch(/6 replacements found/);
    expect(last.textContent).toMatch(/1 error\b/);
    const live = screen.getByRole('status').textContent;
    expect(live).not.toMatch(/last batch/i);
    expect(live).not.toMatch(/titles scanned/);
  });

  it('renders titles as text, never as HTML', () => {
    show(withState({ kind: 'running', title: '<img src=x onerror=alert(1)>' }));
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('does not divide by zero on an empty library', () => {
    show({ ...base, scanned: 0, total: 0, percent: 0 });
    expect((screen.getByRole('progressbar') as HTMLProgressElement).value).toBe(0);
  });

  it('offers Resume when paused and Pause otherwise', () => {
    const { unmount } = show(withState({ kind: 'paused', reason: 'manual', detail: null }));
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    unmount();
    show(base);
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(styleAttributes()).toEqual([]);
  });
});

describe('stopping the scan', () => {
  const stoppable = (state: ScanProgress['state']): ScanProgress => ({ ...base, stoppable: true, state });
  const scanning: ScanProgress['state'] = { kind: 'scanning', nextSearchAt: '2026-11-07T01:00:30Z', processed: 12, planned: 50, manual: false, service: null };

  const showStoppable = (progress: ScanProgress) => render(<ProgressBanner progress={progress} onPause={noop} onResume={noop} onStop={noop} busy={false} />);

  it('offers nothing to stop when no batch is open', () => {
    showStoppable(base);
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  });

  it.each([
    ['scanning', scanning],
    ['running', { kind: 'running', title: 'Film A' } as const],
    ['paused', { kind: 'paused', reason: 'manual', detail: null } as const],
  ])('offers Stop while %s, next to the pause', (_, state) => {
    showStoppable(stoppable(state));
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
  });

  it('asks first, and stops only on the confirmation', async () => {
    const onStop = vi.fn();
    render(<ProgressBanner progress={stoppable(scanning)} onPause={noop} onResume={noop} onStop={onStop} busy={false} />);
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(onStop).not.toHaveBeenCalled();
    const ask = screen.getByRole('group', { name: /stop the scan/i });
    expect(ask.textContent).toMatch(/not be scanned until the next batch/i);
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('group', { name: /stop the scan/i })).toBeNull();
    expect(onStop).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await userEvent.click(within(screen.getByRole('group', { name: /stop the scan/i })).getByRole('button', { name: 'Stop the scan' }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});

describe('ScanBanner', () => {
  const calls = (fn: ReturnType<typeof mockFetch>, path: string) => fn.mock.calls.filter(([url]) => String(url) === path).length;
  const flush = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const setVisibility = (state: 'visible' | 'hidden') => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
    document.dispatchEvent(new Event('visibilitychange'));
  };

  afterEach(() => setVisibility('visible'));

  it('polls every 30 s while waiting and every 5 s while running', async () => {
    vi.useFakeTimers();
    let current = base;
    const fn = mockFetch({ 'GET /api/progress': () => ({ body: current }), 'GET /api/connections': { body: [radarr] } });
    renderLive(<ScanBanner />);
    await flush(0);
    expect(calls(fn, '/api/progress')).toBe(1);
    await flush(29_000);
    expect(calls(fn, '/api/progress')).toBe(1);
    current = withState({ kind: 'running', title: 'Film A' });
    await flush(1_000);
    expect(calls(fn, '/api/progress')).toBe(2);
    await flush(5_000);
    expect(calls(fn, '/api/progress')).toBe(3);
  });

  it('stops polling while the tab is hidden and catches up when it is back', async () => {
    vi.useFakeTimers();
    const fn = mockFetch({ 'GET /api/progress': { body: base }, 'GET /api/connections': { body: [radarr] } });
    renderLive(<ScanBanner />);
    await flush(0);
    await act(async () => setVisibility('hidden'));
    await flush(120_000);
    expect(calls(fn, '/api/progress')).toBe(1);
    await act(async () => setVisibility('visible'));
    await flush(0);
    expect(calls(fn, '/api/progress')).toBe(2);
  });

  it('keeps the last data and shows a small note when a request fails', async () => {
    vi.useFakeTimers();
    let fail = false;
    mockFetch({
      ...liveRoutes,
      'GET /api/progress': () => (fail ? { status: 500, body: apiError('INTERNAL', 'Error.') } : { body: base }),
      'GET /api/connections': { body: [radarr] },
    });
    renderLive(<ScanBanner />);
    await flush(0);
    expect(screen.getByText(/340\s\/\s1,200/)).toBeTruthy();
    fail = true;
    await flush(30_000);
    expect(screen.getByText(/340\s\/\s1,200/)).toBeTruthy();
    expect(screen.getByText(/last known data/i)).toBeTruthy();
  });

  it('resumes and pauses through the API', async () => {
    let current = withState({ kind: 'paused', reason: 'errors', detail: 'Indexeur indisponible' });
    const fn = mockFetch({
      'GET /api/progress': () => ({ body: current }),
      'GET /api/connections': { body: [radarr] },
      'POST /api/scan/resume': () => {
        current = base;
        return { body: { ok: true } };
      },
      'POST /api/scan/pause': { body: { ok: true } },
    });
    renderLive(<ScanBanner />);
    await userEvent.click(await screen.findByRole('button', { name: 'Resume' }));
    expect(fn).toHaveBeenCalledWith('/api/scan/resume', expect.objectContaining({ method: 'POST' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    expect(fn).toHaveBeenCalledWith('/api/scan/pause', expect.objectContaining({ method: 'POST' }));
  });

  it('stops the scan through the API, after the confirmation', async () => {
    let current: ScanProgress = { ...withState({ kind: 'running', title: 'Film A' }), stoppable: true };
    const fn = mockFetch({
      'GET /api/progress': () => ({ body: current }),
      'GET /api/connections': { body: [radarr] },
      'POST /api/scan/stop': () => {
        current = base;
        return { body: { ok: true } };
      },
    });
    renderLive(<ScanBanner />);
    await userEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    await userEvent.click(within(screen.getByRole('group', { name: /stop the scan/i })).getByRole('button', { name: 'Stop the scan' }));
    expect(fn).toHaveBeenCalledWith('/api/scan/stop', expect.objectContaining({ method: 'POST' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull());
  });

  it('forgets a refused action once the scan has changed state', async () => {
    let current = base;
    mockFetch({
      'GET /api/progress': () => ({ body: current }),
      'GET /api/connections': { body: [radarr] },
      'POST /api/scan/pause': () => {
        current = withState({ kind: 'paused', reason: 'manual', detail: null });
        return { status: 500, body: apiError('INTERNAL', 'An internal error occurred.') };
      },
    });
    renderLive(<ScanBanner />);
    await userEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeTruthy();
    // The state change clears it in an effect, just after the render that shows Resume.
    await waitFor(() => expect(screen.queryByText(/internal error/i)).toBeNull());
  });

  it('invites the user to connect when no connection exists', async () => {
    mockFetch({ 'GET /api/progress': { body: { ...base, scanned: 0, total: 0, percent: 0 } }, 'GET /api/connections': { body: [] } });
    renderLive(<ScanBanner />);
    expect(await screen.findByText(/no connection/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: /connect radarr or sonarr/i }).getAttribute('href')).toBe('/reglages');
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  });
});
