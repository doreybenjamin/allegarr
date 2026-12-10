import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { requestActivityTab } from '../../../src/web/activity.js';
import { App } from '../../../src/web/App.js';
import { Activity } from '../../../src/web/pages/Activity.js';
import { mockFetch, styleAttributes } from '../helpers.js';
import { renderLive } from '../live.js';
import { batch, entry, me, overview, progress, radarr, replacement } from './fixtures.js';

const manyBatches = (from: number, count: number, total: number) => ({ batches: Array.from({ length: count }, (_, i) => batch({ id: from - i })), total });
const history = (n: number, over = {}) => Array.from({ length: n }, (_, i) => replacement({ id: 100 - i, title: `Titre ${100 - i}`, state: 'replaced', ...over }));

afterEach(() => window.history.replaceState(null, '', '/'));

describe('Activity, scans', () => {
  it('lists the batches, paginated, and folds each out to its titles by keyboard', async () => {
    const fn = mockFetch({
      'GET /api/activity/batches?limit=20&offset=0': { body: manyBatches(45, 20, 45) },
      'GET /api/activity/batches?limit=20&offset=20': { body: manyBatches(25, 20, 45) },
      'GET /api/activity/batches/45': { body: { batch: batch({ id: 45 }), entries: [entry({ title: 'Le Long Hiver', result: 'error', message: 'Request timed out' })] } },
    });
    renderLive(<Activity />);
    expect(screen.getByRole('heading', { level: 1, name: 'Activity' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Scans', selected: true })).toBeTruthy();
    expect(await screen.findByText('1–20 of 45')).toBeTruthy();
    const first = screen.getAllByRole('button', { expanded: false })[0]!;
    first.focus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText('error: Request timed out')).toBeTruthy();
    expect(styleAttributes()).toEqual([]);

    expect((screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('21–40 of 45')).toBeTruthy();
    expect(fn).toHaveBeenCalledWith('/api/activity/batches?limit=20&offset=20', expect.anything());
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Scan batches' }));
  });

  it('has an empty state and an error state with a retry', async () => {
    mockFetch({ 'GET /api/activity/batches?limit=20&offset=0': { body: { batches: [], total: 0 } } });
    const { unmount } = renderLive(<Activity />);
    expect(await screen.findByText('No scan batches')).toBeTruthy();
    unmount();
    mockFetch({ 'GET /api/activity/batches?limit=20&offset=0': { status: 500, body: { error: { code: 'INTERNAL', message: 'An internal error occurred.' } } } });
    renderLive(<Activity />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/internal error/i);
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
  });
});

describe('Activity, remplacements', () => {
  it('opens on the tab an overview link asked for, filters by result and pages with one line of look-ahead', async () => {
    requestActivityTab('remplacements');
    const fn = mockFetch({
      'GET /api/replacements?limit=21&offset=0': { body: history(21) },
      'GET /api/replacements?limit=21&offset=20': { body: history(3, { id: 50 }) },
      'GET /api/replacements?limit=21&offset=0&result=failed': { body: [replacement({ id: 9, title: 'Failed one', state: 'failed', reason: 'The download disappeared.' })] },
    });
    renderLive(<Activity />);
    expect(screen.getByRole('tab', { name: 'Replacements', selected: true })).toBeTruthy();
    await screen.findByText('Titre 100');
    expect(screen.getAllByRole('listitem')).toHaveLength(20);
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Lines 21–23')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Result' }), 'failed');
    expect(await screen.findByText('Error: The download disappeared.')).toBeTruthy();
    expect(fn).toHaveBeenCalledWith('/api/replacements?limit=21&offset=0&result=failed', expect.anything());
    expect(screen.queryByText('Lines 21–23')).toBeNull();
  });

  it('opens already filtered on the result an overview link asked for', async () => {
    requestActivityTab('remplacements', 'replaced');
    const fn = mockFetch({ 'GET /api/replacements?limit=21&offset=0&result=replaced': { body: history(2) } });
    renderLive(<Activity />);
    await screen.findByText('Titre 100');
    expect((screen.getByRole('combobox', { name: 'Result' }) as HTMLSelectElement).value).toBe('replaced');
    expect(fn).not.toHaveBeenCalledWith('/api/replacements?limit=21&offset=0', expect.anything());
  });

  it('says so when a result has no replacement', async () => {
    requestActivityTab('remplacements');
    mockFetch({ 'GET /api/replacements?limit=21&offset=0': { body: [] }, 'GET /api/replacements?limit=21&offset=0&result=abandoned': { body: [] } });
    renderLive(<Activity />);
    expect(await screen.findByText('No replacements')).toBeTruthy();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Result' }), 'abandoned');
    expect(await screen.findByText('No replacements in this result')).toBeTruthy();
  });

  it('switches tabs with the arrow keys', async () => {
    mockFetch({ 'GET /api/activity/batches?limit=20&offset=0': { body: manyBatches(2, 2, 2) }, 'GET /api/replacements?limit=21&offset=0': { body: history(1) } });
    renderLive(<Activity />);
    await screen.findByRole('heading', { name: 'Scan batches' });
    screen.getByRole('tab', { name: 'Scans' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(await screen.findByRole('heading', { name: 'Replacement history' })).toBeTruthy();
  });
});

describe('Activity, in the app', () => {
  it('has its place in the rail and its own address', async () => {
    window.history.replaceState(null, '', '/activite');
    mockFetch({
      'GET /api/setup/status': { body: { needsSetup: false } },
      'GET /api/auth/me': { body: me },
      'GET /api/connections': { body: [radarr] },
      'GET /api/progress': { body: progress },
      'GET /api/candidates?limit=1': { body: { titles: [], total: overview.candidatesCount } },
      'GET /api/activity/batches?limit=20&offset=0': { body: manyBatches(2, 2, 2) },
    });
    render(<App />);
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' });
    const link = within(nav).getByRole('link', { name: 'Activity' });
    expect(link.getAttribute('href')).toBe('/activite');
    await waitFor(() => expect(link.getAttribute('aria-current')).toBe('page'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Activity' })).toBeTruthy();
  });
});
