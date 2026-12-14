import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { LibraryCleanupResponse } from '../../../src/shared/types.js';
import { Library } from '../../../src/web/pages/Library.js';
import { apiError, mockFetch, styleAttributes, type Handler, isChecked } from '../helpers.js';

const ok = (over: Partial<LibraryCleanupResponse> = {}): LibraryCleanupResponse => ({
  tab: 'watched',
  watchPercent: 85,
  ratingMax: 4,
  users: [
    { id: 1, name: 'Ada' },
    { id: 2, name: 'Bob' },
  ],
  selectedUserIds: [],
  neededWatchers: 1,
  unmatched: 0,
  tautulli: { status: 'ok', error: null },
  plex: { status: 'unconfigured', error: null },
  trakt: { status: 'unconfigured', error: null },
  titles: [
    {
      id: 'radarr:movie:1',
      service: 'radarr',
      kind: 'movie',
      title: '<b>Colony</b> (2026)',
      sizeBytes: 10 * 1024 ** 3,
      watchers: ['Ada', 'Bob'],
      plexRating: null,
      traktRating: null,
    },
  ],
  ...over,
});

const bodyOfInit = (init: RequestInit | undefined) => JSON.parse(init!.body as string);
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

function renderLibrary(routes: Record<string, Handler>) {
  const fn = mockFetch({ 'GET /api/library-cleanup?tab=watched': { body: ok() }, 'GET /api/library-cleanup?tab=rated': { body: ok({ tab: 'rated', titles: [] }) }, ...routes });
  render(<Library />);
  return fn;
}

describe('Library', () => {
  it('lists titles as text, never HTML', async () => {
    renderLibrary({});
    const row = (await screen.findByText('<b>Colony</b> (2026)')).closest('li')!;
    expect(row.querySelector('b')).toBeNull();
    expect(row.textContent).toMatch(/watched by Ada, Bob/);
    expect(screen.getByRole('heading', { name: /1 suggested title/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Remove…/ }).getAttribute('data-size')).toBe('default');
    expect(styleAttributes()).toEqual([]);
  });

  it('removes one title after a confirmation, files and exclusion off', async () => {
    const fn = renderLibrary({ 'POST /api/library-cleanup/radarr:movie:1/remove': { body: { ok: true } } });
    await userEvent.click(await screen.findByRole('button', { name: /Remove… <b>Colony<\/b>/ }));
    const confirm = screen.getByRole('group', { name: /Confirm removal/ });
    expect(isChecked(within(confirm).getByRole('checkbox', { name: /Also delete the files/ }))).toBe(false);
    expect(isChecked(within(confirm).getByRole('checkbox', { name: /Block re-import/ }))).toBe(false);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove from Radarr' }));
    expect(await screen.findByText('Removed from the library: <b>Colony</b> (2026)')).toBeTruthy();
    expect(bodyOf(fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'POST')!)).toEqual({ title: '<b>Colony</b> (2026)', deleteFiles: false, addImportExclusion: false });
    expect(screen.queryByRole('button', { name: /Remove…/ })).toBeNull();
  });

  it('warns before deleting the files, and sends both choices', async () => {
    const fn = renderLibrary({ 'POST /api/library-cleanup/radarr:movie:1/remove': { body: { ok: true } } });
    await userEvent.click(await screen.findByRole('button', { name: /Remove…/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Also delete the files/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Block re-import/ }));
    expect(screen.getByText(/cannot be undone/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Remove from Radarr' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'POST')).toBe(true));
    expect(bodyOf(fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'POST')!)).toEqual({ title: '<b>Colony</b> (2026)', deleteFiles: true, addImportExclusion: true });
  });

  it('keeps the row and says why when the removal is refused', async () => {
    renderLibrary({
      'POST /api/library-cleanup/radarr:movie:1/remove': { status: 409, body: apiError('NOT_READY', 'This title is no longer in the library: the list was refreshed.') },
    });
    await userEvent.click(await screen.findByRole('button', { name: /Remove…/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove from Radarr' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/no longer in the library/);
    expect(screen.getByRole('button', { name: /Remove…/ })).toBeTruthy();
  });

  it('keeps the rules behind a button that says the current threshold', async () => {
    renderLibrary({});
    const toggle = await screen.findByRole('button', { name: /List rules/ });
    expect(toggle.textContent).toMatch(/watched at 85%/);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  it('saves the watch percent', async () => {
    const fn = renderLibrary({ 'PATCH /api/settings': { body: {} } });
    const field = await screen.findByLabelText('Watched percent');
    await userEvent.clear(field);
    await userEvent.type(field, '90');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(true));
    expect(bodyOf(fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')!)).toEqual({
      libraryWatchPercent: 90,
      libraryRatingMax: 4,
      libraryWatchUserIds: [],
    });
  });

  it('saves which Tautulli accounts count, all checked by default', async () => {
    const fn = renderLibrary({
      'GET /api/library-cleanup?tab=watched': {
        body: ok({
          users: [
            { id: 1, name: '<b>Ada</b>' },
            { id: 2, name: 'Bob' },
            { id: 3, name: 'Chloé' },
          ],
          neededWatchers: 2,
        }),
      },
      'PATCH /api/settings': { body: {} },
    });
    const ada = await screen.findByRole('checkbox', { name: '<b>Ada</b>' });
    expect(ada.closest('b')).toBeNull();
    expect(isChecked(ada)).toBe(true);
    expect(isChecked(screen.getByRole('checkbox', { name: 'Bob' }))).toBe(true);
    expect(isChecked(screen.getByRole('checkbox', { name: 'Chloé' }))).toBe(true);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Chloé' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(true));
    expect(bodyOf(fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')!)).toEqual({
      libraryWatchPercent: 85,
      libraryRatingMax: 4,
      libraryWatchUserIds: [1, 2],
    });
  });

  it('leads to the settings when Tautulli is not connected', async () => {
    renderLibrary({ 'GET /api/library-cleanup?tab=watched': { body: ok({ tautulli: { status: 'unconfigured', error: null }, titles: [] }) } });
    expect(await screen.findByText('Tautulli is not connected')).toBeTruthy();
    expect(screen.getByRole('link', { name: /connect Tautulli/ }).getAttribute('href')).toBe('/reglages');
    expect(screen.queryByRole('checkbox', { name: 'Ada' })).toBeNull();
  });

  it('sizes Vu par on the chosen accounts and checks only those', async () => {
    renderLibrary({
      'GET /api/library-cleanup?tab=watched': {
        body: ok({
          users: [
            { id: 1, name: 'Ada' },
            { id: 2, name: 'Bob' },
            { id: 3, name: 'Chloé' },
          ],
          selectedUserIds: [1, 2],
          neededWatchers: 1,
        }),
      },
    });
    expect((await screen.findByRole('option', { name: /Almost everyone/ })).textContent).toMatch(/1 account/);
    expect(isChecked(screen.getByRole('checkbox', { name: 'Ada' }))).toBe(true);
    expect(isChecked(screen.getByRole('checkbox', { name: 'Bob' }))).toBe(true);
    expect(isChecked(screen.getByRole('checkbox', { name: 'Chloé' }))).toBe(false);
  });

  it('asks the server for a watcher count, keeping almost all as the default', async () => {
    const fn = renderLibrary({
      'GET /api/library-cleanup?tab=watched': {
        body: ok({
          users: [
            { id: 1, name: 'Ada' },
            { id: 2, name: 'Bob' },
            { id: 3, name: 'Chloé' },
          ],
          neededWatchers: 2,
        }),
      },
      'GET /api/library-cleanup?tab=watched&watchers=1': {
        body: ok({
          users: [
            { id: 1, name: 'Ada' },
            { id: 2, name: 'Bob' },
            { id: 3, name: 'Chloé' },
          ],
          neededWatchers: 1,
        }),
      },
    });
    const select = await screen.findByLabelText('Watched by');
    expect((select as HTMLSelectElement).value).toBe('');
    expect(screen.getByRole('option', { name: /Almost everyone/ }).textContent).toMatch(/2 accounts/);
    await userEvent.selectOptions(select, '1');
    await waitFor(() => expect(fn.mock.calls.some((c) => String(c[0]) === '/api/library-cleanup?tab=watched&watchers=1')).toBe(true));
  });

  it('keeps Vu par, search and the watch percent on the empty list, and says to lower the threshold', async () => {
    renderLibrary({
      'GET /api/library-cleanup?tab=watched': {
        body: ok({
          users: [
            { id: 1, name: 'Ada' },
            { id: 2, name: 'Bob' },
            { id: 3, name: 'Chloé' },
            { id: 4, name: 'Dan' },
            { id: 5, name: 'Eve' },
            { id: 6, name: 'Fay' },
          ],
          neededWatchers: 5,
          titles: [],
        }),
      },
    });
    expect(await screen.findByLabelText('Watched by')).toBeTruthy();
    expect(screen.getByRole('option', { name: /Almost everyone/ }).textContent).toMatch(/5 accounts/);
    expect(screen.getByPlaceholderText('Search for a movie or series')).toBeTruthy();
    expect(screen.getByLabelText('Watched percent')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('No title watched by at least 5 accounts')).toBeTruthy();
    expect(screen.getByText(/Lower the “Watched by” filter/)).toBeTruthy();
    expect(styleAttributes()).toEqual([]);
  });
  it('keeps the page mounted while Vu par reloads the list', async () => {
    const three = [
      { id: 1, name: 'Ada' },
      { id: 2, name: 'Bob' },
      { id: 3, name: 'Chloé' },
    ];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('&watchers=1')) await gate;
        const body = ok({ users: three, neededWatchers: url.endsWith('&watchers=1') ? 1 : 2 });
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }),
    );
    render(<Library />);
    const search = await screen.findByPlaceholderText('Search for a movie or series');
    await userEvent.type(search, 'Col');
    await userEvent.selectOptions(screen.getByLabelText('Watched by'), '1');
    expect(screen.getByPlaceholderText('Search for a movie or series')).toBe(search);
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.getByRole('button', { name: /Remove…/ })).toBeTruthy();
    release();
    await waitFor(() => expect((screen.getByLabelText('Watched by') as HTMLSelectElement).value).toBe('1'));
  });

  it('says Saved once the settings are saved and the list is read again', async () => {
    let percent = 85;
    renderLibrary({
      'GET /api/library-cleanup?tab=watched': () => ({ body: ok({ watchPercent: percent }) }),
      'PATCH /api/settings': (init) => {
        percent = bodyOfInit(init).libraryWatchPercent;
        return { body: {} };
      },
    });
    const field = await screen.findByLabelText('Watched percent');
    await userEvent.clear(field);
    await userEvent.type(field, '90');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect((screen.getByLabelText('Watched percent') as HTMLInputElement).value).toBe('90');
  });

  it('tells that the Trakt account is not linked instead of asking to connect it', async () => {
    renderLibrary({
      'GET /api/library-cleanup?tab=rated': {
        body: ok({ tab: 'rated', titles: [], trakt: { status: 'unconfigured', error: 'Trakt account not linked. Start the connection in Settings.' } }),
      },
    });
    await userEvent.click(await screen.findByRole('tab', { name: 'Poorly rated' }));
    expect(await screen.findByText(/Trakt account not linked/)).toBeTruthy();
    expect(screen.queryByText('Plex and Trakt are not connected')).toBeNull();
  });
});
