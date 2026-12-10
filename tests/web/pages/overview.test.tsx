import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Overview } from '../../../src/web/pages/Overview.js';
import { apiError, mockFetch, styleAttributes, type Handler } from '../helpers.js';
import { renderLive } from '../live.js';
import { BATCHES, candidates, candidateTitle, overview, progress, replacement, settings } from './fixtures.js';

const REPLACEMENTS = 'GET /api/replacements?limit=200';
const FILMS = 'GET /api/candidates?limit=3&service=radarr';
const SERIES = 'GET /api/candidates?limit=3&service=sonarr';
const routes = (over: Record<string, Handler> = {}) => ({
  'GET /api/overview': { body: overview },
  [FILMS]: { body: candidates(candidateTitle()) },
  [SERIES]: { body: candidates() },
  [REPLACEMENTS]: { body: [] },
  [BATCHES]: { body: { batches: [], total: 0 } },
  'GET /api/progress': { body: { ...progress, lastBatch: { key: 'b', processed: 50, planned: 50, found: 6, errors: 0, finishedAt: '2026-11-06T02:00:00Z' } } },
  'GET /api/settings': { body: settings },
  'GET /api/disk': { body: { status: 'unconfigured', freeBytes: null, error: null } },
  ...over,
});

describe('Overview', () => {
  it('shows no free space until qBittorrent is connected, then what it says is free and what the replacements would add', async () => {
    mockFetch(routes());
    const { unmount } = renderLive(<Overview />);
    await screen.findByText('Space to save');
    expect(screen.queryByText('Free space')).toBeNull();
    unmount();
    mockFetch(routes({ 'GET /api/disk': { body: { status: 'ok', freeBytes: 500 * 1024 ** 3, error: null } } }));
    renderLive(<Overview />);
    const cell = (await screen.findByText('Free space')).closest('[data-slot=stat]')!;
    expect(cell.textContent).toMatch(/500\s*GB/);
    expect(cell.textContent).toMatch(/according to qBittorrent/);
    expect(cell.textContent).toMatch(/912\s*GB after all suggested replacements/);
    expect(styleAttributes()).toEqual([]);
  });

  it('says why when qBittorrent did not give the free space, and keeps the rest of the summary', async () => {
    mockFetch(routes({ 'GET /api/disk': { body: { status: 'error', freeBytes: null, error: 'Service injoignable' } } }));
    renderLive(<Overview />);
    const cell = (await screen.findByText('Free space')).closest('[data-slot=stat]')!;
    expect(cell.textContent).toMatch(/qBittorrent did not respond: Service injoignable\./);
    expect(screen.getByText('Space to save')).toBeTruthy();
  });

  it('leads with the space to gain, then the library by films and series with counts', async () => {
    mockFetch(routes());
    renderLive(<Overview />);
    const lead = (await screen.findByText('Space to save')).closest('[data-slot=stat]')!;
    expect(lead.textContent).toMatch(/412\s*GB/);
    expect(screen.getByText('Space already saved').closest('[data-slot=stat]')!.textContent).toMatch(/1.4\s*TB.*37 successful replacements/);
    const library = screen.getByText('Library').closest('[data-slot=stat]')!;
    expect(library.textContent).toMatch(/18.6\s*TB/);
    expect(library.textContent).toMatch(/Movies: 11.2\s*TB, 812 movies, \d+(\.\d)?\s?% of the size/);
    expect(library.textContent).toMatch(/Series: 7.4\s*TB, 96 series/);
    // The words say the split: no unlabelled orange bar beside the gain gauge.
    expect(library.querySelector('meter')).toBeNull();
  });

  it('links the successful replacements of the gained space to the history, and not when there is none', async () => {
    mockFetch(routes());
    const { unmount } = renderLive(<Overview />);
    const gained = await screen.findByText('Space already saved');
    const link = within(gained.closest('[data-slot=stat]')!).getByRole('link', { name: 'View history' });
    expect(link.getAttribute('href')).toBe('/activite');
    // Space already won takes the gain treatment; the library beside it stays the plain reference.
    expect(gained.closest('[data-slot=stat]')!.getAttribute('data-tone')).toBe('gain');
    expect(screen.getByText('Library').closest('[data-slot=stat]')!.getAttribute('data-tone')).toBeNull();
    unmount();
    mockFetch(routes({ 'GET /api/overview': { body: { ...overview, gained: { bytes: 0, count: 0 } } } }));
    renderLive(<Overview />);
    expect(await screen.findByText('No successful replacements yet')).toBeTruthy();
    // Nothing won yet: no gain colour on a zero.
    expect(screen.getByText('Space already saved').closest('[data-slot=stat]')!.classList.contains('gained-stat')).toBe(false);
    expect(screen.queryByRole('link', { name: /successful replacement/ })).toBeNull();
  });

  it('lists the best replacements with a link to all of them', async () => {
    mockFetch(routes());
    renderLive(<Overview />);
    const section = (await screen.findByRole('heading', { name: 'Best replacements' })).closest('section')!;
    expect(await within(section).findByText('Les Marées de fer (2021)')).toBeTruthy();
    expect(within(section).getByRole('link', { name: /view all/i }).getAttribute('href')).toBe('/remplacements');
    // A glance: title, size change and gain. The score, the release, the quality and the indexer wait on Remplacements.
    for (const name of [/score/i, /quality/i, /indexer/i]) expect(within(section).queryByRole('columnheader', { name })).toBeNull();
    expect(within(section).queryByText(/x265|2160p/)).toBeNull();
    expect(within(section).queryByText('Movie')).toBeNull();
    // Read only: nothing on the overview starts a replacement. A row leads to the page where its choices are compared.
    expect(within(section).queryByRole('button', { name: /^Replace/ })).toBeNull();
    const link = within(section).getByRole('link', { name: /View 1 choice for Les Marées de fer/ });
    expect(link.getAttribute('href')).toBe('/remplacements?q=Les%20Mar%C3%A9es%20de%20fer%20(2021)');
    expect(styleAttributes()).toEqual([]);
  });

  it('keeps the scan and the history behind a closed disclosure', () => {
    mockFetch(routes());
    renderLive(<Overview />);
    const summary = screen.getByText('The scan and recent replacements');
    expect(summary.closest('details')?.open).toBe(false);
  });

  it('says the best replacements are sorted by gain, on the Gain header too', async () => {
    mockFetch(routes());
    renderLive(<Overview />);
    const gain = await screen.findByRole('columnheader', { name: /gain/i });
    expect(gain.getAttribute('aria-sort')).toBe('descending');
    expect(gain.querySelector('svg')).toBeNull();
    expect(screen.getByText('The biggest savings, movies and series separately.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Movies' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Series' })).toBeTruthy();
  });

  it('shows the download progress of an active replacement', async () => {
    mockFetch(routes({ [REPLACEMENTS]: { body: [replacement({ progress: 0.64 })] } }));
    renderLive(<Overview />);
    const section = (await screen.findByRole('heading', { name: /replacements in progress/i })).closest('section')!;
    expect(section.textContent).toMatch(/Downloading 64%/);
    expect((section.querySelector('progress') as HTMLProgressElement).value).toBeCloseTo(0.64);
    expect(within(section).getByRole('link', { name: 'View replacements' }).getAttribute('href')).toBe('/en-cours');
  });

  it('leaves the announced-score note to Remplacements, where the scores are shown', async () => {
    mockFetch(routes());
    renderLive(<Overview />);
    await screen.findByRole('heading', { name: 'Best replacements' });
    expect(screen.queryByText(/file received may score lower/i)).toBeNull();
  });

  it('shows active replacements with their state above the list', async () => {
    mockFetch(routes({ [REPLACEMENTS]: { body: [replacement(), replacement({ id: 6, title: 'Finie', state: 'replaced' })] } }));
    renderLive(<Overview />);
    const active = (await screen.findByRole('heading', { name: /Replacements in progress/i })).closest('section')!;
    expect(active.textContent).toMatch(/Le Dernier Phare/);
    expect(active.textContent).toMatch(/Downloading/);
    expect(active.textContent).not.toMatch(/Finie/);
    const best = screen.getByRole('heading', { name: 'Best replacements' });
    expect(active.compareDocumentPosition(best) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('has a loading state', () => {
    mockFetch(routes());
    renderLive(<Overview />);
    expect(screen.getAllByRole('status').some((s) => /loading/i.test(s.textContent ?? ''))).toBe(true);
  });

  it('has an error state with a retry', async () => {
    mockFetch(routes({ 'GET /api/overview': { status: 500, body: apiError('INTERNAL', 'An internal error occurred.') } }));
    renderLive(<Overview />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/internal error/i);
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
  });

  it('explains on a fresh install that scans run at night in small batches, with the window', async () => {
    mockFetch(
      routes({
        'GET /api/overview': { body: { ...overview, library: { films: { bytes: 0, count: 0 }, series: { bytes: 0, count: 0 } }, recoverableBytes: 0, candidatesCount: 0 } },
        [FILMS]: { body: candidates() },
        [SERIES]: { body: candidates() },
        'GET /api/progress': { body: { ...progress, scanned: 0, total: 0, percent: 0 } },
      }),
    );
    renderLive(<Overview />);
    const empty = (await screen.findByText(/no scan yet/i)).closest('[data-slot=empty]')!;
    expect(empty.textContent).toMatch(/at night/);
    expect(empty.textContent).toMatch(/small batches/);
    expect(await within(empty as HTMLElement).findByText(/between 2:00 and 6:00/)).toBeTruthy();
    expect(empty.textContent).toMatch(/appear here/);
    expect(screen.queryByText('Space to save')).toBeNull();
  });

  it('says so when a scan has passed and found nothing', async () => {
    mockFetch(routes({ [FILMS]: { body: candidates() }, [SERIES]: { body: candidates() }, 'GET /api/overview': { body: { ...overview, recoverableBytes: 0, candidatesCount: 0 } } }));
    renderLive(<Overview />);
    expect(await screen.findByText(/no replacements to suggest/i)).toBeTruthy();
    expect(screen.queryByText(/no scan yet/i)).toBeNull();
  });
});
