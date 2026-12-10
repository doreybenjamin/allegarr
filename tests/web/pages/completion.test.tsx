import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CompletionNetworkView, CompletionResponse, SonderCatalog, SonderCatalogTitle, SonderItemView, SonderOptions, SonderState } from '../../../src/shared/types.js';
import { Completion, CompletionSelection } from '../../../src/web/pages/Completion.js';
import { isChecked, mockFetch, styleAttributes, type Handler } from '../helpers.js';

const GiB = 1024 ** 3;

const options: SonderOptions = {
  radarr: { profiles: [{ id: 4, name: 'HD-1080p' }, { id: 5, name: 'Light' }], rootFolders: [{ path: '/data/films' }, { path: '/data/films-2' }], tags: [] },
  sonarr: { profiles: [{ id: 2, name: 'HD' }], rootFolders: [{ path: '/data/series' }], tags: [{ id: 3, label: 'anime' }, { id: 7, label: 'fr' }] },
  radarrError: null,
  sonarrError: null,
};

const state = (over: Partial<SonderState> = {}): SonderState => ({
  tmdb: 'ok',
  networks: [
    { id: 'apple-tv', name: 'Apple TV+' },
    { id: 'netflix', name: 'Netflix' },
  ],
  totalBytes: 0,
  estimatedTitles: 0,
  pendingTitles: 0,
  items: [],
  ...over,
});

const itemView = (over: Partial<SonderItemView> = {}): SonderItemView => ({
  id: 1,
  networkId: 'apple-tv',
  kind: 'movie',
  title: 'Witness',
  year: 2024,
  status: 'estimated',
  sizeBytes: 3 * GiB,
  error: null,
  poster: null,
  popularity: 0,
  rating: 0,
  votes: 0,
  arrId: 31,
  qualityProfileId: 4,
  held: false,
  choices: [],
  airingSeasons: [],
  followed: false,
  ...over,
});

const entry = (tmdbId: number, title: string, year: number | null, inLibrary = false, over: Partial<SonderCatalogTitle> = {}): SonderCatalogTitle => ({
  tmdbId,
  title,
  year,
  inLibrary,
  tracked: inLibrary,
  poster: null,
  popularity: 0,
  rating: 0,
  votes: 0,
  ...over,
});

const catalog: SonderCatalog = {
  networkId: 'apple-tv',
  truncated: false,
  movies: [entry(10, 'Witness', 2024), entry(11, 'Already here', 2020, true), entry(12, 'Suite', 2025)],
  series: [entry(20, 'Silo', 2023)],
};

const figures = (total: number, held: number, queued = 0, heldBytes = 0) => ({ total, held, queued, heldBytes });

const network = (id: string, name: string, over: Partial<CompletionNetworkView> = {}): CompletionNetworkView => ({
  id,
  name,
  error: null,
  movies: figures(3, 1, 0, 4 * GiB),
  series: figures(1, 0),
  estimatedBytes: 0,
  estimatedTitles: 0,
  unpricedTitles: 0,
  airingTitles: 0,
  pendingTitles: 0,
  seedBytes: 0,
  seedDays: 0,
  logo: null,
  library: [],
  ...over,
});

const libraryTitle = (over: Partial<CompletionNetworkView['library'][number]> = {}): CompletionNetworkView['library'][number] => ({
  kind: 'series',
  tmdbId: 90,
  arrId: 7,
  title: 'Bluey',
  year: 2018,
  poster: null,
  popularity: 0,
  rating: 0,
  votes: 0,
  profileId: 2,
  ...over,
});

const overview = (over: Partial<CompletionResponse> = {}): CompletionResponse => ({
  tmdb: 'ok',
  networks: [network('apple-tv', 'Apple TV+'), network('netflix', 'Netflix')],
  ...over,
});

function renderCompletion(routes: Record<string, Handler>) {
  const fn = mockFetch({ 'GET /api/sonder/completion': { body: overview() }, 'GET /api/sonder': { body: state() }, ...routes });
  render(<Completion />);
  return fn;
}

/** The page where the titles of one network are checked. */
function renderSelection(routes: Record<string, Handler>, networkId = 'apple-tv') {
  window.history.replaceState(null, '', `/completion/selection?reseau=${networkId}`);
  const fn = mockFetch({ 'GET /api/sonder/completion': { body: overview() }, 'GET /api/sonder/options': { body: options }, ...routes });
  render(<CompletionSelection />);
  return fn;
}

describe('Completion', () => {
  it('says a season on air is left to Sonarr, and follows the series on one confirmed click', async () => {
    const silo = itemView({ kind: 'series', title: 'Silo', sizeBytes: 0, airingSeasons: [2], qualityProfileId: 2 });
    const fn = renderCompletion({
      'GET /api/sonder': { body: state({ items: [silo] }) },
      'GET /api/sonder/options': { body: options },
      'POST /api/sonder/items/1/follow': { body: { ok: true } },
    });
    const panel = await screen.findByRole('region', { name: 'Added titles and in the library' });
    expect(await within(panel).findByText('Season 2 airing, left to Sonarr')).toBeTruthy();
    expect(panel.textContent).toMatch(/1 series airing/);
    expect(panel.textContent).not.toMatch(/with no release/);
    await userEvent.click(within(panel).getByRole('button', { name: 'Follow in Sonarr…' }));
    expect(within(panel).getByText(/Sonarr may download them/)).toBeTruthy();
    const posted = () => fn.mock.calls.filter(([url]) => String(url).endsWith('/follow')).length;
    expect(posted()).toBe(0);
    await userEvent.click(within(panel).getByRole('button', { name: 'Follow in Sonarr' }));
    await waitFor(() => expect(posted()).toBe(1));
  });

  it('lists the library titles of each network after the added ones, one each under "All"', async () => {
    const bluey = libraryTitle();
    const followed = libraryTitle({ kind: 'movie', tmdbId: 31, arrId: 31, title: 'Witness' });
    renderCompletion({
      'GET /api/sonder/completion': { body: overview({ networks: [network('apple-tv', 'Apple TV+', { library: [bluey] }), network('netflix', 'Netflix', { library: [bluey, followed] })] }) },
      'GET /api/sonder': { body: state({ items: [itemView()] }) },
      'GET /api/sonder/options': { body: options },
    });
    const panel = await screen.findByRole('region', { name: 'Added titles and in the library' });
    expect(await within(panel).findByRole('tab', { name: 'All · 2' })).toBeTruthy();
    expect(within(panel).getByRole('tab', { name: 'Apple TV+ · 2' })).toBeTruthy();
    expect(within(panel).getByRole('tab', { name: 'Netflix · 2' })).toBeTruthy();
    expect(within(panel).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Witness (2024)', 'Bluey (2018)']);
    expect(panel.textContent).toMatch(/1 already in the library/);
    const row = within(panel).getByRole('heading', { name: 'Bluey (2018)' }).closest('li')!;
    expect(await within(row).findByText('Profile: HD')).toBeTruthy();
    expect(within(row).getByText('In the library')).toBeTruthy();
    expect(within(row).getByRole('link', { name: /Bluey/ }).getAttribute('href')).toBe('/api/open/sonarr/7');
    expect(within(row).queryByRole('button')).toBeNull();
  });

  it('shows a skeleton of the page while it loads, then the page', async () => {
    renderCompletion({});
    expect(screen.getByRole('status', { name: 'Loading' })).toBeTruthy();
    expect(await screen.findByRole('region', { name: 'Followed networks' })).toBeTruthy();
    expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull();
  });

  it('shows the logo of a network through this server, and its initial without one or when it does not load', async () => {
    renderCompletion({ 'GET /api/sonder/completion': { body: overview({ networks: [network('apple-tv', 'Apple TV+', { logo: '/apple.png' }), network('netflix', 'Netflix')] }) } });
    const list = await screen.findByRole('region', { name: 'Followed networks' });
    const logos = list.querySelectorAll('img');
    expect([...logos].map((i) => i.getAttribute('src'))).toEqual(['/api/sonder/poster?path=%2Fapple.png']);
    expect(within(list).getByText('N')).toBeTruthy();
    fireEvent.error(logos[0]!);
    expect(within(list).getByText('A')).toBeTruthy();
  });

  it('points at the settings when TMDB is not connected', async () => {
    renderCompletion({ 'GET /api/sonder/completion': { body: overview({ tmdb: 'unconfigured', networks: [] }) } });
    expect(await screen.findByText('TMDB is not connected.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/reglages');
    expect(styleAttributes()).toEqual([]);
  });

  it('lets a title be checked, keeps one already in the library off, and adds only the checked one', async () => {
    const fn = renderSelection({
      'GET /api/sonder': { body: state() },
      'GET /api/sonder/options': { body: options },
      'GET /api/sonder/catalog?network=apple-tv': { body: catalog },
      'POST /api/sonder/add': { body: { added: [], skipped: [] } },
    });
    const owned = (await screen.findByText(/Already here/)).closest('li')!;
    expect(within(owned).getByRole('checkbox')).toHaveProperty('disabled', true);
    expect(within(owned).getByText('already in the library')).toBeTruthy();
    await userEvent.click(screen.getByRole('checkbox', { name: /Witness/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add selection' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add 1 title' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'POST')).toBe(true));
    const post = fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'POST')!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({
      networkId: 'apple-tv',
      movies: { rootFolder: '/data/films', items: [{ tmdbId: 10, qualityProfileId: 4 }] },
    });
  });

  it('shows the running total and the release name as text', async () => {
    renderCompletion({
      'GET /api/sonder/options': { body: options },
      'GET /api/sonder/catalog?network=apple-tv': { body: { networkId: 'apple-tv', truncated: false, movies: [], series: [] } },
      'GET /api/sonder': {
        body: state({
          totalBytes: 3 * GiB,
          estimatedTitles: 1,
          pendingTitles: 1,
          items: [
            {
              ...itemView(),
              choices: [{ id: 7, seasonNumber: null, title: '<b>Light</b>.WEB', sizeBytes: 3 * GiB, indexer: 'Idx', qualityName: 'WEBDL-1080p', seeders: 4, fullSeason: false, grabbed: false, freeleech: false, downloadCostBytes: null, ratioImpact: null }],
            },
          ],
        }),
      },
    });
    expect((await screen.findByRole('region', { name: 'Added titles and in the library' })).textContent).toMatch(/3 GB estimated for 1 title/);
    await userEvent.click(screen.getByRole('button', { name: /Releases \(1\)/ }));
    const name = screen.getByText('<b>Light</b>.WEB');
    expect(name.querySelector('b')).toBeNull();
    expect(name.closest('li')?.querySelector('b')).toBeNull();
  });

  it('shows an empty network and an error, with a retry', async () => {
    let calls = 0;
    renderSelection({
      'GET /api/sonder': { body: state() },
      'GET /api/sonder/options': { body: options },
      'GET /api/sonder/catalog?network=apple-tv': () => (++calls === 1 ? { status: 502, body: { error: { code: 'TMDB', message: 'TMDB est injoignable.' } } } : { body: { ...catalog, movies: [], series: [] } }),
    });
    expect((await screen.findByRole('alert')).textContent).toMatch(/TMDB est injoignable/);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No title on this network.')).toBeTruthy();
  });

  it('lets a title left out because the service already had it be unchecked, and removes one from the recap', async () => {
    const heldNow = { ...catalog, movies: catalog.movies.map((m) => (m.tmdbId === 10 ? { ...m, inLibrary: true } : m)) };
    let reads = 0;
    renderSelection({
      'GET /api/sonder/catalog?network=apple-tv': () => ({ body: ++reads === 1 ? catalog : heldNow }),
      'POST /api/sonder/add': { body: { added: [], skipped: [{ kind: 'movie', tmdbId: 10, title: 'Witness', reason: 'This movie is already in Radarr.' }] } },
    });
    await userEvent.click(await screen.findByRole('checkbox', { name: /Witness/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Suite/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add selection' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove Suite (2025) from selection' }));
    expect(screen.queryByRole('button', { name: /Remove Suite/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Add 1 title' }));
    await screen.findByText(/This movie is already in Radarr/);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /Witness/ })).toHaveProperty('disabled', false));
    await userEvent.click(screen.getByRole('checkbox', { name: /Witness/ }));
    expect(screen.queryByText('1 movie selected')).toBeNull();
  });

  it('keeps a title Radarr already has unchecked, and links to its page there', async () => {
    renderSelection({
      'GET /api/sonder/catalog?network=apple-tv': { body: { ...catalog, movies: [entry(10, 'Chez Radarr', 2024, true, { tracked: false, arrId: 77 })], series: [] } },
    });
    const row = (await screen.findByText(/Chez Radarr/)).closest('li')!;
    expect(within(row).getByText('already in the library')).toBeTruthy();
    expect(within(row).getByRole('checkbox')).toHaveProperty('disabled', true);
    const link = within(row).getByRole('link', { name: 'Open Chez Radarr (2024) in Radarr' });
    expect(link.getAttribute('href')).toBe('/api/open/radarr/77');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('removes a title with nothing downloaded from the list and from its service, after a confirmation', async () => {
    const gone = itemView({ id: 7, title: 'Disparu', kind: 'series', sizeBytes: 0 });
    const fn = renderCompletion({
      'GET /api/sonder': { body: state({ items: [gone] }) },
      'GET /api/sonder/options': { body: options },
      'DELETE /api/sonder/items/7': { body: { ok: true } },
    });
    const row = (await screen.findByText(/Disparu/)).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Remove…' }));
    expect(within(row).getByText(/will leave this list and Sonarr\. No file is deleted/)).toBeTruthy();
    expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'DELETE')).toBe(false);
    await userEvent.click(within(row).getByRole('button', { name: 'Remove from Sonarr' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => String(c[0]) === '/api/sonder/items/7' && (c[1] as RequestInit).method === 'DELETE')).toBe(true));
  });

  it('keeps the removal and the profile closed once something is downloaded, and says why', async () => {
    const choice = { id: 7, seasonNumber: null, title: 'Coda.WEB', sizeBytes: 3 * GiB, indexer: 'Idx', qualityName: 'WEBDL-1080p', seeders: 4, fullSeason: false, grabbed: true, freeleech: false, downloadCostBytes: null, ratioImpact: null };
    renderCompletion({
      'GET /api/sonder': { body: state({ items: [itemView({ id: 1, title: 'Launched', choices: [choice] }), itemView({ id: 2, title: 'Arrived', held: true })] }) },
      'GET /api/sonder/options': { body: options },
    });
    for (const [title, reason] of [['Launched', /Download started: remove it in Radarr/], ['Arrived', /In the library: remove it from/]] as const) {
      const row = (await screen.findByRole('heading', { name: new RegExp(title) })).closest('li')!;
      expect(within(row).getByRole('button', { name: 'Remove…' })).toHaveProperty('disabled', true);
      expect(row.textContent).toMatch(reason);
      await waitFor(() => expect(row.textContent).toMatch(/HD-1080p/));
      expect(within(row).queryByRole('combobox')).toBeNull();
    }
  });

  it('shows the quality profile of an added title and writes a new one only on Appliquer', async () => {
    const fn = renderCompletion({
      'GET /api/sonder': { body: state({ items: [itemView({ id: 9, title: 'CODA' })] }) },
      'GET /api/sonder/options': { body: options },
      'PUT /api/sonder/items/9/profile': { body: { ok: true } },
    });
    const select = await screen.findByRole('combobox', { name: 'Quality profile of CODA (2024)' });
    expect((select as HTMLSelectElement).value).toBe('4');
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    await userEvent.selectOptions(select, '5');
    expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PUT')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => String(c[0]) === '/api/sonder/items/9/profile')).toBe(true));
    const put = fn.mock.calls.find((c) => String(c[0]) === '/api/sonder/items/9/profile')!;
    expect(JSON.parse(String((put[1] as RequestInit).body))).toEqual({ qualityProfileId: 5 });
    expect(screen.getByRole('link', { name: 'Open CODA (2024) in Radarr' }).getAttribute('href')).toBe('/api/open/radarr/31');
  });

  it('counts each added title once: estimated, to estimate, without a version or already in the library', async () => {
    renderCompletion({
      'GET /api/sonder': {
        body: state({
          items: [
            itemView({ id: 1, title: 'Un', sizeBytes: 3 * GiB }),
            itemView({ id: 2, title: 'Deux', status: 'scanning', sizeBytes: 5 * GiB }),
            itemView({ id: 3, title: 'Trois', sizeBytes: 0 }),
            itemView({ id: 4, title: 'Quatre', sizeBytes: 9 * GiB, held: true }),
          ],
        }),
      },
      'GET /api/sonder/options': { body: options },
    });
    const panel = await screen.findByRole('region', { name: 'Added titles and in the library' });
    await within(panel).findByRole('heading', { name: /Un/ });
    expect(panel.textContent).toMatch(/3 GB estimated for 1 title · 1 title to estimate · 1 with no release · 1 already in the library/);
  });

  it('goes back to Completion after an add, where the estimates build up', async () => {
    renderSelection({
      'GET /api/sonder/catalog?network=apple-tv': { body: catalog },
      'POST /api/sonder/add': { body: { added: [], skipped: [] } },
    });
    await userEvent.click(await screen.findByRole('checkbox', { name: /Witness/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add selection' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add 1 title' }));
    await waitFor(() => expect(window.location.pathname).toBe('/completion'));
  });

  it('names the network and links back to Completion', async () => {
    renderSelection({ 'GET /api/sonder/catalog?network=apple-tv': { body: catalog } });
    expect(await screen.findByRole('heading', { name: 'Apple TV+', level: 1 })).toBeTruthy();
    expect(screen.getByRole('link', { name: '← Completion' }).getAttribute('href')).toBe('/completion');
  });

  it('says so when the network in the address is not followed', async () => {
    const fn = renderSelection({}, 'hbo');
    expect(await screen.findByText('This network is not followed')).toBeTruthy();
    expect(fn.mock.calls.some((c) => String(c[0]).includes('/api/sonder/catalog'))).toBe(false);
  });

  it('chooses a profile for each checked title, and a new default only for the titles checked after it', async () => {
    const fn = renderSelection({
      'GET /api/sonder': { body: state() },
      'GET /api/sonder/options': { body: options },
      'GET /api/sonder/catalog?network=apple-tv': { body: catalog },
      'POST /api/sonder/add': { body: { added: [], skipped: [] } },
    });
    await userEvent.click(await screen.findByRole('checkbox', { name: /Witness/ }));
    expect((screen.getByLabelText('Profile for Witness (2024)') as HTMLSelectElement).value).toBe('4');
    expect(screen.queryByLabelText('Profile for Suite (2025)')).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('Default profile'), '5');
    await userEvent.click(screen.getByRole('checkbox', { name: /Suite/ }));
    expect((screen.getByLabelText('Profile for Suite (2025)') as HTMLSelectElement).value).toBe('5');
    expect((screen.getByLabelText('Profile for Witness (2024)') as HTMLSelectElement).value).toBe('4');
    await userEvent.selectOptions(screen.getByLabelText('Profile for Witness (2024)'), '5');
    await userEvent.selectOptions(screen.getByLabelText('Root folder'), '/data/films-2');
    await userEvent.click(screen.getByRole('button', { name: 'Add selection' }));
    const confirm = screen.getByRole('group', { name: 'Confirm add' });
    expect(within(confirm).getByText(/Witness \(2024\)/).closest('li')!.textContent).toMatch(/Light/);
    expect(within(confirm).getByText(/Suite \(2025\)/).closest('li')!.textContent).toMatch(/Light/);
    expect(confirm.textContent).toMatch(/\/data\/films-2/);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Add 2 titles' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'POST')).toBe(true));
    const post = fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'POST')!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({
      networkId: 'apple-tv',
      movies: {
        rootFolder: '/data/films-2',
        items: [
          { tmdbId: 10, qualityProfileId: 5 },
          { tmdbId: 12, qualityProfileId: 5 },
        ],
      },
    });
  });

  it('shows the covers through the server, and sorts and filters the list by popularity, rating and decade', async () => {
    // The server sends the list sorted by title.
    const rich: SonderCatalog = {
      ...catalog,
      series: [entry(20, 'Silo', 2023), entry(21, 'Vieille série', 2011)],
      movies: [
        entry(13, 'Ancien', 2015, false, { popularity: 50, rating: 8.4, votes: 4000 }),
        entry(14, 'Sans année', null),
        entry(12, 'Suite', 2025, false, { popularity: 90, rating: 7.8, votes: 900 }),
        entry(10, 'Witness', 2024, false, { poster: '/tem_1.jpg', popularity: 10, rating: 6.1, votes: 50 }),
      ],
    };
    renderSelection({
      'GET /api/sonder/options': { body: options },
      'GET /api/sonder/catalog?network=apple-tv': { body: rich },
    });
    await screen.findByRole('checkbox', { name: /Witness/ });
    const order = () => screen.getAllByRole('checkbox').map((c) => c.closest('li')?.querySelector('label')?.textContent?.replace(/\s*\(\d{4}\)$/, '')).filter((t) => ['Witness', 'Suite', 'Ancien', 'Sans année'].includes(t ?? ''));
    expect(order()).toEqual(['Ancien', 'Sans année', 'Suite', 'Witness']);

    // One cover, asked of this server (never of TMDB), and a label that still names the title.
    const covers = [...document.querySelectorAll('img')];
    expect(covers.map((i) => i.getAttribute('src'))).toEqual(['/api/sonder/poster?path=%2Ftem_1.jpg']);
    expect(screen.getByText('7.8')).toBeTruthy();
    expect(screen.getByText('8.4')).toBeTruthy();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'popularity');
    expect(order()).toEqual(['Suite', 'Ancien', 'Witness', 'Sans année']);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'rating');
    expect(order()).toEqual(['Ancien', 'Suite', 'Witness', 'Sans année']);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'newest');
    expect(order()).toEqual(['Suite', 'Witness', 'Ancien', 'Sans année']);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'oldest');
    expect(order()).toEqual(['Ancien', 'Witness', 'Suite', 'Sans année']);

    const decades = screen.getByRole('combobox', { name: 'Release' });
    expect([...decades.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['All years', 'This year', 'Last 2 years', 'Last 5 years', '2020s', '2010s', 'No year']);
    await userEvent.selectOptions(decades, '2020');
    expect(order()).toEqual(['Witness', 'Suite']);
    await userEvent.selectOptions(decades, 'none');
    expect(order()).toEqual(['Sans année']);
    // Each kind has its own decades, and a decade chosen for Films that Séries lacks does not empty the list.
    await userEvent.click(screen.getByRole('tab', { name: /Series/ }));
    expect([...screen.getByRole('combobox', { name: 'Release' }).querySelectorAll('option')].map((o) => o.textContent)).toEqual(['All years', 'This year', 'Last 2 years', 'Last 5 years', '2020s', '2010s']);
    expect(screen.getByRole('checkbox', { name: /Silo/ })).toBeTruthy();
  });

  it('filters by recent release, rating and popularity, and resets when nothing is left', async () => {
    const year = new Date().getFullYear();
    const movies = [
      entry(1, 'Neuf', year, false, { rating: 8.2, votes: 10, popularity: 60 }),
      entry(2, 'Hier', year - 1, false, { rating: 6.4, votes: 10, popularity: 8 }),
      entry(3, 'Vieux', year - 20, false, { rating: 9, votes: 10, popularity: 30 }),
      entry(4, 'Muet', year, false, { rating: 9.9, votes: 0, popularity: 1 }),
    ];
    renderSelection({ 'GET /api/sonder/catalog?network=apple-tv': { body: { ...catalog, movies, series: [] } } });
    await screen.findByRole('checkbox', { name: /Neuf/ });
    const shown = () => movies.map((m) => m.title).filter((t) => screen.queryByRole('checkbox', { name: new RegExp(t) }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Release' }), 'last:1');
    expect(shown()).toEqual(['Neuf', 'Muet']);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Release' }), 'last:2');
    expect(shown()).toEqual(['Neuf', 'Hier', 'Muet']);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Release' }), 'all');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'TMDB rating' }), '7');
    expect(shown()).toEqual(['Neuf', 'Vieux']);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Popularity' }), '50');
    expect(shown()).toEqual(['Neuf']);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Release' }), '2000');
    expect(shown()).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(shown()).toEqual(['Neuf', 'Hier', 'Vieux', 'Muet']);
  });

  it('keeps the selection across Films and Séries and filters by search', async () => {
    renderSelection({ 'GET /api/sonder/catalog?network=apple-tv': { body: catalog } });
    await userEvent.click(await screen.findByRole('checkbox', { name: /Witness/ }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Rechercher' }), 'sui');
    expect(screen.queryByRole('checkbox', { name: /Witness/ })).toBeNull();
    expect(screen.getByRole('checkbox', { name: /Suite/ })).toBeTruthy();
    await userEvent.clear(screen.getByRole('searchbox', { name: 'Rechercher' }));
    await userEvent.click(screen.getByRole('tab', { name: /Series/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Silo/ }));
    expect(screen.getByText('1 movie and 1 series selected')).toBeTruthy();
  });

  it('sends the tags chosen for the series, and none for the films', async () => {
    const fn = renderSelection({
      'GET /api/sonder/catalog?network=apple-tv': { body: catalog },
      'POST /api/sonder/add': { body: { added: [], skipped: [] } },
    });
    await userEvent.click(await screen.findByRole('tab', { name: /Series/ }));
    const tags = screen.getByRole('group', { name: 'Tags for Sonarr' });
    await userEvent.click(within(tags).getByRole('checkbox', { name: 'anime' }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Silo/ }));
    await userEvent.click(screen.getByRole('tab', { name: /Movies/ }));
    expect(screen.queryByRole('group', { name: 'Tags for Radarr' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Add selection' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add 1 title' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'POST')).toBe(true));
    const post = fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'POST')!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({
      networkId: 'apple-tv',
      series: { rootFolder: '/data/series', tags: [3], items: [{ tmdbId: 20, qualityProfileId: 2 }] },
    });
  });

  it('stays on the page when a title was left out, names it with the reason, and keeps it checked', async () => {
    renderSelection({
      'GET /api/sonder/catalog?network=apple-tv': { body: catalog },
      'POST /api/sonder/add': {
        body: {
          added: [{ kind: 'movie', tmdbId: 10, title: 'Witness' }],
          skipped: [{ kind: 'movie', tmdbId: 12, title: 'Suite', reason: 'This movie is already in Radarr.' }],
        },
      },
    });
    await userEvent.click(await screen.findByRole('checkbox', { name: /Witness/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Suite/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add selection' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add 2 titles' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/1 title added/);
    expect(alert.textContent).toMatch(/Suite/);
    expect(alert.textContent).toMatch(/already in Radarr/);
    expect(window.location.pathname).toBe('/completion/selection');
    expect(screen.getByRole('link', { name: 'View estimates' }).getAttribute('href')).toBe('/completion');
    expect((screen.getByRole('checkbox', { name: /Suite/ }) as HTMLInputElement).getAttribute('aria-checked')).toBe('true');
    expect((screen.getByRole('checkbox', { name: /Witness/ }) as HTMLInputElement).getAttribute('aria-checked')).toBe('false');
  });

  it('asks TMDB again from the refresh button, and shows what it brings back', async () => {
    let fresh = false;
    const fn = renderSelection({
      'GET /api/sonder/catalog?network=apple-tv': { body: { ...catalog, movies: [entry(10, 'Witness', 2024)] } },
      'GET /api/sonder/catalog?network=apple-tv&fresh=1': () => {
        fresh = true;
        return { body: { ...catalog, movies: [entry(10, 'Witness', 2024, false, { poster: '/tem.jpg', rating: 7.1, votes: 10 }), entry(15, 'Nouveau', 2025)] } };
      },
    });
    await screen.findByRole('checkbox', { name: /Witness/ });
    expect(screen.queryByRole('checkbox', { name: /Nouveau/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Refresh catalog' }));
    expect(await screen.findByRole('checkbox', { name: /Nouveau/ })).toBeTruthy();
    expect(fresh).toBe(true);
    expect(fn.mock.calls.filter((c) => String(c[0]).includes('fresh=1'))).toHaveLength(1);
  });

  it('shows the cover and the rating on an estimate card, and searches again a title that found nothing', async () => {
    const fn = renderCompletion({
      'GET /api/sonder': {
        body: state({
          estimatedTitles: 1,
          items: [itemView({ id: 4, kind: 'series', title: 'Silo', year: 2023, sizeBytes: 0, poster: '/silo.jpg', rating: 8.1, votes: 500, popularity: 120.4 })],
        }),
      },
      'POST /api/sonder/items/4/retry': { body: { ok: true } },
    });
    const card = (await screen.findByRole('heading', { name: /Silo \(2023\)/, level: 3 })).closest('li')!;
    expect(card.querySelector('img')?.getAttribute('src')).toBe('/api/sonder/poster?path=%2Fsilo.jpg');
    expect(within(card).getByText('8.1')).toBeTruthy();
    expect(within(card).getByText('No release found')).toBeTruthy();
    await userEvent.click(within(card).getByRole('button', { name: 'Search again' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => String(c[0]) === '/api/sonder/items/4/retry')).toBe(true));
  });

  it('says what a release does to the ratio, when the tracker and its ratio are known, or that it costs nothing', async () => {
    renderCompletion({
      'GET /api/sonder': {
        body: state({
          estimatedTitles: 1,
          items: [
            itemView({
              choices: [
                { id: 7, seasonNumber: null, title: 'Priv.WEB', sizeBytes: 10 * GiB, indexer: 'Private', qualityName: 'WEBDL-1080p', seeders: 4, fullSeason: false, grabbed: false, freeleech: false, downloadCostBytes: 10 * GiB, ratioImpact: { before: 2, after: 1.82, minRatio: 1, level: 'comfortable', stale: false } },
                { id: 8, seasonNumber: null, title: 'Free.WEB', sizeBytes: 3 * GiB, indexer: 'Libre', qualityName: 'WEBDL-1080p', seeders: 4, fullSeason: false, grabbed: false, freeleech: true, downloadCostBytes: 0, ratioImpact: null },
                { id: 9, seasonNumber: null, title: 'Cost.WEB', sizeBytes: 4 * GiB, indexer: 'Sans ratio', qualityName: 'WEBDL-1080p', seeders: 4, fullSeason: false, grabbed: false, freeleech: false, downloadCostBytes: 4 * GiB, ratioImpact: null },
              ],
            }),
          ],
        }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /Releases \(3\)/ }));
    const priv = (await screen.findByText('Priv.WEB')).closest('li')!;
    expect(priv.textContent).toMatch(/ratio 2.00 → 1.82/);
    expect(priv.textContent).toMatch(/comfortable margin/);
    expect((await screen.findByText('Free.WEB')).closest('li')!.textContent).toMatch(/Freeleech/);
    expect(screen.getByText('Cost.WEB').closest('li')!.textContent).toMatch(/4 GB on your ratio/);
    await userEvent.click(within(priv).getByRole('button', { name: 'Download…' }));
    expect(within(priv).getByRole('group', { name: 'Confirm download' }).textContent).toMatch(/would go from 2.00 to 1.82/);
  });

  it('sums up the followed networks and says how much room would be left once everything is downloaded', async () => {
    renderCompletion({
      'GET /api/disk': { body: { status: 'ok', freeBytes: 500 * GiB, error: null } },
      'GET /api/sonder/completion': {
        body: overview({
          networks: [
            network('apple-tv', 'Apple TV+', { movies: figures(40, 10, 0, 100 * GiB), series: figures(10, 5, 0, 20 * GiB), estimatedBytes: 85 * GiB, estimatedTitles: 6 }),
            network('netflix', 'Netflix', { movies: figures(50, 20, 0, 200 * GiB), series: figures(0, 0), estimatedBytes: 15 * GiB, estimatedTitles: 2 }),
          ],
        }),
      },
    });
    const strip = await screen.findByRole('region', { name: 'Completion summary' });
    // 35 of 100 titles held.
    expect(strip.textContent).toMatch(/35%/);
    expect(strip.textContent).toMatch(/320 GB/);
    expect(strip.textContent).toMatch(/100 GB estimated/);
    expect(strip.textContent).toMatch(/500 GB/);
    expect(strip.textContent).toMatch(/400 GB left once everything is downloaded/);
  });

  it('says how much room would be missing when the downloads would not fit', async () => {
    renderCompletion({
      'GET /api/disk': { body: { status: 'ok', freeBytes: 50 * GiB, error: null } },
      'GET /api/sonder/completion': { body: overview({ networks: [network('apple-tv', 'Apple TV+', { estimatedBytes: 85 * GiB, estimatedTitles: 6 })] }) },
    });
    const strip = await screen.findByRole('region', { name: 'Completion summary' });
    expect(strip.textContent).toMatch(/You would be short 35 GB/);
  });

  it('shows no free space cell when qBittorrent is not connected', async () => {
    renderCompletion({ 'GET /api/disk': { body: { status: 'unconfigured', freeBytes: null, error: null } } });
    const strip = await screen.findByRole('region', { name: 'Completion summary' });
    expect(strip.textContent).not.toMatch(/Free space/);
  });

  it('keeps the added titles in compact rows, filtered by network, with the releases folded away', async () => {
    renderCompletion({
      'GET /api/sonder': {
        body: state({
          estimatedTitles: 3,
          totalBytes: 9 * GiB,
          items: [
            itemView({ id: 1, networkId: 'apple-tv', title: 'CODA', sizeBytes: 3 * GiB, choices: [{ id: 7, seasonNumber: null, title: 'Coda.WEB', sizeBytes: 3 * GiB, indexer: 'Idx', qualityName: 'WEBDL-1080p', seeders: 4, fullSeason: false, grabbed: false, freeleech: false, downloadCostBytes: null, ratioImpact: null }] }),
            itemView({ id: 2, networkId: 'apple-tv', title: 'Tetris', sizeBytes: 2 * GiB }),
            itemView({ id: 3, networkId: 'netflix', title: 'Roma', sizeBytes: 4 * GiB }),
          ],
        }),
      },
    });
    const region = await screen.findByRole('region', { name: 'Added titles and in the library' });
    expect(region.textContent).toMatch(/9 GB estimated for 3 titles/);
    // Folded: no release name until the button is used.
    expect(within(region).queryByText('Coda.WEB')).toBeNull();
    expect(within(region).getByRole('tab', { name: /Apple TV\+ · 2/ })).toBeTruthy();
    await userEvent.click(within(region).getByRole('tab', { name: /Netflix · 1/ }));
    expect(within(region).queryByText('CODA (2024)')).toBeNull();
    expect(within(region).getByText('Roma (2024)')).toBeTruthy();
    expect(region.textContent).toMatch(/4 GB estimated for 1 title/);
  });

  it('edits the tags of an added title from its row, and saves them for that title only', async () => {
    const fn = renderCompletion({
      'GET /api/sonder': { body: state({ estimatedTitles: 1, items: [itemView({ id: 4, kind: 'series', title: 'Silo', year: 2023 })] }) },
      'GET /api/sonder/items/4/tags': { body: { available: [{ id: 3, label: 'anime' }, { id: 7, label: 'fr' }], current: [3] } },
      'PUT /api/sonder/items/4/tags': { body: { available: [{ id: 3, label: 'anime' }, { id: 7, label: 'fr' }], current: [3, 7] } },
    });
    const row = (await screen.findByRole('heading', { name: /Silo \(2023\)/, level: 3 })).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Tags' }));
    const anime = await within(row).findByRole('checkbox', { name: 'anime' });
    expect(isChecked(anime)).toBe(true);
    expect(isChecked(within(row).getByRole('checkbox', { name: 'fr' }))).toBe(false);
    const save = within(row).getByRole('button', { name: 'Save tags' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await userEvent.click(within(row).getByRole('checkbox', { name: 'fr' }));
    await userEvent.click(save);
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PUT')).toBe(true));
    const put = fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PUT')!;
    expect(String(put[0])).toBe('/api/sonder/items/4/tags');
    expect(JSON.parse(String((put[1] as RequestInit).body))).toEqual({ tags: [3, 7] });
    expect(await within(row).findByText('Tags saved.')).toBeTruthy();
  });

  it('says what to download, and what stays free while the copy seeds and after', async () => {
    renderCompletion({
      'GET /api/disk': { body: { status: 'ok', freeBytes: 100 * GiB, error: null } },
      'GET /api/sonder/completion': { body: overview({ networks: [network('apple-tv', 'Apple TV+', { estimatedBytes: 30 * GiB, estimatedTitles: 4, unpricedTitles: 2, seedBytes: 30 * GiB, seedDays: 30 })] }) },
    });
    const apple = (await screen.findByRole('link', { name: /Apple TV\+/ })).closest('li')!;
    expect(apple.textContent).toMatch(/You would need\s*30 GB/);
    expect(apple.textContent).toMatch(/for 4 estimated titles/);
    expect(apple.textContent).toMatch(/\+ 30 GB of copy seeding for 30 days/);
    expect(apple.textContent).toMatch(/2 titles with no release/);
    expect(apple.textContent).toMatch(/While seeding\s*40 GB/);
    expect(apple.textContent).toMatch(/After seeding\s*70 GB/);
    const summary = screen.getByRole('region', { name: 'Completion summary' });
    await waitFor(() => expect(summary.textContent).toMatch(/While seeding: 40 GB free/));
    expect(summary.textContent).toMatch(/After seeding: 70 GB free/);
  });

  it('says how much room is needed and left for each network, not for all of them together', async () => {
    renderCompletion({
      'GET /api/disk': { body: { status: 'ok', freeBytes: 100 * GiB, error: null } },
      'GET /api/sonder/completion': {
        body: overview({
          networks: [
            network('apple-tv', 'Apple TV+', { estimatedBytes: 30 * GiB, estimatedTitles: 4 }),
            network('netflix', 'Netflix', { estimatedBytes: 140 * GiB, estimatedTitles: 9 }),
            network('disney-plus', 'Disney+'),
          ],
        }),
      },
    });
    const apple = (await screen.findByRole('link', { name: /Apple TV\+/ })).closest('li')!;
    expect(apple.textContent).toMatch(/You would need\s*30 GB/);
    expect(apple.textContent).toMatch(/You would have left\s*70 GB/);
    const netflix = screen.getByRole('link', { name: /Netflix/ }).closest('li')!;
    expect(netflix.textContent).toMatch(/You would need\s*140 GB/);
    expect(netflix.textContent).toMatch(/You would be short\s*40 GB/);
    const disney = screen.getByRole('link', { name: /Disney\+/ }).closest('li')!;
    expect(disney.textContent).toMatch(/Nothing estimated/);
    expect(disney.textContent).not.toMatch(/resterait/);
  });

  it('says how much a network needs even when the free space is not known', async () => {
    renderCompletion({
      'GET /api/disk': { body: { status: 'unconfigured', freeBytes: null, error: null } },
      'GET /api/sonder/completion': { body: overview({ networks: [network('apple-tv', 'Apple TV+', { estimatedBytes: 30 * GiB, estimatedTitles: 4 })] }) },
    });
    const apple = (await screen.findByRole('link', { name: /Apple TV\+/ })).closest('li')!;
    expect(apple.textContent).toMatch(/You would need\s*30 GB/);
    expect(apple.textContent).not.toMatch(/would have left|would be short/);
  });

  it('retries a title whose estimate failed, one title per click', async () => {
    const fn = renderCompletion({
      'GET /api/sonder': {
        body: state({
          estimatedTitles: 0,
          pendingTitles: 0,
          items: [itemView({ id: 3, kind: 'series', title: 'Silo', year: 2023, status: 'error', sizeBytes: null, error: 'Request timed out' })],
        }),
      },
      'GET /api/sonder/options': { body: options },
      'GET /api/sonder/catalog?network=apple-tv': { body: catalog },
      'POST /api/sonder/items/3/retry': { body: { ok: true } },
    });
    const card = (await screen.findByRole('heading', { name: /Silo \(2023\)/, level: 3 })).closest('li')!;
    expect(within(card).getByText('Request timed out')).toBeTruthy();
    await userEvent.click(within(card).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => String(c[0]) === '/api/sonder/items/3/retry')).toBe(true));
  });

  it('says how much of the network the library already holds, and can show only what is missing', async () => {
    renderSelection({
      'GET /api/sonder': { body: state() },
      'GET /api/sonder/options': { body: options },
      'GET /api/sonder/catalog?network=apple-tv': { body: catalog },
    });
    expect(await screen.findByText('1 of 3 movies already in the library')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Movies already in the library' })).toBeTruthy();
    expect(screen.getByText(/Already here/)).toBeTruthy();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Only missing ones' }));
    expect(screen.queryByText(/Already here/)).toBeNull();
    expect(screen.getByRole('checkbox', { name: /Witness/ })).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: /Series/ }));
    expect(screen.getByText('0 of 1 series already in the library')).toBeTruthy();
  });

  it('shows, for each followed network, its completion, what the library holds and what finishing it would weigh', async () => {
    renderCompletion({
      'GET /api/sonder/completion': {
        body: overview({
          networks: [
            network('apple-tv', 'Apple TV+', { movies: figures(40, 12, 2, 90 * GiB), series: figures(10, 3, 0, 30 * GiB), estimatedBytes: 85 * GiB, estimatedTitles: 6, pendingTitles: 1 }),
            network('netflix', 'Netflix', { error: 'TMDB did not respond.' }),
          ],
        }),
      },
      'GET /api/sonder/options': { body: options },
      'GET /api/sonder/catalog?network=apple-tv': { body: catalog },
    });
    const card = (await screen.findByRole('link', { name: /Apple TV\+/ })).closest('li')!;
    expect(card.textContent).toMatch(/30%/);
    expect(card.textContent).toMatch(/Movies\s*12\/40/);
    expect(card.textContent).toMatch(/Series\s*3\/10/);
    expect(card.textContent).toMatch(/120 GB in your library/);
    expect(card.textContent).toMatch(/You would need\s*85 GB/);
    expect(card.textContent).toMatch(/6 estimated titles/);
    expect(card.textContent).toMatch(/1 title to estimate/);
    expect(within(card).getByRole('link').getAttribute('href')).toBe('/completion/selection?reseau=apple-tv');
    // The overview holds the networks and the estimates; the titles to check are on the network's own page.
    expect(screen.queryByRole('searchbox', { name: 'Rechercher' })).toBeNull();
    expect(within(card).getByRole('meter', { name: 'Completion of Apple TV+' })).toBeTruthy();
    const broken = screen.getByRole('link', { name: /Netflix/ }).closest('li')!;
    expect(broken.textContent).toMatch(/TMDB did not respond/);
    expect(styleAttributes()).toEqual([]);
  });

  it('points at the settings when no network is followed', async () => {
    renderCompletion({ 'GET /api/sonder/completion': { body: overview({ networks: [] }) } });
    expect(await screen.findByText('No followed network')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/reglages');
  });

  it('says that no title has been added yet', async () => {
    renderCompletion({});
    const panel = await screen.findByRole('region', { name: 'Added titles and in the library' });
    expect(await within(panel).findByText('No title added')).toBeTruthy();
  });

  it('says why the added titles cannot be read, and reads them again on demand', async () => {
    let broken = true;
    renderCompletion({ 'GET /api/sonder': () => (broken ? { status: 502, body: { error: { code: 'DOWN', message: 'Lecture impossible.' } } } : { body: state({ items: [itemView()] }) }) });
    const panel = await screen.findByRole('region', { name: 'Added titles and in the library' });
    expect((await within(panel).findByRole('alert')).textContent).toBe('Lecture impossible.');
    broken = false;
    await userEvent.click(within(panel).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Witness/)).toBeTruthy();
  });

  it('keeps the send settings behind a button that says the current profile and folder', async () => {
    renderSelection({ 'GET /api/sonder/catalog?network=apple-tv': { body: catalog } });
    const toggle = await screen.findByRole('button', { name: /Send to Radarr/ });
    expect(toggle.textContent).toMatch(/HD-1080p · \/data\/films/);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });
});
