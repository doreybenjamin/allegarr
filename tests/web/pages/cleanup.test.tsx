import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CleanupResponse } from '../../../src/shared/types.js';
import { Cleanup } from '../../../src/web/pages/Cleanup.js';
import { apiError, mockFetch, styleAttributes, type Handler, isChecked } from '../helpers.js';

const GB = 1024 ** 3;
const HASH = 'a'.repeat(40);
const ok = (over: Partial<CleanupResponse> = {}): CleanupResponse => ({
  status: 'ok',
  seedMinDays: 30,
  categories: ['radarr', 'sonarr'],
  auto: false,
  autoDeleteFiles: false,
  error: null,
  torrents: [{ hash: HASH, name: '<b>Old</b>.2160p', category: 'radarr', sizeBytes: 40 * GB, seedingDays: 41, ratio: 2.137, trackerHost: 't.example' }],
  ...over,
});
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

function renderCleanup(routes: Record<string, Handler>) {
  const fn = mockFetch(routes);
  render(<Cleanup />);
  return fn;
}

describe('Cleanup', () => {
  it('lists the torrents that seeded long enough, names as text, with their seed and ratio', async () => {
    renderCleanup({ 'GET /api/cleanup': { body: ok() } });
    const row = (await screen.findByText('<b>Old</b>.2160p')).closest('li')!;
    expect(row.querySelector('b')).toBeNull();
    expect(row.textContent).toMatch(/41 days seeding · ratio 2.14 · radarr · t\.example/);
    expect(screen.getByRole('heading', { name: /1 torrent to clean up, 40 GB/ })).toBeTruthy();
    expect(screen.getByText(/Nothing is removed without your click/)).toBeTruthy();
    expect(styleAttributes()).toEqual([]);
  });

  it('removes one torrent after a confirmation, keeping its files unless asked', async () => {
    const fn = renderCleanup({ 'GET /api/cleanup': { body: ok() }, [`POST /api/cleanup/${HASH}/remove`]: { body: { ok: true } } });
    await userEvent.click(await screen.findByRole('button', { name: /Remove… <b>Old<\/b>/ }));
    const confirm = screen.getByRole('group', { name: /Confirm removal/ });
    expect(isChecked(within(confirm).getByRole('checkbox', { name: /Also delete its files/ }))).toBe(false);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove from qBittorrent' }));
    expect(await screen.findByText('Removed from qBittorrent: <b>Old</b>.2160p')).toBeTruthy();
    const post = fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'POST')!;
    expect(bodyOf(post)).toEqual({ deleteFiles: false });
    expect(screen.queryByRole('button', { name: /Remove…/ })).toBeNull();
  });

  it('warns before deleting the files, and sends that choice', async () => {
    const fn = renderCleanup({ 'GET /api/cleanup': { body: ok() }, [`POST /api/cleanup/${HASH}/remove`]: { body: { ok: true } } });
    await userEvent.click(await screen.findByRole('button', { name: /Remove…/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Also delete its files/ }));
    expect(screen.getByText(/cannot be undone/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Remove from qBittorrent' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'POST')).toBe(true));
    expect(bodyOf(fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'POST')!)).toEqual({ deleteFiles: true });
  });

  it('keeps the row and says why when the removal is refused', async () => {
    renderCleanup({
      'GET /api/cleanup': { body: ok() },
      [`POST /api/cleanup/${HASH}/remove`]: { status: 409, body: apiError('NOT_READY', 'This torrent is no longer eligible for cleanup: the list was refreshed.') },
    });
    await userEvent.click(await screen.findByRole('button', { name: /Remove…/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove from qBittorrent' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/no longer eligible for cleanup/);
    expect(screen.getByRole('button', { name: /Remove…/ })).toBeTruthy();
  });

  it('saves the days of seed and the categories', async () => {
    const fn = renderCleanup({ 'GET /api/cleanup': { body: ok() }, 'PATCH /api/settings': { body: {} } });
    const days = await screen.findByLabelText('Days seeding before suggesting');
    await userEvent.clear(days);
    await userEvent.type(days, '45');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(true));
    expect(bodyOf(fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')!)).toEqual({
      seedMinDays: 45,
      cleanupCategories: ['radarr', 'sonarr'],
      cleanupAuto: false,
      cleanupAutoDeleteFiles: false,
    });
  });

  it('switches the automatic removal on, files kept unless asked, and warns before deleting them', async () => {
    const fn = renderCleanup({ 'GET /api/cleanup': { body: ok() }, 'PATCH /api/settings': { body: {} } });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Remove ready torrents automatically' }));
    const files = screen.getByRole('checkbox', { name: 'Also delete their files' });
    expect(isChecked(files)).toBe(false);
    await userEvent.click(files);
    expect(screen.getByText(/erased from disk without confirmation/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(true));
    expect(bodyOf(fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')!)).toMatchObject({ cleanupAuto: true, cleanupAutoDeleteFiles: true });
  });

  it('says at the top when the automatic removal is on', async () => {
    renderCleanup({ 'GET /api/cleanup': { body: ok({ auto: true }) } });
    expect(await screen.findByText(/Automatic removal enabled: every hour, Allegarr removes torrents from this list on its own, without touching their files\./)).toBeTruthy();
  });

  it('has an empty state that names the categories looked at', async () => {
    renderCleanup({ 'GET /api/cleanup': { body: ok({ torrents: [] }) } });
    expect(await screen.findByText('No torrent has seeded for 30 days yet')).toBeTruthy();
    expect(screen.getByText('Categories watched: radarr, sonarr.')).toBeTruthy();
  });

  it('leads to the settings when qBittorrent is not connected', async () => {
    renderCleanup({ 'GET /api/cleanup': { body: ok({ status: 'unconfigured', torrents: [] }) } });
    expect(await screen.findByText('qBittorrent is not connected')).toBeTruthy();
    expect(screen.getByRole('link', { name: /connect qBittorrent/ }).getAttribute('href')).toBe('/reglages');
  });

  it('says why qBittorrent gave no list, and retries', async () => {
    let calls = 0;
    renderCleanup({ 'GET /api/cleanup': () => (++calls === 1 ? { body: ok({ status: 'error', torrents: [], error: 'Service injoignable' }) } : { body: ok() }) });
    expect((await screen.findByRole('alert')).textContent).toMatch(/qBittorrent did not return its list: Service injoignable\./);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('<b>Old</b>.2160p')).toBeTruthy();
  });
});
