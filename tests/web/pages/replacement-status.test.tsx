import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ReplacementView } from '../../../src/shared/types.js';
import { Replacements } from '../../../src/web/pages/Replacements.js';
import { Finished } from '../../../src/web/pages/Finished.js';
import { Running } from '../../../src/web/pages/Running.js';
import { apiError, mockFetch, styleAttributes, type Handler } from '../helpers.js';
import { renderLive } from '../live.js';
import { candidates, overview, progress, radarr, replacement } from './fixtures.js';

const GB = 1024 ** 3;
const READ = '/api/replacements?limit=200';
const reachable = { ...overview, services: overview.services.map((s) => ({ ...s, status: 'reachable' as const })) };
const routes = (list: Handler, over: Record<string, Handler> = {}) => ({
  'GET /api/candidates?limit=25&offset=0': { body: candidates() },
  [`GET ${READ}`]: list,
  'GET /api/overview': { body: reachable },
  ...over,
});
const flush = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const reads = (fn: ReturnType<typeof mockFetch>) => fn.mock.calls.filter(([url]) => String(url) === READ).length;
const posts = (fn: ReturnType<typeof mockFetch>) => fn.mock.calls.filter(([, init]) => init?.method === 'POST');

const toConfirm = (over: Partial<ReplacementView> = {}) =>
  replacement({
    state: 'needs_confirmation',
    announcedScore: 150,
    realScore: 125,
    minScore: 150,
    receivedFiles: [{ name: '<b>Colony.2026.mkv</b>', sizeBytes: 12 * GB, score: 125, excludedReason: null }],
    canForce: true,
    reason: 'The real score is lower than the announced score.',
    ...over,
  });

describe('Replacements in progress', () => {
  it('warns when a service cannot be reached', async () => {
    mockFetch({
      ...routes({ body: [] }),
      'GET /api/overview': { body: overview },
      'GET /api/progress': { body: progress },
      'GET /api/connections': { body: [radarr] },
      'GET /api/candidates?limit=1': { body: candidates() },
    });
    renderLive(<Running />);
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringMatching(/Sonarr: unreachable/));
  });

  it.each([
    [{ state: 'downloading' }, /Downloading/],
    [{ state: 'importing' }, /Importing; the file may be unavailable for a few minutes/],
  ] as [Partial<ReplacementView>, RegExp][])('shows the state %j in English', async (over, text) => {
    mockFetch(routes({ body: [replacement(over)] }));
    render(<Running />);
    const section = (await screen.findByRole('heading', { name: /Replacements in progress/i })).closest('section')!;
    expect(section.textContent).toMatch(text);
    expect(section.textContent).toMatch(/Le Dernier Phare/);
    expect(styleAttributes()).toEqual([]);
  });

  it('follows a replacement from downloading to replaced with the space saved', async () => {
    vi.useFakeTimers();
    let state: ReplacementView['state'] = 'downloading';
    const fn = mockFetch(routes(() => ({ body: [replacement({ state })] })));
    render(<Running />);
    await flush(0);
    expect(screen.getByText('Downloading')).toBeTruthy();
    state = 'importing';
    await flush(10_000);
    expect(screen.getByText(/Importing; the file may be unavailable/)).toBeTruthy();
    state = 'replaced';
    await flush(10_000);
    const section = screen.getByRole('heading', { name: /Replacements in progress/i }).closest('section')!;
    expect(section.textContent).toMatch(/Replaced, 20 GB saved/);
    const stopped = reads(fn);
    await flush(60_000);
    expect(reads(fn)).toBe(stopped);
  });

  it('shows the download progress when the service gives it, and none otherwise', async () => {
    mockFetch(routes({ body: [replacement({ progress: 0.256 }), replacement({ id: 6, title: 'Sans taille' })] }));
    render(<Running />);
    const section = (await screen.findByRole('heading', { name: /Replacements in progress/i })).closest('section')!;
    const bars = section.querySelectorAll('progress');
    expect(bars).toHaveLength(1);
    expect((bars[0] as HTMLProgressElement).getAttribute('aria-label')).toMatch(/Le Dernier Phare/);
    expect(section.textContent).toMatch(/Downloading 25%/);
  });

  it('does not poll while nothing is active', async () => {
    vi.useFakeTimers();
    const fn = mockFetch(routes({ body: [] }));
    render(<Running />);
    await flush(60_000);
    expect(reads(fn)).toBe(1);
  });

  it('refreshes the list to replace when a replacement ends, since its title may be back', async () => {
    vi.useFakeTimers();
    let state: ReplacementView['state'] = 'downloading';
    const fn = mockFetch(routes(() => ({ body: [replacement({ state })] })));
    render(<Replacements />);
    await flush(0);
    state = 'failed';
    await flush(10_000);
    expect(fn.mock.calls.filter(([url]) => String(url).startsWith('/api/candidates')).length).toBeGreaterThan(1);
  });

  it('keeps the last list when a poll fails', async () => {
    vi.useFakeTimers();
    let fail = false;
    mockFetch(routes(() => (fail ? { status: 500, body: apiError('INTERNAL', 'Erreur.') } : { body: [replacement()] })));
    render(<Running />);
    await flush(0);
    fail = true;
    await flush(10_000);
    expect(screen.getByText('Downloading')).toBeTruthy();
    expect(screen.getByText(/last known data/i)).toBeTruthy();
  });

  it('leaves the finished ones to their own page, and says where they are', async () => {
    mockFetch(routes({ body: [replacement({ id: 9, state: 'replaced' })] }));
    render(<Running />);
    const section = (await screen.findByRole('heading', { name: /Replacements in progress/i })).closest('section')!;
    expect(section.querySelector('details')).toBeNull();
    expect(section.textContent).toMatch(/No replacements in progress/);
    expect(screen.queryByText(/Le Dernier Phare/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Finished' }).getAttribute('href')).toBe('/termines');
  });

  describe('monitoring after a replacement', () => {
    const line = async (over: Partial<ReplacementView>) => {
      mockFetch(routes({ body: [replacement({ state: 'replaced', ...over })] }));
      render(<Finished />);
      return await screen.findByRole('list');
    };

    it('says the title is no longer monitored', async () => {
      expect((await line({ monitoring: 'stopped' })).textContent).toMatch(/Radarr no longer monitors this title/);
    });

    it('says it is under way while the service has not answered', async () => {
      expect((await line({ monitoring: 'pending' })).textContent).toMatch(/Stopping monitoring in Radarr in progress/);
    });

    it('tells the user to do it in the service when it was refused', async () => {
      expect((await line({ monitoring: 'failed' })).textContent).toMatch(/Monitoring could not be stopped.*Radarr/);
    });

    it('says nothing when it was not asked', async () => {
      expect((await line({ monitoring: null })).textContent).not.toMatch(/surveill/i);
    });

    it('says what became of the old torrent of a freeleech replacement', async () => {
      expect((await line({ oldTorrent: 'removed' })).textContent).toMatch(/old torrent was removed from qBittorrent/i);
    });

    it('tells the user to remove the old torrent when it could not be', async () => {
      expect((await line({ oldTorrent: 'failed' })).textContent).toMatch(/remove it yourself in qBittorrent/);
    });
  });

  describe('needs confirmation', () => {
    it('shows both scores, the profile minimum, file names, the reason and its two actions', async () => {
      mockFetch(routes({ body: [toConfirm()] }));
      render(<Running />);
      const panel = (await screen.findByRole('heading', { name: /Le Dernier Phare/ })).closest('[data-slot=to-confirm]') as HTMLElement;
      expect(within(panel).getByText('Announced score').nextElementSibling!.textContent).toBe('+150');
      expect(within(panel).getByText('Actual score').nextElementSibling!.textContent).toBe('+125');
      expect(within(panel).getByText('Profile minimum').nextElementSibling!.textContent).toBe('+150');
      expect(panel.textContent).toContain('<b>Colony.2026.mkv</b>');
      expect(panel.textContent).toMatch(/real score is lower/);
      expect(within(panel).getByRole('button', { name: "Force import" })).toBeTruthy();
      expect(within(panel).getByRole('button', { name: "Abandon, keep the old file" })).toBeTruthy();
      expect(panel.textContent).toMatch(/stays in the client and in the Radarr queue/);
      expect(panel.textContent).not.toMatch(/version plus lourde/);
    });

    it('warns about a redownload when relevant', async () => {
      mockFetch(routes({ body: [toConfirm({ redownloadRisk: true })] }));
      render(<Running />);
      expect(await screen.findByText(/Radarr may download a heavier version later/)).toBeTruthy();
    });

    it('asks twice before forcing, says the old file will be replaced, and posts once', async () => {
      const fn = mockFetch(routes({ body: [toConfirm()] }, { 'POST /api/replacements/5/force': { body: { ok: true } } }));
      render(<Running />);
      await userEvent.click(await screen.findByRole('button', { name: "Force import" }));
      expect(posts(fn)).toHaveLength(0);
      const group = screen.getByRole('group', { name: /confirm forced import/i });
      expect(group.textContent).toMatch(/old file will be replaced/i);
      await userEvent.click(within(group).getByRole('button', { name: /yes, force import/i }));
      await waitFor(() => expect(posts(fn)).toHaveLength(1));
      expect(String(posts(fn)[0]![0])).toBe('/api/replacements/5/force');
    });

    it('announces a force and moves the focus to a stable place', async () => {
      let state: ReplacementView['state'] = 'needs_confirmation';
      mockFetch(
        routes(() => ({ body: [toConfirm({ state })] }), {
          'POST /api/replacements/5/force': () => {
            state = 'importing';
            return { body: { ok: true } };
          },
        }),
      );
      render(<Running />);
      await userEvent.click(await screen.findByRole('button', { name: "Force import" }));
      await userEvent.click(screen.getByRole('button', { name: /yes, force import/i }));
      const notice = await screen.findByText('Forced import started : Le Dernier Phare (2023)');
      expect(notice.getAttribute('role')).toBe('status');
      await screen.findByText(/Importing; the file may be unavailable/);
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    });

    it('forgets a refused action after a later success', async () => {
      let refuse = true;
      mockFetch(
        routes({ body: [toConfirm()] }, {
          'POST /api/replacements/5/abandon': () => (refuse ? { status: 409, body: apiError('INVALID_STATE', 'This replacement no longer awaits a response.') } : { body: { ok: true } }),
        }),
      );
      render(<Running />);
      await userEvent.click(await screen.findByRole('button', { name: "Abandon, keep the old file" }));
      expect((await screen.findByRole('alert')).textContent).toMatch(/no longer awaits a response|no longer awaits/i);
      refuse = false;
      await userEvent.click(screen.getByRole('button', { name: "Abandon, keep the old file" }));
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    });

    it('can step back from forcing', async () => {
      const fn = mockFetch(routes({ body: [toConfirm()] }));
      render(<Running />);
      const force = await screen.findByRole('button', { name: "Force import" });
      await userEvent.click(force);
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('group', { name: /confirm forced import/i })).toBeNull();
      expect(document.activeElement).toBe(force);
      expect(posts(fn)).toHaveLength(0);
    });

    it('abandons and says the download stays where it is', async () => {
      let state: ReplacementView['state'] = 'needs_confirmation';
      const fn = mockFetch(
        routes(() => ({ body: [toConfirm({ state })] }), {
          'POST /api/replacements/5/abandon': () => {
            state = 'abandoned';
            return { body: { ok: true } };
          },
        }),
      );
      render(<Running />);
      await userEvent.click(await screen.findByRole('button', { name: "Abandon, keep the old file" }));
      await waitFor(() => expect(String(posts(fn)[0]![0])).toBe('/api/replacements/5/abandon'));
      const section = (await screen.findByRole('heading', { name: /Replacements in progress/i })).closest('section')!;
      await waitFor(() => expect(section.textContent).toMatch(/Abandoned/));
      expect(section.textContent).toMatch(/stays in the client and in the Radarr queue/);
    });

    it('shows a refused action and refreshes', async () => {
      const fn = mockFetch(routes({ body: [toConfirm()] }, { 'POST /api/replacements/5/abandon': { status: 409, body: apiError('INVALID_STATE', "This replacement no longer awaits a response.") } }));
      render(<Running />);
      await userEvent.click(await screen.findByRole('button', { name: "Abandon, keep the old file" }));
      expect((await screen.findByRole('alert')).textContent).toMatch(/no longer awaits a response/);
      await waitFor(() => expect(reads(fn)).toBeGreaterThan(1));
    });
  });
});

describe('the files of a line waiting for the user', () => {
  const withSample = (over: Partial<ReplacementView> = {}) =>
    toConfirm({
      receivedFiles: [
        { name: 'Film.mkv', sizeBytes: 4 * GB, score: 125, excludedReason: null },
        { name: 'film-sample.mkv', sizeBytes: 0.1 * GB, score: 0, excludedReason: 'Rejected by Radarr: Sample' },
      ],
      ...over,
    });

  it('says which files would be imported and which are left out, and why', async () => {
    mockFetch(routes({ body: [withSample()] }));
    render(<Running />);
    const card = (await screen.findByRole('heading', { name: /Le Dernier Phare/ })).closest('article')!;
    const items = within(card).getAllByRole('listitem');
    expect(items[0]!.textContent).toMatch(/Film\.mkv/);
    expect(items[0]!.textContent).toMatch(/Imported if you force import/);
    expect(items[1]!.textContent).toMatch(/Rejected by Radarr: Sample/);
    // Several files: each keeps its own score, the real score being the lowest.
    expect(items[0]!.textContent).toMatch(/score \+125/);
    expect(within(card).getByRole('button', { name: /Force import/ })).toBeTruthy();
  });

  it('does not repeat the real score beside a single file, and puts the service message after the choice', async () => {
    mockFetch(routes({ body: [toConfirm({ receivedFiles: [{ name: 'Film.mkv', sizeBytes: 4 * GB, score: 125, excludedReason: null }], serviceMessage: 'Not a Custom Format upgrade' })] }));
    render(<Running />);
    const card = (await screen.findByRole('heading', { name: /Le Dernier Phare/ })).closest('article')!;
    expect(within(card).getByRole('listitem').textContent).not.toMatch(/note/);
    const actions = card.querySelector('[data-slot=actions]')!;
    const quote = within(card).getByText(/Not a Custom Format upgrade/);
    expect(actions.compareDocumentPosition(quote) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('offers no force when the files cannot be imported, only the abandon', async () => {
    mockFetch(routes({ body: [withSample({ canForce: false, reason: 'No received file can be imported: Sample' })] }));
    render(<Running />);
    const card = (await screen.findByRole('heading', { name: /Le Dernier Phare/ })).closest('article')!;
    expect(within(card).queryByRole('button', { name: /Force import/ })).toBeNull();
    expect(within(card).getByRole('button', { name: /Abandon, keep the old file/ })).toBeTruthy();
    expect(card.textContent).toMatch(/cannot be imported/);
  });
});

describe('Finished replacements', () => {
  it('lists the last 20, newest first, with reasons as text', async () => {
    const finished = Array.from({ length: 25 }, (_, i) => replacement({ id: 100 - i, title: `Titre ${i}`, state: 'replaced' }));
    finished[1] = replacement({ id: 99, title: 'Échoué', state: 'failed', reason: '<i>Plus de place</i>', serviceMessage: 'disk full' });
    finished[2] = replacement({ id: 98, title: 'Abandoned ici', state: 'abandoned' });
    mockFetch(routes({ body: finished }));
    render(<Finished />);
    const list = (await screen.findByRole('list'));
    expect(list.querySelectorAll('li')).toHaveLength(20);
    expect(screen.getByRole('heading', { level: 1, name: 'Finished' })).toBeTruthy();
    expect(list.textContent).toMatch(/Replaced, 20 GB saved/);
    expect(list.textContent).toContain('<i>Plus de place</i>');
    expect(list.textContent).toContain('Message from Radarr: disk full');
    expect(screen.getByText(/The last 20, newest first/)).toBeTruthy();
    expect(list.querySelector('i')).toBeNull();
    expect(styleAttributes()).toEqual([]);
  });

  it('leaves out what is still active', async () => {
    mockFetch(routes({ body: [replacement({ id: 1, title: 'En route', state: 'downloading' }), replacement({ id: 2, title: 'Fini', state: 'replaced' })] }));
    render(<Finished />);
    expect(await screen.findByText('Fini')).toBeTruthy();
    expect(screen.queryByText('En route')).toBeNull();
  });

  it('says so when nothing has ended', async () => {
    mockFetch(routes({ body: [replacement({ state: 'downloading' })] }));
    render(<Finished />);
    expect(await screen.findByText('No finished replacements')).toBeTruthy();
  });

  it('keeps the tabs, with the current one marked', async () => {
    mockFetch(routes({ body: [] }));
    render(<Finished />);
    const tab = await screen.findByRole('link', { name: 'Finished' });
    expect(tab.getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: /To replace/ }).getAttribute('href')).toBe('/remplacements');
  });
});
