import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { SonderState } from '../../../src/shared/types.js';
import { Settings } from '../../../src/web/pages/Settings.js';
import { isChecked, mockFetch, type Handler } from '../helpers.js';
import { settings } from './fixtures.js';

const sonder = (over: Partial<SonderState> = {}): SonderState => ({
  tmdb: 'ok',
  networks: [
    { id: 'apple-tv', name: 'Apple TV+' },
    { id: 'netflix', name: 'Netflix' },
    { id: 'disney-plus', name: 'Disney+' },
  ],
  totalBytes: 0,
  estimatedTitles: 0,
  pendingTitles: 0,
  items: [],
  ...over,
});

async function openCompletion(routes: Record<string, Handler> = {}) {
  const fn = mockFetch({ 'GET /api/connections': { body: [] }, 'GET /api/settings': { body: { ...settings, completionNetworks: ['netflix'] } }, 'GET /api/sonder': { body: sonder() }, ...routes });
  render(<Settings onSignedOut={() => {}} />);
  await userEvent.click(await screen.findByRole('tab', { name: 'Completion' }));
  return fn;
}

describe('Settings Completion', () => {
  it('lists the networks with the followed ones checked, and saves the choice in the list order', async () => {
    const fn = await openCompletion({ 'PATCH /api/settings': { body: { ...settings, completionNetworks: ['apple-tv', 'netflix'] } } });
    expect(isChecked(await screen.findByRole('checkbox', { name: 'Netflix' }))).toBe(true);
    expect(isChecked(screen.getByRole('checkbox', { name: 'Apple TV+' }))).toBe(false);
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Apple TV+' }));
    await userEvent.click(save);
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(true));
    const patch = fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')!;
    expect(JSON.parse(String((patch[1] as RequestInit).body))).toEqual({ completionNetworks: ['apple-tv', 'netflix'], completionSeedCopy: true, tmdbLanguage: 'en-US', completionRegion: 'FR' });
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it('saves the TMDB content language without touching the followed networks', async () => {
    const fn = await openCompletion({ 'PATCH /api/settings': { body: { ...settings, tmdbLanguage: 'fr-FR' } } });
    const save = (await screen.findByRole('button', { name: 'Save' })) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await userEvent.selectOptions(screen.getByLabelText('TMDB content language'), 'fr-FR');
    expect(save.disabled).toBe(false);
    await userEvent.click(save);
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(true));
    const patch = fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')!;
    expect(JSON.parse(String((patch[1] as RequestInit).body)).tmdbLanguage).toBe('fr-FR');
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it('saves the country of the movie catalogues', async () => {
    const fn = await openCompletion({ 'PATCH /api/settings': { body: { ...settings, completionRegion: 'US' } } });
    const save = (await screen.findByRole('button', { name: 'Save' })) as HTMLButtonElement;
    await userEvent.selectOptions(screen.getByLabelText('Country for movie catalogues'), 'US');
    expect(save.disabled).toBe(false);
    await userEvent.click(save);
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(true));
    const patch = fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')!;
    expect(JSON.parse(String((patch[1] as RequestInit).body)).completionRegion).toBe('US');
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it('says when TMDB is not connected', async () => {
    await openCompletion({ 'GET /api/sonder': { body: sonder({ tmdb: 'unconfigured' }) } });
    expect(await screen.findByText(/TMDB is not connected/)).toBeTruthy();
  });
});