import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Settings } from '../../../src/web/pages/Settings.js';
import { apiError, mockFetch, isChecked } from '../helpers.js';
import { settings } from './fixtures.js';

async function openScan(extra: Parameters<typeof mockFetch>[0] = {}) {
  const fetchMock = mockFetch({ 'GET /api/connections': { body: [] }, 'GET /api/settings': { body: settings }, ...extra });
  render(<Settings onSignedOut={() => {}} />);
  await userEvent.click(await screen.findByRole('tab', { name: /scan and selection/i }));
  await screen.findByLabelText(/minimum gain/i);
  return fetchMock;
}

const input = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;

describe('Settings scan and selection', () => {
  it('labels the seven settings with units and the limits of the server', async () => {
    await openScan();
    const expected: [RegExp, string, string, string, string][] = [
      [/minimum gain \(gb\)/i, '0.5', '500', '0.1', '3'],
      [/titles per batch/i, '1', '500', '1', '50'],
      [/window start \(hour\)/i, '0', '23', '1', '2'],
      [/window end \(hour\)/i, '0', '23', '1', '6'],
      [/pause between searches \(seconds\)/i, '5', '3600', '1', '30'],
      [/rescan delay \(days\)/i, '1', '3650', '1', '60'],
      [/consecutive errors before pause/i, '1', '100', '1', '5'],
      [/allowed score drop/i, '0', '10000', '1', '50'],
    ];
    for (const [label, min, max, step, value] of expected) {
      const el = input(label);
      expect([el.min, el.max, el.step, el.value]).toEqual([min, max, step, value]);
    }
    const packs = screen.getByRole('checkbox', { name: /season packs only/i });
    expect(isChecked(packs)).toBe(true);
    expect(screen.getByText(/episode by episode/i).textContent).toMatch(/slower/i);
    const lower = screen.getByRole('checkbox', { name: /allow lower resolution/i });
    expect(isChecked(lower)).toBe(false);
    expect(screen.getByText(/2160p.*1080p/i)).toBeTruthy();
  });

  it('saves allowLowerResolution alone', async () => {
    const fetchMock = await openScan({ 'PATCH /api/settings': { body: { ...settings, allowLowerResolution: true } } });
    await userEvent.click(screen.getByRole('checkbox', { name: /allow lower resolution/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/settings saved/i)).toBeTruthy();
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/settings' && (c[1] as RequestInit).method === 'PATCH')!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ allowLowerResolution: true });
  });

  it('shows the weight limits only once films by weight is on, and saves a changed limit', async () => {
    const fetchMock = await openScan({ 'PATCH /api/settings': { body: { ...settings, movieByWeight: true, movie2160MaxGbPerHour: 25 } } });
    expect(screen.queryByLabelText(/2160p: at most/i)).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: /movies: choose by weight/i }));
    const max = input(/2160p: at most/i);
    expect(max.value).toBe('20');
    await userEvent.clear(max);
    await userEvent.type(max, '25');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/settings saved/i)).toBeTruthy();
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/settings' && (c[1] as RequestInit).method === 'PATCH')!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ movieByWeight: true, movie2160MaxGbPerHour: 25 });
  });

  it('saves the excluded terms as a list, split on commas', async () => {
    const fetchMock = await openScan({ 'PATCH /api/settings': { body: { ...settings, excludedTerms: ['AD', 'Audio Description'] } } });
    const terms = input(/terms to exclude/i);
    expect(terms.value).toBe('');
    expect(screen.getByText(/whole words/i)).toBeTruthy();
    await userEvent.type(terms, 'AD, Audio Description, ,');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/settings saved/i)).toBeTruthy();
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/settings' && (c[1] as RequestInit).method === 'PATCH')!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ excludedTerms: ['AD', 'Audio Description'] });
    expect(input(/terms to exclude/i).value).toBe('AD, Audio Description');
  });

  it('saves the excluded indexers as a list of whole names, split on commas', async () => {
    const names = ['The Pirate Bay (Prowlarr)', 'Autre (Prowlarr)'];
    const fetchMock = await openScan({ 'PATCH /api/settings': { body: { ...settings, excludedIndexers: names } } });
    const field = input(/indexers to exclude/i);
    expect(field.value).toBe('');
    expect(screen.getByText(/full name/i)).toBeTruthy();
    await userEvent.type(field, 'The Pirate Bay (Prowlarr), Autre (Prowlarr), ,');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/settings saved/i)).toBeTruthy();
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/settings' && (c[1] as RequestInit).method === 'PATCH')!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ excludedIndexers: names });
    expect(input(/indexers to exclude/i).value).toBe('The Pirate Bay (Prowlarr), Autre (Prowlarr)');
  });

  it('says what a refused list of indexers has to be', async () => {
    await openScan({ 'PATCH /api/settings': { status: 400, body: apiError('VALIDATION', 'Invalid value.', { field: 'excludedIndexers' }) } });
    await userEvent.type(input(/indexers to exclude/i), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByText(/names rejected/i)).textContent).toMatch(/at most 50/);
  });

  it('shows the saved excluded terms and can clear them', async () => {
    const fetchMock = await openScan({
      'GET /api/settings': { body: { ...settings, excludedTerms: ['AD'] } },
      'PATCH /api/settings': { body: settings },
    });
    const terms = input(/terms to exclude/i);
    expect(terms.value).toBe('AD');
    await userEvent.clear(terms);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/settings saved/i)).toBeTruthy();
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/settings' && (c[1] as RequestInit).method === 'PATCH')!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ excludedTerms: [] });
  });

  describe('reset of the scan', () => {
    const resetCalls = (fetchMock: Awaited<ReturnType<typeof openScan>>) => fetchMock.mock.calls.filter((c) => c[0] === '/api/scan/reset');

    it('says what it forgets and what it keeps, and asks to confirm before doing anything', async () => {
      const fetchMock = await openScan();
      const reset = screen.getByRole('button', { name: /reset scan/i });
      expect(screen.getByText(/replacements/i).textContent).toMatch(/files/i);
      await userEvent.click(reset);
      expect(resetCalls(fetchMock)).toHaveLength(0);
      expect(screen.getByRole('button', { name: /confirm/i })).toBeTruthy();
      await userEvent.click(screen.getByRole('button', { name: /cancel/i }));
      expect(resetCalls(fetchMock)).toHaveLength(0);
      expect(screen.queryByRole('button', { name: /confirm/i })).toBeNull();
      expect(screen.getByRole('button', { name: /reset scan/i })).toBeTruthy();
    });

    it('resets once confirmed, and tells it', async () => {
      const fetchMock = await openScan({ 'POST /api/scan/reset': { body: { ok: true } } });
      await userEvent.click(screen.getByRole('button', { name: /reset scan/i }));
      await userEvent.click(screen.getByRole('button', { name: /confirm/i }));
      expect(await screen.findByText(/scan reset/i)).toBeTruthy();
      expect(resetCalls(fetchMock)).toHaveLength(1);
      expect(screen.queryByRole('button', { name: /confirm/i })).toBeNull();
    });

    it('shows the reason of a refusal', async () => {
      await openScan({
        'POST /api/scan/reset': { status: 409, body: apiError('REPLACEMENT_RUNNING', 'A replacement is running: the scan cannot be reset right now.') },
      });
      await userEvent.click(screen.getByRole('button', { name: /reset scan/i }));
      await userEvent.click(screen.getByRole('button', { name: /confirm/i }));
      expect((await screen.findByRole('alert')).textContent).toMatch(/a replacement is running/i);
    });
  });

  it('has loading and error states', async () => {
    mockFetch({ 'GET /api/connections': { body: [] }, 'GET /api/settings': { status: 500, body: apiError('INTERNAL', 'An internal error occurred.') } });
    render(<Settings onSignedOut={() => {}} />);
    await userEvent.click(await screen.findByRole('tab', { name: /scan and selection/i }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
  });

  it('saves only the fields that changed', async () => {
    const fetchMock = await openScan({ 'PATCH /api/settings': { body: { ...settings, minGainGb: 5, seasonPacksOnly: false } } });
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const gain = input(/minimum gain/i);
    await userEvent.clear(gain);
    await userEvent.type(gain, '5');
    await userEvent.click(screen.getByRole('checkbox', { name: /season packs/i }));
    await userEvent.click(save);
    expect(await screen.findByText(/settings saved/i)).toBeTruthy();
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/settings' && (c[1] as RequestInit).method === 'PATCH')!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ minGainGb: 5, seasonPacksOnly: false });
    expect(save.disabled).toBe(true);
  });

  it('settings show server validation errors on the field', async () => {
    await openScan({
      'PATCH /api/settings': {
        status: 400,
        body: apiError('VALIDATION', 'Invalid value for setting “searchPauseSeconds”.', { field: 'searchPauseSeconds' }),
      },
    });
    const pause = input(/pause between searches/i);
    await userEvent.clear(pause);
    await userEvent.type(pause, '2');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(pause.getAttribute('aria-invalid')).toBe('true'));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(/between 5 and 3,?600/i);
    expect(pause.getAttribute('aria-describedby')).toContain(alert.id);
  });

  it('asks for a value instead of saving an empty field as zero', async () => {
    const fetchMock = await openScan();
    await userEvent.clear(input(/window start/i));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/enter a value/i);
    expect(fetchMock.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(false);
  });
});
