import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../src/web/App.js';
import { useLoad } from '../../src/web/useLoad.js';
import { usePolled } from '../../src/web/usePolled.js';
import { mockFetch } from './helpers.js';
import { candidates, candidateTitle, me, overview, progress, radarr } from './pages/fixtures.js';

const callsTo = (fn: ReturnType<typeof mockFetch>, path: string) => fn.mock.calls.filter(([url]) => String(url) === path).length;

const signedIn = {
  'GET /api/setup/status': { body: { needsSetup: false } },
  'GET /api/auth/me': { body: me },
  'GET /api/connections': { body: [radarr] },
  'GET /api/progress': { body: progress },
  'GET /api/overview': { body: overview },
  'GET /api/candidates?limit=1': { body: { titles: [], total: overview.candidatesCount } },
  'GET /api/candidates?limit=3&service=radarr': { body: candidates(candidateTitle()) },
  'GET /api/candidates?limit=3&service=sonarr': { body: candidates() },
  'GET /api/candidates?limit=25&offset=0': { body: candidates(candidateTitle()) },
  'GET /api/replacements?limit=200': { body: [] },
  'GET /api/activity/batches?limit=5': { body: { batches: [], total: 0 } },
};

describe('reads on load', () => {
  it('reads each shared resource once when the overview opens', async () => {
    const fn = mockFetch(signedIn);
    render(<App />);
    await screen.findByText('Space to save');
    await screen.findByRole('link', { name: /next scan/i });
    for (const path of ['/api/connections', '/api/progress', '/api/overview', '/api/candidates?limit=1', '/api/candidates?limit=3&service=radarr', '/api/candidates?limit=3&service=sonarr', '/api/replacements?limit=200', '/api/activity/batches?limit=5']) {
      expect(callsTo(fn, path), path).toBe(1);
    }
  });

  it('counts the replacements of the rail with one light read, and reads the overview once for the whole shell', async () => {
    window.history.replaceState(null, '', '/journal');
    const fn = mockFetch({ ...signedIn, 'GET /api/audit?limit=50&offset=0': { body: { events: [], total: 0 } } });
    render(<App />);
    expect(await screen.findByRole('link', { name: /41 possible replacements/ })).toBeTruthy();
    await userEvent.click(screen.getByRole('link', { name: /^replacements/i }));
    await screen.findByRole('heading', { level: 1, name: 'Replacements' });
    // The rail shows the services: the overview is read once for every page, not again by the overview page.
    expect(callsTo(fn, '/api/overview')).toBe(1);
    expect(callsTo(fn, '/api/progress')).toBe(1);
    // Moving between pages other than the settings does not read the connections again.
    expect(callsTo(fn, '/api/connections')).toBe(1);
  });
});

describe('answers with the same content', () => {
  const reply = () => ({ list: [{ id: 1, name: 'a' }], total: 1 });

  it('leave the data of a polled read as it is', async () => {
    mockFetch({ 'GET /api/x': () => ({ body: reply() }) });
    const { result } = renderHook(() => usePolled<ReturnType<typeof reply>>('/api/x'));
    await waitFor(() => expect(result.current.reads).toBe(1));
    const first = result.current.state;
    expect(first.status).toBe('ready');
    await act(async () => result.current.refresh());
    await waitFor(() => expect(result.current.reads).toBe(2));
    expect(result.current.state).toBe(first);
  });

  it('keep the unchanged parts of a polled read that did change', async () => {
    let n = 0;
    mockFetch({ 'GET /api/x': () => ({ body: { list: [{ id: 1 }, { id: 2, n: n++ }] } }) });
    const { result } = renderHook(() => usePolled<{ list: { id: number; n?: number }[] }>('/api/x'));
    await waitFor(() => expect(result.current.reads).toBe(1));
    const before = result.current.state.status === 'ready' ? result.current.state.data : null;
    await act(async () => result.current.refresh());
    await waitFor(() => expect(result.current.reads).toBe(2));
    const after = result.current.state.status === 'ready' ? result.current.state.data : null;
    expect(after).not.toBe(before);
    expect(after!.list[0]).toBe(before!.list[0]);
  });

  it('leave the data of a loaded read as it is', async () => {
    mockFetch({ 'GET /api/x': () => ({ body: reply() }) });
    const { result } = renderHook(() => useLoad<ReturnType<typeof reply>>('/api/x'));
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    const first = result.current.state;
    await act(async () => result.current.refresh());
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBe(2));
    await act(async () => {});
    expect(result.current.state).toBe(first);
  });

  it('start from the data already read, and read it only when asked', async () => {
    const fn = mockFetch({ 'GET /api/x': () => ({ body: reply() }) });
    const { result, rerender } = renderHook(({ key }) => usePolled<ReturnType<typeof reply>>('/api/x', () => null, key, reply()), { initialProps: { key: 'a' } });
    expect(result.current.state.status).toBe('ready');
    await act(async () => {});
    expect(fn).not.toHaveBeenCalled();
    rerender({ key: 'b' });
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
  });
});
