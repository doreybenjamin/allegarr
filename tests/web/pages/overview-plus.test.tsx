import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ServiceList } from '../../../src/web/components/overview/Connections.js';
import { Overview } from '../../../src/web/pages/Overview.js';
import { mockFetch, type Handler } from '../helpers.js';
import { renderLive } from '../live.js';
import { batch, BATCHES, batches, candidates, candidateTitle, choice, entry, overview, progress, replacement, settings } from './fixtures.js';

const FILMS = 'GET /api/candidates?limit=3&service=radarr';
const SERIES = 'GET /api/candidates?limit=3&service=sonarr';
const REPLACEMENTS = 'GET /api/replacements?limit=200';
const routes = (over: Record<string, Handler> = {}) => ({
  'GET /api/overview': { body: overview },
  [FILMS]: { body: candidates(candidateTitle()) },
  [SERIES]: { body: candidates() },
  [REPLACEMENTS]: { body: [] },
  [BATCHES]: { body: batches() },
  'GET /api/progress': { body: progress },
  'GET /api/settings': { body: settings },
  ...over,
});

describe('Overview, connections', () => {
  it('raises a service that does not answer above the figures, with a link to the settings, and says nothing loud about one that works', async () => {
    mockFetch(routes());
    renderLive(<Overview />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Sonarr:\s*unreachable/i);
    expect(within(alert).getByRole('link', { name: /Open Sonarr settings/ }).getAttribute('href')).toBe('/reglages');
    // Radarr answers: no alert for it.
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('lists each service in the rail with its state and its last contact, not its version', () => {
    render(<ServiceList services={overview.services} />);
    const section = screen.getByRole('heading', { name: 'Connections' }).closest('section')!;
    const [radarr, sonarr] = within(section).getAllByRole('listitem');
    expect(radarr!.textContent).toMatch(/Radarr.*Reachable.*Last contact/);
    expect(sonarr!.textContent).toMatch(/Sonarr.*Unreachable/);
    expect(section.textContent).not.toMatch(/Version|Échange/);
    // A service that answers needs no word beside its green dot: the word stays for the screen reader and on hover.
    expect(radarr!.querySelector('[data-slot=service-state]')?.classList.contains('sr-only')).toBe(true);
    expect(radarr!.getAttribute('title')).toBe('Reachable');
    // Anything to report keeps its word in sight.
    expect(sonarr!.querySelector('[data-slot=service-state]')?.classList.contains('sr-only')).toBe(false);
    expect(sonarr!.getAttribute('title')).toBeNull();
    // The tone sits on the row, as it does on the scan chip, so the dot takes the state colour.
    expect(radarr!.getAttribute('data-tone')).toBe('ok');
    expect(sonarr!.getAttribute('data-tone')).toBe('bad');
    expect(radarr!.querySelector(':scope > [data-slot=status-dot]')).toBeTruthy();
    expect(sonarr!.querySelector(':scope > [data-slot=status-dot]')).toBeTruthy();
  });

  it('keeps a switched-off service grey: off is a choice, not a failure', () => {
    render(<ServiceList services={[{ ...overview.services[0]!, status: 'disabled' }]} />);
    expect(screen.getByRole('listitem').getAttribute('data-tone')).toBe('idle');
  });
});

describe('Overview, best replacements', () => {
  it('shows the first choice of the selection, even when another one gains more, and starts nothing', async () => {
    const first = choice({ id: 21, releaseTitle: 'Premier.Choix', gainBytes: 10 * 1024 ** 3 });
    const larger = choice({ id: 22, releaseTitle: 'Plus.Gros.Gain', gainBytes: 40 * 1024 ** 3, lowerScore: true, score: 100 });
    const fn = mockFetch(routes({ [FILMS]: { body: candidates(candidateTitle({ choices: [first, larger] })) } }));
    renderLive(<Overview />);
    // The release name stays on Remplacements; the gain shown is the first choice's.
    expect(await screen.findByText(/^10(\sGB)?$/)).toBeTruthy();
    expect(screen.queryByText(/^40(\sGB)?$/)).toBeNull();
    expect(screen.queryByText('Premier.Choix')).toBeNull();
    expect(screen.getByRole('link', { name: /View 2 choices for Les Marées de fer/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /remplacer/i })).toBeNull();
    expect(fn.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  });

  it('flags a lower score in words, and tells the choices are on the Remplacements page when there are more titles', async () => {
    mockFetch(routes({ [FILMS]: { body: { titles: [candidateTitle({ choices: [choice({ lowerScore: true, score: 100 })] })], total: 52 } } }));
    renderLive(<Overview />);
    expect(await screen.findByText('Lower score')).toBeTruthy();
    expect(screen.getByText(/1 of 52 movies with a replacement/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View all' }).getAttribute('href')).toBe('/remplacements');
  });

  it('shows the best films and the best series, so one category cannot fill the list', async () => {
    mockFetch(
      routes({
        [FILMS]: { body: candidates(candidateTitle({ key: 'radarr:9', title: 'Un film' })) },
        [SERIES]: { body: { titles: [candidateTitle({ service: 'sonarr', key: 'sonarr:1', title: 'Une series' })], total: 4, indexers: [] } },
      }),
    );
    renderLive(<Overview />);
    const films = (await screen.findByRole('heading', { name: 'Movies' })).closest('[data-slot=best-group]')!;
    const series = screen.getByRole('heading', { name: 'Series' }).closest('[data-slot=best-group]')!;
    expect(films.textContent).toContain('Un film');
    expect(films.textContent).not.toContain('Une series');
    expect(series.textContent).toContain('Une series');
    // The group heading says Series: no badge repeats it on each row.
    expect(series.querySelector('[data-slot=kind]')).toBeNull();
    expect(within(films as HTMLElement).getByRole('table', { name: 'Best movies, sorted by savings' })).toBeTruthy();
    expect(within(series as HTMLElement).getByRole('table', { name: 'Best series, sorted by savings' })).toBeTruthy();
  });

  it('leaves a heavier release out of the biggest gains', async () => {
    const heavier = candidateTitle({ title: 'Plus lourd', choices: [choice({ id: 31, releaseTitle: 'Plus.Lourd', gainBytes: -2 * 1024 ** 3 })] });
    const lighter = candidateTitle({ key: 'radarr:2', title: 'Plus léger', choices: [choice({ id: 32, releaseTitle: 'Plus.Leger', gainBytes: 4 * 1024 ** 3 })] });
    mockFetch(routes({ [FILMS]: { body: candidates(heavier, lighter) } }));
    renderLive(<Overview />);
    expect(await screen.findByText('Plus léger')).toBeTruthy();
    expect(screen.queryByText('Plus lourd')).toBeNull();
    expect(screen.queryByText('Plus.Lourd')).toBeNull();
    const row = screen.getByRole('row', { name: /Plus léger/ });
    expect(within(row).getByRole('cell', { name: /4\s*GB/ }).getAttribute('data-tone')).toBe('gain');
  });

  it('shows the way to the replacements in the summary, with the count', async () => {
    mockFetch(routes());
    renderLive(<Overview />);
    const link = await screen.findByRole('link', { name: /^View 41 replacements$/ });
    expect(link.getAttribute('href')).toBe('/remplacements');
  });
});

describe('Overview, replacements read', () => {
  it('shows a loading state, then an error with a retry, for the running and the last replacements', async () => {
    mockFetch(routes({ [REPLACEMENTS]: { status: 500, body: { error: { code: 'INTERNAL', message: 'An internal error occurred.' } } } }));
    renderLive(<Overview />);
    const last = screen.getByRole('heading', { name: 'Recent replacements' }).closest('section')!;
    expect(within(last).getByRole('status').textContent).toMatch(/loading/i);
    expect(screen.queryByRole('heading', { name: 'Replacements in progress' })).toBeNull();
    expect((await within(last).findByRole('alert')).textContent).toMatch(/internal error/i);
    expect(within(last).getByRole('button', { name: /try again/i })).toBeTruthy();
    const running = screen.getByRole('heading', { name: 'Replacements in progress' }).closest('section')!;
    expect(within(running).getByRole('alert')).toBeTruthy();
    expect(within(running).getByRole('button', { name: /try again/i })).toBeTruthy();
  });
});

describe('Overview, scan activity', () => {
  it('lists the last batches with their figures and folds each out to what the scan did with every title', async () => {
    const fn = mockFetch(
      routes({
        [BATCHES]: { body: batches(batch({ id: 3, errors: 2 }), batch({ id: 2, kind: 'manual', service: 'sonarr', processed: 12, found: 0 })) },
        'GET /api/activity/batches/3': {
          body: {
            batch: batch({ id: 3 }),
            entries: [
              entry({ id: 1, title: 'Ombres sur Lisbonne', result: 'found', candidates: 2 }),
              entry({ id: 2, title: 'Le Dernier Phare', result: 'none', candidates: 0 }),
              entry({ id: 3, title: 'La Route des sables', result: 'error', message: '<b>Request timed out</b>' }),
              entry({ id: 4, title: 'Cendres d’Alméria', result: 'gone' }),
              entry({ id: 5, title: 'Le Long Hiver', result: 'found', candidates: 1 }),
            ],
          },
        },
      }),
    );
    renderLive(<Overview />);
    const section = (await screen.findByRole('heading', { name: 'Scan activity' })).closest('section')!;
    const items = await within(section).findAllByRole('listitem');
    expect(items[0]!.textContent).toMatch(/Night scan.*50 titles scanned.*6 titles with suggestions.*2 errors/);
    expect(items[1]!.textContent).toMatch(/Manual series scan.*12 titles scanned.*0 titles with suggestions.*no errors/);
    expect(within(section).getByRole('link', { name: 'All batches' }).getAttribute('href')).toBe('/activite');

    const toggle = within(items[0]!).getByRole('button', { expanded: false });
    toggle.focus();
    await userEvent.keyboard('{Enter}');
    const detail = await within(section).findByRole('region', { name: /Details: Night scan/ });
    await within(detail).findByText('2 suggestions');
    expect(detail.textContent).toContain('1 suggestion');
    expect(detail.textContent).toContain('no lighter release');
    expect(detail.textContent).toContain('error: <b>Request timed out</b>');
    expect(detail.textContent).toContain('Removed from the library');
    expect(detail.querySelector('b')).toBeNull();
    expect(fn).toHaveBeenCalledWith('/api/activity/batches/3', expect.anything());

    await userEvent.keyboard('{Enter}');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('has an empty state', async () => {
    mockFetch(routes());
    renderLive(<Overview />);
    expect(await screen.findByText('No scan batches')).toBeTruthy();
  });
});

describe('Overview, last replacements', () => {
  it('shows the last five that ended, newest first, with the gain, the reason of a failure or the abandon', async () => {
    const mk = (id: number, over = {}) => replacement({ id, title: `Titre ${id}`, state: 'replaced', updatedAt: `2026-11-0${id}T10:00:00.000Z`, ...over });
    mockFetch(
      routes({
        [REPLACEMENTS]: {
          body: [
          mk(6, { state: 'failed', reason: 'The download disappeared.', gainBytes: null, serviceMessage: 'Not an upgrade for existing episode file(s)' }),
          mk(5, { state: 'abandoned' }),
          mk(4),
          mk(3),
          mk(2),
          mk(1),
          mk(7, { state: 'downloading' }),
        ],
        },
      }),
    );
    renderLive(<Overview />);
    const section = (await screen.findByRole('heading', { name: 'Recent replacements' })).closest('section')!;
    const items = within(section).getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(items.map((i) => i.querySelector('[data-slot=title-name]')!.textContent)).toEqual(['Titre 6', 'Titre 5', 'Titre 4', 'Titre 3', 'Titre 2']);
    expect(items[0]!.textContent).toContain('Error: The download disappeared.');
    expect(items[1]!.textContent).toContain('Abandoned');
    expect(items[2]!.textContent).toMatch(/Replaced, 20 GB saved/);
    expect(section.textContent).not.toContain('Not an upgrade');
    expect(within(section).getByRole('link', { name: 'View history' }).getAttribute('href')).toBe('/activite');
  });

  it('has an empty state', async () => {
    mockFetch(routes());
    renderLive(<Overview />);
    expect(await screen.findByText('No finished replacements')).toBeTruthy();
  });
});

// Keep the shared render helper in use for a plain render too.
void render;
