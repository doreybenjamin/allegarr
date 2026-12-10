import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Replacements } from '../../../src/web/pages/Replacements.js';
import { apiError, mockFetch, styleAttributes, type Handler, isChecked } from '../helpers.js';
import { renderLive } from '../live.js';
import { candidates, candidateTitle, choice, overview, progress, radarr } from './fixtures.js';

const LIST = '/api/candidates?limit=25&offset=0';
const reachable = { ...overview, services: overview.services.map((s) => ({ ...s, status: 'reachable' as const })) };
const routes = (over: Record<string, Handler> = {}) => ({
  [`GET ${LIST}`]: { body: candidates(candidateTitle()) },
  'GET /api/replacements?limit=200': { body: [] },
  'GET /api/overview': { body: reachable },
  ...over,
});
const withChoice = (over: Parameters<typeof choice>[0]) => ({ [`GET ${LIST}`]: { body: candidates(candidateTitle({ choices: [choice(over)] })) } });
const posts = (fn: ReturnType<typeof mockFetch>) => fn.mock.calls.filter(([, init]) => init?.method === 'POST');
const listReads = (fn: ReturnType<typeof mockFetch>) => fn.mock.calls.filter(([url]) => String(url) === LIST).length;

/** Opens the confirmation every replacement asks for, then confirms it. */
async function startReplace() {
  await userEvent.click(await screen.findByRole('button', { name: /^Replace/ }));
  await userEvent.click(within(screen.getByRole('group', { name: /confirm replacement/i })).getByRole('button', { name: /start replacement|replace anyway/i }));
}

/** Holds the answer to one request until `release` is called. */
function holdRequest(ending: string, reply: unknown, status = 200) {
  const real = mockFetch(routes());
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).endsWith(ending)) return real(input, init);
      await held;
      return new Response(JSON.stringify(reply), { status });
    }),
  );
  return { real, release };
}

describe('Quality hunt on one film', () => {
  it('asks for a good quality on this film only, then reads the list again', async () => {
    const fn = mockFetch(routes({ 'PUT /api/titles/radarr%3A1/quality': { body: { ok: true } } }));
    render(<Replacements />);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Max quality' }));
    await waitFor(() => expect(fn.mock.calls.some(([url, init]) => String(url).endsWith('/quality') && init?.method === 'PUT')).toBe(true));
    const put = fn.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(JSON.parse(String(put[1]!.body))).toEqual({ enabled: true });
    await waitFor(() => expect(listReads(fn)).toBeGreaterThan(1));
  });

  it('shows a film already on max quality as checked, and turns it off', async () => {
    const fn = mockFetch(routes({ [`GET ${LIST}`]: { body: candidates(candidateTitle({ qualityHunt: true })) }, 'PUT /api/titles/radarr%3A1/quality': { body: { ok: true } } }));
    render(<Replacements />);
    const button = await screen.findByRole('checkbox', { name: 'Max quality' });
    expect(isChecked(button)).toBe(true);
    await userEvent.click(button);
    await waitFor(() => expect(JSON.parse(String(fn.mock.calls.find(([, init]) => init?.method === 'PUT')![1]!.body))).toEqual({ enabled: false }));
  });

  it('keeps the film and says so when nothing fits the weight range', async () => {
    mockFetch(routes({ [`GET ${LIST}`]: { body: candidates(candidateTitle({ qualityHunt: true, choices: [choice({ outOfRange: true, gbPerHour: 8.6 })] })) } }));
    render(<Replacements />);
    expect(await screen.findByText(/nothing fits this movie's weight range/i)).toBeTruthy();
    expect(screen.getByText(/Showing the closest release, out of range/)).toBeTruthy();
    expect(screen.queryByText(/the 3 closest releases/)).toBeNull();
    expect(screen.getByText(/Out of range.*8\.6 GB\/h/)).toBeTruthy();
  });

  it('shows the weight per hour of the choices of a film on max quality', async () => {
    mockFetch(routes({ [`GET ${LIST}`]: { body: candidates(candidateTitle({ qualityHunt: true, choices: [choice({ gbPerHour: 12.4 })] })) } }));
    render(<Replacements />);
    expect(await screen.findByText(/12\.4 GB\/h/)).toBeTruthy();
    expect(screen.queryByText(/out of range/i)).toBeNull();
  });

  it('filters the list on the films on max quality', async () => {
    const fn = mockFetch(routes({ [`GET ${LIST}&qualityMax=1`]: { body: candidates(candidateTitle({ qualityHunt: true })) } }));
    render(<Replacements />);
    await userEvent.click(await screen.findByText('More filters'));
    await userEvent.click(screen.getByRole('switch', { name: /^Max quality only$/i }));
    await waitFor(() => expect(fn.mock.calls.some(([url]) => String(url) === `${LIST}&qualityMax=1`)).toBe(true));
  });

  it('filters the list on the freeleech choices', async () => {
    const fn = mockFetch(routes({ [`GET ${LIST}&freeleech=1`]: { body: candidates(candidateTitle({ choices: [choice({ freeleech: true, downloadCostBytes: 0 })] })) } }));
    render(<Replacements />);
    await userEvent.click(await screen.findByText('More filters'));
    await userEvent.click(screen.getByRole('switch', { name: 'Freeleech only' }));
    await waitFor(() => expect(fn.mock.calls.some(([url]) => String(url) === `${LIST}&freeleech=1`)).toBe(true));
  });

  it('opens the extra filters from a real toggle that says it is open, and counts the active ones when it is closed', async () => {
    const fn = mockFetch(routes({ [`GET ${LIST}&freeleech=1`]: { body: candidates(candidateTitle({ choices: [choice({ freeleech: true, downloadCostBytes: 0 })] })) } }));
    render(<Replacements />);
    const toggle = await screen.findByRole('button', { name: /^More filters/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('switch', { name: 'Freeleech only' })).toBeNull();
    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toBeTruthy();
    await userEvent.click(screen.getByRole('switch', { name: 'Freeleech only' }));
    await waitFor(() => expect(fn.mock.calls.some(([url]) => String(url) === `${LIST}&freeleech=1`)).toBe(true));
    await userEvent.click(toggle);
    expect(screen.queryByRole('switch', { name: 'Freeleech only' })).toBeNull();
    expect(screen.getByRole('button', { name: /^More filters.*1 active filter/ })).toBeTruthy();
  });

  it('is not offered on a series', async () => {
    mockFetch(routes({ [`GET ${LIST}`]: { body: candidates(candidateTitle({ service: 'sonarr', key: 'sonarr:season:1:1' })) } }));
    render(<Replacements />);
    await screen.findByRole('button', { name: /Rescan/i });
    expect(screen.queryByRole('checkbox', { name: 'Max quality' })).toBeNull();
  });
});

describe('What a choice costs on its tracker', () => {
  it('marks a freeleech choice, and says in the confirmation that it does not count', async () => {
    mockFetch(routes(withChoice({ indexer: 'NORD', freeleech: true, downloadCostBytes: 0 })));
    render(<Replacements />);
    expect(await screen.findByText('Freeleech')).toBeTruthy();
    expect(screen.queryByText(/on your ratio/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^Replace/ }));
    expect(screen.getByRole('group', { name: /confirm replacement/i }).textContent).toMatch(/Freeleech: this download does not count toward your ratio on NORD\./);
  });

  it('says what a counted download weighs, here and in the confirmation', async () => {
    mockFetch(routes(withChoice({ indexer: 'NORD', freeleech: false, downloadCostBytes: 38 * 1024 ** 3 })));
    render(<Replacements />);
    expect(await screen.findByText(/38 GB on your ratio/)).toBeTruthy();
    expect(screen.queryByText('Freeleech')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^Replace/ }));
    expect(screen.getByRole('group', { name: /confirm replacement/i }).textContent).toMatch(/On NORD, this download counts as 38 GB downloaded toward your ratio\./);
  });

  it('shows the ratio before and after instead of the bare weight, with the margin in words', async () => {
    const impact = { before: 1.2, after: 1.13, minRatio: 1, level: 'tight' as const, stale: false };
    mockFetch(routes(withChoice({ indexer: 'NORD', downloadCostBytes: 18 * 1024 ** 3, ratioImpact: impact })));
    render(<Replacements />);
    expect(await screen.findByText(/ratio 1\.20 → 1\.13/)).toBeTruthy();
    expect(screen.getByText(/tight margin/)).toBeTruthy();
    expect(screen.queryByText(/on your ratio/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^Replace/ }));
    expect(screen.getByRole('group', { name: /confirm replacement/i }).textContent).toMatch(/Your ratio on NORD would go from 1\.20 to 1\.13/);
  });

  it('says in words when a download would take the ratio under the minimum, and when the entry is old', async () => {
    const impact = { before: 1.05, after: 0.9, minRatio: 1, level: 'below' as const, stale: true };
    mockFetch(routes(withChoice({ indexer: 'NORD', downloadCostBytes: 60 * 1024 ** 3, ratioImpact: impact })));
    render(<Replacements />);
    expect(await screen.findByText(/ratio 1\.05 → 0\.90/)).toBeTruthy();
    expect(screen.getByText(/below your minimum of 1\.00/)).toBeTruthy();
    expect(screen.getByText(/to verify/)).toBeTruthy();
  });

  it('offers to remove the old torrent of a freeleech replacement, checked, its files unchecked, and sends that choice', async () => {
    const fn = mockFetch(routes({ ...withChoice({ id: 11, indexer: 'NORD', freeleech: true, downloadCostBytes: 0 }), 'POST /api/candidates/11/replace': { status: 201, body: { replacementId: 1 } } }));
    render(<Replacements />);
    await userEvent.click(await screen.findByRole('button', { name: /^Replace/ }));
    const group = screen.getByRole('group', { name: /confirm replacement/i });
    expect(isChecked(within(group).getByRole('checkbox', { name: /Remove the old torrent from qBittorrent when done/ }))).toBe(true);
    expect(isChecked(within(group).getByRole('checkbox', { name: /Also delete its downloaded files/ }))).toBe(false);
    await userEvent.click(within(group).getByRole('button', { name: /start replacement/i }));
    await waitFor(() => expect(posts(fn)).toHaveLength(1));
    expect(JSON.parse(String(posts(fn)[0]![1]!.body))).toMatchObject({ removeOldTorrent: true, removeOldFiles: false });
  });

  it('does not offer it for a release that counts', async () => {
    const fn = mockFetch(routes({ ...withChoice({ id: 11, freeleech: false, downloadCostBytes: 5 }), 'POST /api/candidates/11/replace': { status: 201, body: { replacementId: 1 } } }));
    render(<Replacements />);
    await userEvent.click(await screen.findByRole('button', { name: /^Replace/ }));
    expect(screen.queryByRole('checkbox', { name: /Remove the old torrent from qBittorrent when done/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /start replacement/i }));
    await waitFor(() => expect(posts(fn)).toHaveLength(1));
    expect(JSON.parse(String(posts(fn)[0]![1]!.body))).not.toHaveProperty('removeOldTorrent');
  });

  it('points at the choice with the best savedfor its cost', async () => {
    mockFetch(
      routes({
        [`GET ${LIST}`]: {
          body: candidates(candidateTitle({ choices: [choice({ id: 1, downloadCostBytes: 38 * 1024 ** 3 }), choice({ id: 2, gainBytes: 30 * 1024 ** 3, downloadCostBytes: 8 * 1024 ** 3, tradeoff: true })] })),
        },
      }),
    );
    render(<Replacements />);
    expect(await screen.findByText(/Best compromise for your ratio: 30 GB saved for 8 GB counted/)).toBeTruthy();
  });

  it('says nothing of a cost it does not know', async () => {
    mockFetch(routes(withChoice({ freeleech: false, downloadCostBytes: null })));
    render(<Replacements />);
    await screen.findByRole('button', { name: /^Replace/ });
    expect(screen.queryByText('Freeleech')).toBeNull();
    expect(screen.queryByText(/on your ratio/)).toBeNull();
  });
});

describe('Replacements search', () => {
  const url = (query: string) => `/api/candidates?limit=25&offset=0${query}`;

  it('searches by title on the server, without a request per keystroke, and tells how many were found', async () => {
    const fn = mockFetch(routes({ [`GET ${url('&q=maree')}`]: { body: { titles: [candidateTitle()], total: 3 } } }));
    render(<Replacements />);
    await screen.findByText('Les Marées de fer (2021)');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search for a title' }), 'maree');
    expect(fn.mock.calls.some(([u]) => String(u).includes('q=mar&') || String(u).endsWith('q=mar'))).toBe(false);
    await waitFor(() => expect(fn).toHaveBeenCalledWith(url('&q=maree'), expect.anything()));
    expect((await screen.findByText('3 titles found')).getAttribute('role')).toBe('status');
    expect(fn.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  });

  it('opens already searched when a link from the overview names the title', async () => {
    window.history.replaceState(null, '', '/remplacements?q=Mar%C3%A9es');
    const fn = mockFetch(routes({ [`GET ${url('&q=Mar%C3%A9es')}`]: { body: candidates(candidateTitle()) } }));
    render(<Replacements />);
    expect((screen.getByRole('searchbox', { name: 'Search for a title' }) as HTMLInputElement).value).toBe('Marées');
    await screen.findByText('Les Marées de fer (2021)');
    expect(fn.mock.calls.some(([u]) => String(u) === LIST)).toBe(false);
    window.history.replaceState(null, '', '/');
  });

  it('quotes a search that finds nothing as text', async () => {
    mockFetch(routes({ [`GET ${url('&q=%3Cb%3Ex')}`]: { body: candidates() } }));
    render(<Replacements />);
    await screen.findByText('Les Marées de fer (2021)');
    await userEvent.type(screen.getByRole('searchbox'), '<b>x');
    expect((await screen.findByText(/Nothing contains/)).textContent).toContain('“<b>x”');
    expect(document.querySelector('b')).toBeNull();
  });
});

describe('Replacements tracker filter and tabs', () => {
  const url = (query: string) => `/api/candidates?limit=25&offset=0${query}`;

  it('lists the trackers that have a choice, and reads only the choices of the one picked', async () => {
    const fn = mockFetch(routes({ [`GET ${url('&indexer=NORD')}`]: { body: candidates(candidateTitle({ choices: [choice({ indexer: 'NORD' })] })) } }));
    render(<Replacements />);
    await screen.findByText('Les Marées de fer (2021)');
    await userEvent.click(screen.getByText('More filters'));
    const select = screen.getByRole('combobox', { name: 'Indexer' });
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['All', 'NORD', 'TR4KER', 'V3X']);
    await userEvent.selectOptions(select, 'NORD');
    await waitFor(() => expect(fn).toHaveBeenCalledWith(url('&indexer=NORD'), expect.anything()));
  });

  it('shows the ratio of the tracker in the filter, and says when none was entered', async () => {
    const withRatio = { ...candidates(candidateTitle({ choices: [choice({ indexer: 'NORD' })] })), indexerRatio: { indexer: 'NORD', ratio: 1.2, minRatio: 1, stale: false } };
    mockFetch(routes({ [`GET ${url('&indexer=NORD')}`]: { body: withRatio }, [`GET ${url('&indexer=V3X')}`]: { body: candidates(candidateTitle()) } }));
    render(<Replacements />);
    await screen.findByText('Les Marées de fer (2021)');
    await userEvent.click(screen.getByText('More filters'));
    const select = screen.getByRole('combobox', { name: 'Indexer' });
    await userEvent.selectOptions(select, 'NORD');
    expect(await screen.findByText(/Your ratio on NORD: 1\.20/)).toBeTruthy();
    expect(screen.getByText(/minimum 1\.00/)).toBeTruthy();
    await userEvent.selectOptions(select, 'V3X');
    expect(await screen.findByText(/No ratio entered for V3X/)).toBeTruthy();
  });

  it('says on each title whether the choice of the tracker is its best, or where a better one is', async () => {
    const better = candidateTitle({ key: 'radarr:2', title: 'Autre film', choices: [choice({ id: 12, indexer: 'NORD' })], betterElsewhere: { indexer: 'V3X', gainBytes: 40 * 1024 ** 3 } });
    mockFetch(routes({ [`GET ${url('&indexer=NORD')}`]: { body: candidates(candidateTitle({ choices: [choice({ indexer: 'NORD' })] }), better) } }));
    render(<Replacements />);
    await screen.findByText('Les Marées de fer (2021)');
    expect(screen.queryByText(/Best choice for the title across all trackers/)).toBeNull();
    await userEvent.click(screen.getByText('More filters'));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Indexer' }), 'NORD');
    await screen.findByText(/Best choice for the title across all trackers/);
    expect(screen.getAllByText(/Best choice for the title across all trackers/)).toHaveLength(1);
    expect(screen.getByText(/A better choice exists on V3X/).textContent).toContain('40');
  });

  it('warns at the top when a service cannot be reached', async () => {
    mockFetch({
      ...routes({ 'GET /api/overview': { body: overview } }),
      'GET /api/progress': { body: progress },
      'GET /api/connections': { body: [radarr] },
      'GET /api/candidates?limit=1': { body: candidates() },
    });
    renderLive(<Replacements />);
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringMatching(/Sonarr: unreachable/));
  });

  it('leads to the page of what is under way, with its count', async () => {
    const { replacement } = await import('./fixtures.js');
    mockFetch(routes({ 'GET /api/replacements?limit=200': { body: [replacement({ state: 'needs_confirmation' })] } }));
    render(<Replacements />);
    const link = await screen.findByRole('link', { name: /In progress/ });
    expect(link.getAttribute('href')).toBe('/en-cours');
    expect(link.textContent).toContain('1');
  });
});

describe('Replacements list', () => {
  it('shows indexer, release, size, gain, score, quality, language, seeders, age and scan date', async () => {
    mockFetch(routes());
    render(<Replacements />);
    const row = (await screen.findByText(/Les\.Marees\.de\.Fer/)).closest('[data-slot=choice-row]')!;
    const text = row.textContent!;
    expect(text).toContain('TR4KER');
    expect(text).toMatch(/38 GB/);
    expect(text).toMatch(/33\.5 GB/);
    expect(text).toMatch(/\+200/);
    expect(text).toContain('Bluray-2160p');
    expect(text).toMatch(/Français, Anglais/);
    expect(text).toContain('42');
    expect(text).toMatch(/3 d ago/);
    const group = row.closest('[data-slot=candidate]')!;
    expect(group.textContent).toMatch(/71\.5 GB/);
    expect(group.textContent).toContain('Remux-2160p');
    expect(group.textContent).toMatch(/Scanned on Nov/);
    // The current size is said once, under the figure: the current-file line keeps the score and the quality.
    expect(group.querySelector('[data-slot=candidate-now]')!.textContent).not.toMatch(/current/);
    expect(styleAttributes()).toEqual([]);
  });

  it('explains Max quality in a visible line, not only on hover', async () => {
    mockFetch(routes());
    render(<Replacements />);
    const box = await screen.findByRole('checkbox', { name: 'Max quality' });
    expect(box.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(box.getAttribute('aria-describedby')!)!.textContent).toMatch(/even if it weighs more/);
  });

  it('keeps a release name on one line, as text, with the full name for the hover', async () => {
    const name = 'Les.Marees.de.Fer.2160p.WEB-DL.x265_EXEMPLE';
    mockFetch(routes(withChoice({ releaseTitle: name })));
    render(<Replacements />);
    const cell = await screen.findByTitle(name);
    expect(cell.textContent).toBe(name);
    expect(cell.querySelector('wbr')).toBeNull();
    expect(cell.closest('[data-slot=choice-row]')!.querySelector('[title="TR4KER"]')!.textContent).toBe('TR4KER');
  });

  it('paints a 1080p quality apart from a 2160p one', async () => {
    mockFetch(routes(withChoice({ qualityName: 'WEBDL-1080p' })));
    render(<Replacements />);
    const row = (await screen.findByText('WEBDL-1080p')).closest('[data-slot=choice-row]')!;
    expect(row.querySelector('[data-slot=facts] [data-role="quality-1080"]')?.textContent).toContain('WEBDL-1080p');
    expect(row.querySelector('[data-slot=facts] [data-role="quality"]')).toBeNull();
    // The current file is described in the board's header, above its choices.
    expect(row.closest('[data-slot=candidate]')!.querySelector('[data-slot=candidate-now] [data-role="quality"]')?.textContent).toContain('Remux-2160p');
  });

  it('says the release name, then indexer, quality, language, seeders and age', async () => {
    mockFetch(routes());
    render(<Replacements />);
    const cell = (await screen.findByText(/Les\.Marees\.de\.Fer/)).closest('[data-slot=choice-main]')!;
    const name = cell.querySelector('[data-slot=release-name]')!;
    const meta = cell.querySelector('[data-slot=facts]')!;
    expect(name.compareDocumentPosition(meta) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(meta.textContent).toContain('Bluray-2160p');
    expect(meta.textContent).toContain('Français, Anglais');
    expect(meta.textContent).toMatch(/42 seeders/);
    expect(meta.textContent).toMatch(/posted 3 d ago/);
    expect(meta.textContent).toMatch(/Score \+200/);
    // The current score is the header's: a choice does not repeat it.
    expect(meta.textContent).not.toMatch(/current/i);
    expect(name.querySelector('svg')).toBeNull();
    expect(meta.textContent).not.toMatch(/announced/i);
  });

  it('says announced and explains once that the real file can score lower', async () => {
    mockFetch(routes());
    render(<Replacements />);
    await screen.findByText('Les Marées de fer (2021)');
    expect(document.querySelector('[data-slot=score]')!.getAttribute('aria-label')).toMatch(/announced score/i);
    expect(screen.getAllByText(/file received may score lower/i)).toHaveLength(1);
  });

  it('cuts a long release name on a separator, never through a word', async () => {
    const name = 'Dark.S03.MULTI.VFF.2160p.10bit.WEBRiP.EAC3.x265';
    mockFetch(routes(withChoice({ releaseTitle: name })));
    render(<Replacements />);
    const cell = await screen.findByTitle(name);
    const end = cell.querySelector('[data-slot=release-end]')!.textContent!;
    expect(cell.textContent).toBe(name);
    expect(end.startsWith('.') || end.startsWith('-') || end.startsWith(' ')).toBe(true);
    expect(end).toContain('WEBRiP');
  });

  // Cut in two for the eye, whole for the clipboard: a name must match Radarr and Prowlarr character for character.
  it('copies a cut release name whole, on one line', async () => {
    const name = 'Dark.S03.MULTI.VFF.2160p.10bit.WEBRiP.EAC3.x265';
    mockFetch(routes(withChoice({ releaseTitle: name })));
    render(<Replacements />);
    const cell = await screen.findByTitle(name);
    const range = document.createRange();
    range.selectNodeContents(cell);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    const setData = vi.fn();
    fireEvent.copy(cell, { clipboardData: { setData } });
    expect(setData).toHaveBeenCalledWith('text/plain', name);
  });

  it('renders a release name containing HTML as text', async () => {
    const name = '<img src=x onerror=alert(1)>';
    mockFetch(routes(withChoice({ releaseTitle: name })));
    render(<Replacements />);
    const cell = (await screen.findByText(name)).closest('[data-slot=release-name]')!;
    expect(cell.getAttribute('title')).toBe(name);
    expect(document.querySelector('img')).toBeNull();
  });

  it('reserves the orange button for a choice that frees space', async () => {
    mockFetch(routes());
    const { unmount } = render(<Replacements />);
    const gain = (await screen.findByRole('button', { name: /^Replace/ })) as HTMLButtonElement;
    expect(gain.className).toMatch(/bg-primary|default/);
    expect(gain.getAttribute('aria-label')).toMatch(/saved/);
    expect(screen.queryByText(/Best choice for the title/)).toBeNull();
    unmount();

    mockFetch(routes(withChoice({ gainBytes: -2 * 1024 ** 3, outOfRange: true, gbPerHour: 22.7 })));
    render(<Replacements />);
    const heavy = (await screen.findByRole('button', { name: /^Replace/ })) as HTMLButtonElement;
    expect(heavy.className).toMatch(/secondary/);
    expect(heavy.getAttribute('aria-label')).toMatch(/heavier/);
    expect(heavy.getAttribute('aria-label')).toMatch(/out of range/);
    expect(screen.queryByText(/Best choice for the title/)).toBeNull();
  });

  it('names the rescan on the button', async () => {
    mockFetch(routes());
    render(<Replacements />);
    const button = await screen.findByRole('button', { name: /Rescan/i });
    expect(button.textContent).toMatch(/Rescan/);
    expect(button.querySelector('.sr-only')).toBeNull();
  });

  it('shows the scan date of each title or "never scanned"', async () => {
    mockFetch(routes({ [`GET ${LIST}`]: { body: candidates(candidateTitle({ key: 'a', lastScannedAt: null }), candidateTitle({ key: 'b', title: 'Autre' })) } }));
    render(<Replacements />);
    expect(await screen.findByText(/never scanned/i)).toBeTruthy();
    expect(screen.getByText(/Scanned on Nov/)).toBeTruthy();
  });

  it('flags a lower score and asks for confirmation before replacing', async () => {
    const fn = mockFetch(routes({ ...withChoice({ id: 11, lowerScore: true, score: 100, scoreDelta: -100 }), 'POST /api/candidates/11/replace': { status: 201, body: { replacementId: 5 } } }));
    render(<Replacements />);
    expect(await screen.findByText('Lower score')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Replace…/ }));
    expect(posts(fn)).toHaveLength(0);
    const group = screen.getByRole('group', { name: /confirm replacement/i });
    expect(group.textContent).toMatch(/\+100/);
    expect(group.textContent).toMatch(/\+200/);
    await userEvent.click(within(group).getByRole('button', { name: /replace anyway/i }));
    await waitFor(() => expect(posts(fn)).toHaveLength(1));
    expect(JSON.parse(String(posts(fn)[0]![1]!.body))).toEqual({ confirmLowerScore: true, expected: { releaseTitle: expect.any(String), sizeBytes: expect.any(Number) } });
  });

  it('cancels a confirmation without any request, and gives the focus back', async () => {
    const fn = mockFetch(routes(withChoice({ lowerScore: true, score: 100 })));
    render(<Replacements />);
    const open = await screen.findByRole('button', { name: /^Replace…/ });
    await userEvent.click(open);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('group', { name: /confirm replacement/i })).toBeNull();
    expect(document.activeElement).toBe(open);
    expect(posts(fn)).toHaveLength(0);
  });

  it('cancels a confirmation with Escape', async () => {
    const fn = mockFetch(routes(withChoice({ lowerScore: true, score: 100 })));
    render(<Replacements />);
    const open = await screen.findByRole('button', { name: /^Replace…/ });
    await userEvent.click(open);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: /confirm replacement/i })).toBeNull();
    expect(document.activeElement).toBe(open);
    expect(posts(fn)).toHaveLength(0);
  });

  it('announces a started replacement outside the row and moves the focus to a stable place', async () => {
    let started = false;
    mockFetch(
      routes({
        [`GET ${LIST}`]: () => ({ body: candidates(...(started ? [] : [candidateTitle()])) }),
        'POST /api/candidates/11/replace': () => {
          started = true;
          return { status: 201, body: { replacementId: 5 } };
        },
      }),
    );
    render(<Replacements />);
    await startReplace();
    const notice = await screen.findByText('Replacement started: Les Marées de fer (2021)');
    expect(notice.getAttribute('role')).toBe('status');
    await screen.findByText(/no suggested replacements/i);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('does not lose the focus when a refused start removes the row', async () => {
    let gone = false;
    mockFetch(
      routes({
        [`GET ${LIST}`]: () => ({ body: gone ? candidates() : candidates(candidateTitle()) }),
        'POST /api/candidates/11/replace': () => {
          gone = true;
          return { status: 409, body: apiError('RELEASE_GONE', 'This release is no longer available.') };
        },
      }),
    );
    render(<Replacements />);
    await startReplace();
    await screen.findByText(/no suggested replacements/i);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 })));
  });

  it('clears an earlier refusal after a later success', async () => {
    let refuse = true;
    mockFetch(
      routes({
        'POST /api/candidates/11/replace': () => ({ status: 409, body: apiError('FILE_CHANGED', 'The current file changed.') }),
        'POST /api/titles/radarr%3A1/rescan': () => {
          refuse = false;
          return { body: { ok: true } };
        },
      }),
    );
    render(<Replacements />);
    await startReplace();
    expect((await screen.findByRole('alert')).textContent).toMatch(/changed/);
    await userEvent.click(screen.getByRole('button', { name: /Rescan/i }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(refuse).toBe(false);
  });

  it('adds the redownload warning only when redownloadRisk is set', async () => {
    mockFetch(routes(withChoice({ lowerScore: true, score: 100, redownloadRisk: false })));
    const { unmount } = render(<Replacements />);
    await userEvent.click(await screen.findByRole('button', { name: /^Replace…/ }));
    expect(screen.queryByText(/version plus lourde/i)).toBeNull();
    unmount();

    mockFetch(routes(withChoice({ lowerScore: true, score: 100, redownloadRisk: true })));
    render(<Replacements />);
    await userEvent.click(await screen.findByRole('button', { name: /^Replace…/ }));
    const group = screen.getByRole('group', { name: /confirm replacement/i });
    expect(group.textContent).toMatch(/Radarr may download a heavier version later/);
  });

  describe('stop monitoring after the replacement', () => {
    const replacePost = { 'POST /api/candidates/11/replace': { status: 201, body: { replacementId: 5 } } };
    const confirmBody = (fn: ReturnType<typeof mockFetch>) => JSON.parse(String(posts(fn)[0]![1]!.body));

    it('offers it only when a heavier version could come back', async () => {
      mockFetch(routes(withChoice({ redownloadRisk: false })));
      render(<Replacements />);
      await userEvent.click(await screen.findByRole('button', { name: /^Replace…/ }));
      expect(within(screen.getByRole('group', { name: /confirm replacement/i })).queryByRole('checkbox')).toBeNull();
    });

    it('checks it by default, says what it does, and sends it with the click', async () => {
      const fn = mockFetch(routes({ ...withChoice({ redownloadRisk: true }), ...replacePost }));
      render(<Replacements />);
      await userEvent.click(await screen.findByRole('button', { name: /^Replace…/ }));
      const group = screen.getByRole('group', { name: /confirm replacement/i });
      const box = within(group).getByRole('checkbox', { name: /Stop monitoring this title in Radarr after replacement/i });
      expect(isChecked(box)).toBe(true);
      expect(posts(fn)).toHaveLength(0);
      await userEvent.click(within(group).getByRole('button', { name: /start replacement/i }));
      await waitFor(() => expect(posts(fn)).toHaveLength(1));
      expect(confirmBody(fn)).toMatchObject({ confirmLowerScore: false, stopMonitoring: true });
    });

    it('sends nothing about it once unchecked', async () => {
      const fn = mockFetch(routes({ ...withChoice({ redownloadRisk: true }), ...replacePost }));
      render(<Replacements />);
      await userEvent.click(await screen.findByRole('button', { name: /^Replace…/ }));
      await userEvent.click(screen.getByRole('checkbox', { name: /Stop monitoring this title in Radarr/i }));
      await userEvent.click(screen.getByRole('button', { name: /start replacement/i }));
      await waitFor(() => expect(posts(fn)).toHaveLength(1));
      expect(confirmBody(fn)).not.toHaveProperty('stopMonitoring');
    });

    it('starts checked again each time the confirmation opens', async () => {
      mockFetch(routes(withChoice({ redownloadRisk: true })));
      render(<Replacements />);
      await userEvent.click(await screen.findByRole('button', { name: /^Replace…/ }));
      await userEvent.click(screen.getByRole('checkbox', { name: /Stop monitoring this title in Radarr/i }));
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await userEvent.click(screen.getByRole('button', { name: /^Replace…/ }));
      expect(isChecked(screen.getByRole('checkbox', { name: /Stop monitoring this title in Radarr/i }))).toBe(true);
    });
  });

  it('warns once under the title when a redownload is possible, even with several choices', async () => {
    mockFetch(
      routes({
        [`GET ${LIST}`]: {
          body: candidates(candidateTitle({ service: 'sonarr', choices: [choice({ redownloadRisk: true }), choice({ id: 12, redownloadRisk: true, releaseTitle: 'Autre.Release.2160p' })] })),
        },
      }),
    );
    render(<Replacements />);
    expect(await screen.findAllByText(/may download a heavier version later/i)).toHaveLength(1);
  });

  it('reads a season score as announced against the current range', async () => {
    mockFetch(routes({ [`GET ${LIST}`]: { body: candidates(candidateTitle({ currentScore: { min: 30, max: 180 }, choices: [choice({ score: 235 })] })) } }));
    render(<Replacements />);
    const cell = (await screen.findByText('+235')).closest('[data-slot=score]')!;
    expect(cell.getAttribute('aria-label')).toMatch(/Announced score \+235/);
    expect(cell.getAttribute('aria-label')).toMatch(/current \+30 to \+180/);
    expect(cell.getAttribute('aria-label')).toMatch(/depending on episodes/);
    expect(cell.textContent).toMatch(/Score \+235/);
    expect(cell.textContent).not.toMatch(/current/i);
    expect(cell.textContent).not.toMatch(/announced/i);
    const card = cell.closest('[data-slot=candidate]')!;
    expect(card.textContent).toMatch(/depending on episodes/);
    const low = card.querySelector('[data-slot=note-low]');
    const high = card.querySelector('[data-slot=note-high]');
    expect(low?.textContent).toBe('+30');
    expect(high?.textContent).toBe('+180');
    expect(low!.compareDocumentPosition(high!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('starts nothing before the confirmation, even when the score is not lower', async () => {
    const fn = mockFetch(routes({ 'POST /api/candidates/11/replace': { status: 201, body: { replacementId: 5 } } }));
    render(<Replacements />);
    await userEvent.click(await screen.findByRole('button', { name: /^Replace…/ }));
    const group = screen.getByRole('group', { name: /confirm replacement/i });
    expect(group.textContent).toContain('Les.Marees.de.Fer.2021.VOF.2160p.BluRay.x265-EXEMPLE');
    expect(group.textContent).toMatch(/only replaced once the new one is received/);
    expect(posts(fn)).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: /start replacement/i }));
    await waitFor(() => expect(posts(fn)).toHaveLength(1));
    expect(String(posts(fn)[0]![0])).toBe('/api/candidates/11/replace');
    // What the page showed goes with the click: the server refuses if the choice is no longer that release.
    expect(JSON.parse(String(posts(fn)[0]![1]!.body))).toEqual({
      confirmLowerScore: false,
      expected: { releaseTitle: 'Les.Marees.de.Fer.2021.VOF.2160p.BluRay.x265-EXEMPLE', sizeBytes: 38 * 1024 ** 3 },
    });
    await waitFor(() => expect(listReads(fn)).toBeGreaterThan(1));
  });

  it('disables the button after a click', async () => {
    const { release } = holdRequest('/replace', { replacementId: 5 }, 201);
    render(<Replacements />);
    const button = (await screen.findByRole('button', { name: /^Replace/ })) as HTMLButtonElement;
    await userEvent.click(button);
    await userEvent.click(screen.getByRole('button', { name: /start replacement/i }));
    expect(button.disabled).toBe(true);
    expect(button.textContent).toMatch(/checking/i);
    release();
  });

  it.each([
    ['RELEASE_GONE', 409, 'This release is no longer available.'],
    ['FILE_CHANGED', 409, 'The current file changed: savings were recalculated.'],
    ['ALREADY_RUNNING', 409, 'A replacement is already in progress for this title.'],
    ['CONFIRM_REQUIRED', 409, 'This action requires confirmation.'],
    ['NO_CONNECTOR', 503, 'Radarr is not configured.'],
    ['SERVICE_ERROR', 502, 'Radarr is not responding.'],
  ])('shows the message of %s and refreshes the list', async (code, status, message) => {
    const fn = mockFetch(routes({ 'POST /api/candidates/11/replace': { status, body: apiError(code, message) } }));
    render(<Replacements />);
    await startReplace();
    expect((await screen.findByRole('alert')).textContent).toContain(message);
    await waitFor(() => expect(listReads(fn)).toBeGreaterThan(1));
    expect(((await screen.findByRole('button', { name: /^Replace/ })) as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps the message when the title has left the list after the refresh', async () => {
    let gone = false;
    mockFetch(
      routes({
        [`GET ${LIST}`]: () => ({ body: gone ? candidates() : candidates(candidateTitle()) }),
        'POST /api/candidates/11/replace': () => {
          gone = true;
          return { status: 409, body: apiError('RELEASE_GONE', 'This release is no longer available.') };
        },
      }),
    );
    render(<Replacements />);
    await startReplace();
    await screen.findByText(/no suggested replacements/i);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Les Marées de fer.*no longer available/);
  });

  it('disables a rescan while it runs and says so', async () => {
    const { real, release } = holdRequest('/rescan', { ok: true });
    render(<Replacements />);
    await userEvent.click(await screen.findByRole('button', { name: /Rescan/i }));
    const busy = screen.getByRole('button', { name: /scan in progress/i }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    release();
    expect(await screen.findByRole('button', { name: /Rescan/i })).toBeTruthy();
    await waitFor(() => expect(listReads(real)).toBeGreaterThan(1));
  });

  it('encodes the title key of a rescan', async () => {
    const fn = mockFetch(routes({ [`GET ${LIST}`]: { body: candidates(candidateTitle({ key: 'sonarr:season:1:2' })) }, 'POST /api/titles/sonarr%3Aseason%3A1%3A2/rescan': { body: { ok: true } } }));
    render(<Replacements />);
    await userEvent.click(await screen.findByRole('button', { name: /Rescan/i }));
    await waitFor(() => expect(posts(fn)).toHaveLength(1));
  });

  it('says when to retry a rescan refused as too soon', async () => {
    mockFetch(routes({ 'POST /api/titles/radarr%3A1/rescan': { status: 429, body: apiError('TOO_SOON', 'A search was just run', { retryAfterSeconds: 25 }) } }));
    render(<Replacements />);
    await userEvent.click(await screen.findByRole('button', { name: /Rescan/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Try again in 25 s/);
  });

  it('shows the message of a rescan refused during a replacement', async () => {
    mockFetch(routes({ 'POST /api/titles/radarr%3A1/rescan': { status: 409, body: apiError('REPLACEMENT_RUNNING', 'A replacement is running for this title') } }));
    render(<Replacements />);
    await userEvent.click(await screen.findByRole('button', { name: /Rescan/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/replacement is running/);
  });

  it('filters by service and starts asavedat the first page', async () => {
    const fn = mockFetch(routes({ 'GET /api/candidates?limit=25&offset=0&service=sonarr': { body: candidates(candidateTitle({ title: 'Une series', service: 'sonarr' })) } }));
    render(<Replacements />);
    await screen.findByText('Les Marées de fer (2021)');
    await userEvent.click(screen.getByRole('tab', { name: 'Series' }));
    expect(await screen.findByText('Une series')).toBeTruthy();
    expect(fn).toHaveBeenCalledWith('/api/candidates?limit=25&offset=0&service=sonarr', expect.anything());
  });

  it('paginates', async () => {
    mockFetch(routes({ [`GET ${LIST}`]: { body: { titles: [candidateTitle()], total: 30 } }, 'GET /api/candidates?limit=25&offset=25': { body: { titles: [candidateTitle({ title: 'Page deux' })], total: 30 } } }));
    render(<Replacements />);
    await screen.findByText('Les Marées de fer (2021)');
    expect((screen.getByRole('button', { name: /previous/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/1–25 of 30/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(await screen.findByText('Page deux')).toBeTruthy();
    expect(screen.getByText(/26–30 of 30/)).toBeTruthy();
  });

  it('has a loading state', () => {
    mockFetch(routes());
    render(<Replacements />);
    expect(screen.getAllByRole('status').some((s) => /loading/i.test(s.textContent ?? ''))).toBe(true);
  });

  it('has an empty state', async () => {
    mockFetch(routes({ [`GET ${LIST}`]: { body: candidates() } }));
    render(<Replacements />);
    expect(await screen.findByText(/no suggested replacements/i)).toBeTruthy();
  });

  it('has an error state with a retry', async () => {
    mockFetch(routes({ [`GET ${LIST}`]: { status: 500, body: apiError('INTERNAL', 'An internal error occurred.') } }));
    render(<Replacements />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/internal error/i);
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
  });
});
