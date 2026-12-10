import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { TrackerView } from '../../../src/shared/types.js';
import { TrackersSection } from '../../../src/web/pages/settings/TrackersSection.js';
import { apiError, mockFetch, styleAttributes, type Handler, isChecked } from '../helpers.js';

const nord: TrackerView = { id: 1, name: 'NORD', privacy: 'private', enabled: true, fullFreeleech: false, freeleechFrom: null, freeleechUntil: null, freeleechActive: false, ratio: null, downloadedGb: null, minRatio: 1, ratioEnteredAt: null };
const quai: TrackerView = { ...nord, id: 2, name: 'Quai <b>Neuf</b>', privacy: 'semiPrivate', enabled: false };
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

function renderTrackers(list: TrackerView[], extra: Record<string, Handler> = {}) {
  const fetchMock = mockFetch({ 'GET /api/trackers': { body: list }, ...extra });
  render(<TrackersSection />);
  return fetchMock;
}

const rowOf = async (name: string) => (await screen.findByRole('heading', { name })).closest('li')!;

describe('Settings trackers', () => {
  it('says what it is for, and has an empty state that leads to Prowlarr or to adding one', async () => {
    renderTrackers([]);
    expect(await screen.findByText('No trackers')).toBeTruthy();
    expect(screen.getByText(/It does not read your ratio/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh from Prowlarr' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
    expect(styleAttributes()).toEqual([]);
  });

  it('lists each tracker with its state, names as text', async () => {
    renderTrackers([nord, quai]);
    const row = await rowOf('Quai <b>Neuf</b>');
    expect(row.querySelector('b')).toBeNull();
    expect(row.textContent).toMatch(/Ignored/);
    expect((within(row).getByRole('combobox', { name: 'Access' }) as HTMLSelectElement).value).toBe('semiPrivate');
    expect(isChecked(within(await rowOf('NORD')).getByRole('checkbox', { name: 'Track this tracker' }))).toBe(true);
  });

  it('saves one tracker at a time, and only once something changed', async () => {
    const fn = renderTrackers([nord, quai], { 'PATCH /api/trackers/1': { body: { ...nord, fullFreeleech: true, freeleechActive: true } } });
    const row = await rowOf('NORD');
    const save = within(row).getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await userEvent.click(within(row).getByRole('checkbox', { name: /freeleech/i }));
    expect(save.disabled).toBe(false);
    await userEvent.click(save);
    expect(await within(row).findByText('Saved.')).toBeTruthy();
    const patches = fn.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH');
    expect(patches).toHaveLength(1);
    expect(String(patches[0]![0])).toBe('/api/trackers/1');
    expect(bodyOf(patches[0]!)).toEqual({ name: 'NORD', privacy: 'private', enabled: true, fullFreeleech: true, freeleechFrom: null, freeleechUntil: null });
    expect(row.textContent).toMatch(/Freeleech total/);
  });

  it('puts a taken name on the name field', async () => {
    renderTrackers([nord], { 'PATCH /api/trackers/1': { status: 409, body: apiError('NAME_TAKEN', 'A tracker already has this name.') } });
    const row = await rowOf('NORD');
    const name = within(row).getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Atelier');
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(name.getAttribute('aria-invalid')).toBe('true'));
    expect(row.textContent).toMatch(/A tracker already has this name/);
  });

  it('reads the trackers from Prowlarr on a click, and says what it found or why it could not', async () => {
    let calls = 0;
    renderTrackers([], {
      'POST /api/trackers/sync': () =>
        ++calls === 1 ? { status: 409, body: apiError('PROWLARR_NOT_CONNECTED', 'Prowlarr is not connected: add it in Connections.') } : { body: { added: 1, trackers: [nord] } },
    });
    const button = await screen.findByRole('button', { name: 'Refresh from Prowlarr' });
    await userEvent.click(button);
    expect(await screen.findByText(/Prowlarr is not connected/)).toBeTruthy();
    await userEvent.click(button);
    expect(await screen.findByText('1 tracker added.')).toBeTruthy();
    expect(await rowOf('NORD')).toBeTruthy();
  });

  it('adds a tracker by hand', async () => {
    const fn = renderTrackers([], { 'POST /api/trackers': { body: nord } });
    const form = (await screen.findByRole('heading', { name: 'Add a tracker manually' })).closest('form')!;
    await userEvent.type(within(form).getByLabelText('Name'), ' NORD ');
    await userEvent.click(within(form).getByRole('button', { name: 'Add' }));
    expect(await rowOf('NORD')).toBeTruthy();
    const post = fn.mock.calls.find((c) => String(c[0]) === '/api/trackers' && (c[1] as RequestInit | undefined)?.method === 'POST')!;
    expect(bodyOf(post)).toEqual({ name: 'NORD', privacy: 'private' });
  });

  it('has a loading and an error state', async () => {
    renderTrackers([], { 'GET /api/trackers': { status: 500, body: apiError('INTERNAL', 'Une erreur interne est survenue.') } });
    expect(screen.getByRole('status').textContent).toMatch(/chargement|loading/i);
    expect((await screen.findByRole('alert')).textContent).toMatch(/erreur interne/i);
  });
});

describe('Freeleech dates', () => {
  it('asks for optional dates once the freeleech is on, and sends them as UTC dates', async () => {
    const fn = renderTrackers([nord], { 'PATCH /api/trackers/1': { body: { ...nord, fullFreeleech: true, freeleechFrom: '2026-11-14T09:00:00.000Z', freeleechUntil: '2026-11-17T09:00:00.000Z' } } });
    const row = await rowOf('NORD');
    expect(within(row).queryByLabelText('Start')).toBeNull();
    await userEvent.click(within(row).getByRole('checkbox', { name: /freeleech/i }));
    await userEvent.type(within(row).getByLabelText('Start'), '2026-11-14T10:00');
    await userEvent.type(within(row).getByLabelText('End'), '2026-11-17T10:00');
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(true));
    const body = bodyOf(fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')!);
    expect(body.freeleechFrom).toBe(new Date('2026-11-14T10:00').toISOString());
    expect(body.freeleechUntil).toBe(new Date('2026-11-17T10:00').toISOString());
  });

  it('refuses an end before the start without sending anything', async () => {
    const fn = renderTrackers([{ ...nord, fullFreeleech: true, freeleechActive: true }]);
    const row = await rowOf('NORD');
    await userEvent.type(within(row).getByLabelText('Start'), '2026-11-17T10:00');
    await userEvent.type(within(row).getByLabelText('End'), '2026-11-14T10:00');
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    expect(await within(row).findByText('Freeleech end must come after its start.')).toBeTruthy();
    expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(false);
  });

  it('says whether the freeleech is on, planned or over', async () => {
    renderTrackers([
      { ...nord, fullFreeleech: true, freeleechActive: true, freeleechUntil: '2100-01-01T00:00:00.000Z' },
      { ...nord, id: 2, name: 'Plus tard', fullFreeleech: true, freeleechFrom: '2100-01-01T00:00:00.000Z' },
      { ...nord, id: 3, name: 'Fini', fullFreeleech: true, freeleechUntil: '2020-01-01T00:00:00.000Z' },
    ]);
    expect((await rowOf('NORD')).textContent).toMatch(/Freeleech total.*Until/);
    expect((await rowOf('Plus tard')).textContent).toMatch(/Freeleech planned.*From/);
    expect((await rowOf('Fini')).textContent).toMatch(/Freeleech ended.*Ended on/);
  });
});

describe('The ratio typed by the user', () => {
  const patchBody = (fn: ReturnType<typeof renderTrackers>) => bodyOf(fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')!);

  it('says Allegarr cannot read it, and sends the three numbers with a comma accepted', async () => {
    const fn = renderTrackers([nord], { 'PATCH /api/trackers/1': { body: { ...nord, ratio: 1.2, downloadedGb: 300, minRatio: 1.05, ratioEnteredAt: '2026-11-13T10:00:00.000Z' } } });
    const row = await rowOf('NORD');
    expect(row.textContent).toMatch(/Allegarr does not read it/);
    await userEvent.type(within(row).getByLabelText('Current ratio'), '1,2');
    await userEvent.type(within(row).getByLabelText('Downloaded volume (GB)'), '300');
    const min = within(row).getByLabelText('Minimum ratio to keep') as HTMLInputElement;
    expect(min.value).toBe('1');
    await userEvent.clear(min);
    await userEvent.type(min, '1.05');
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(true));
    expect(patchBody(fn)).toMatchObject({ ratio: 1.2, downloadedGb: 300, minRatio: 1.05 });
  });

  it('refuses a ratio without a volume, or the other way round, without sending anything', async () => {
    const fn = renderTrackers([nord]);
    const row = await rowOf('NORD');
    await userEvent.type(within(row).getByLabelText('Current ratio'), '1.2');
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    expect(await within(row).findByText(/go together/)).toBeTruthy();
    expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(false);
  });

  it('shows the day of the entry, and asks to check it when it is old', async () => {
    renderTrackers([{ ...nord, ratio: 1.2, downloadedGb: 300, ratioEnteredAt: '2020-01-01T10:00:00.000Z' }]);
    const row = await rowOf('NORD');
    expect(row.textContent).toMatch(/Entered on/);
    expect(row.textContent).toMatch(/worth checking/i);
  });

  it('clears the entry when both fields are emptied', async () => {
    const fn = renderTrackers([{ ...nord, ratio: 1.2, downloadedGb: 300, ratioEnteredAt: '2026-11-13T10:00:00.000Z' }], { 'PATCH /api/trackers/1': { body: nord } });
    const row = await rowOf('NORD');
    await userEvent.clear(within(row).getByLabelText('Current ratio'));
    await userEvent.clear(within(row).getByLabelText('Downloaded volume (GB)'));
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fn.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(true));
    expect(patchBody(fn)).toMatchObject({ ratio: null, downloadedGb: null });
  });
});