import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Journal } from '../../../src/web/pages/Journal.js';
import { apiError, mockFetch } from '../helpers.js';

const PAGE = '/api/audit?limit=50&offset=0';
const entry = (id: number, event: string, details: Record<string, string | number> = {}) => ({ id, at: '2026-11-06T09:00:00.000Z', event, details });

describe('Log page', () => {
  it('lists the events with a English label when known, the raw code otherwise, and details as text', async () => {
    mockFetch({
      [`GET ${PAGE}`]: {
        body: {
          total: 3,
          events: [
            { ...entry(3, 'login_failure', { ip: '10.0.0.9', reason: 'bad_password', username: 'demo' }), at: '2026-11-06T09:30:00.000Z' },
            entry(2, 'something_new', { note: '<img src=x onerror=alert(1)>' }),
            { ...entry(1, 'password_changed'), at: '2026-11-05T09:00:00.000Z' },
          ],
        },
      },
    });
    render(<Journal />);
    const table = await screen.findByRole('table', { name: /^log$/i });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toMatch(/Login failed/);
    expect(rows[0]!.textContent).toMatch(/address:\s*10\.0\.0\.9/);
    // A French label and English spacing, never the raw key.
    expect(rows[0]!.textContent).toMatch(/account:\s*demo/);
    expect(rows[0]!.textContent).not.toMatch(/username/);
    expect(rows[0]!.textContent).toMatch(/nov\s*6|6\s*nov/i);
    expect(rows[1]!.textContent).toMatch(/something_new/);
    expect(rows[1]!.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(table.querySelector('img')).toBeNull();
    expect(rows[2]!.textContent).toMatch(/Password changed/);
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Date', 'Event', 'Details']);
  });

  it('names the title of a replacement or a rescan rather than its key', async () => {
    mockFetch({
      [`GET ${PAGE}`]: {
        body: { total: 1, events: [entry(1, 'title_rescanned', { titleKey: 'sonarr:season:166:2', title: 'Stranger Things - Saison 2' })] },
      },
    });
    render(<Journal />);
    const row = (await screen.findAllByRole('row'))[1]!;
    expect(row.textContent).toMatch(/Title rescanned/);
    expect(row.textContent).toContain('Stranger Things - Saison 2');
    expect(row.textContent).not.toContain('sonarr:season');
  });

  it('says a finished replacement in words, without the key or the raw byte counts', async () => {
    mockFetch({
      [`GET ${PAGE}`]: {
        body: {
          total: 2,
          events: [
            entry(2, 'login_success', { ip: '172.19.0.3' }),
            entry(1, 'replacement_done', { titleKey: 'sonarr:season:50:3', title: 'Heroes - Saison 3', indexer: 'YggReborn (Prowlarr)', oldSizeBytes: 43153656133, newSizeBytes: 20629814350 }),
          ],
        },
      },
    });
    render(<Journal />);
    const rows = (await screen.findAllByRole('row')).slice(1);
    expect(rows[0]!.textContent).toMatch(/Login successful/);
    expect(rows[0]!.textContent).not.toContain('172.19.0.3');
    expect(rows[1]!.textContent).toContain('Heroes - Saison 3');
    expect(rows[1]!.textContent).toMatch(/indexer YggReborn/);
    expect(rows[1]!.textContent).toMatch(/40.2 GB/);
    expect(rows[1]!.textContent).toMatch(/19.2 GB/);
    expect(rows[1]!.textContent).not.toContain('sonarr:season');
    expect(rows[1]!.textContent).not.toContain('43153656133');
  });

  it('reads the counts of a batch in words', async () => {
    mockFetch({
      [`GET ${PAGE}`]: {
        body: { total: 1, events: [entry(1, 'scan_batch_finished', { batch: 'night', processed: 50, planned: 50, found: 6, errors: 1 })] },
      },
    });
    render(<Journal />);
    const row = (await screen.findAllByRole('row'))[1]!;
    expect(row.textContent).toMatch(/50\s\/\s50 titles/);
    expect(row.textContent).toMatch(/6 found/);
    expect(row.textContent).toMatch(/1 error\b/);
  });

  it('reads a title key in words when the event carries no title name', async () => {
    mockFetch({
      [`GET ${PAGE}`]: {
        body: {
          total: 3,
          events: [entry(1, 'replacement_failed', { titleKey: 'radarr:903' }), entry(2, 'replacement_failed', { titleKey: 'sonarr:season:166:2' }), entry(3, 'replacement_failed', { titleKey: 'radarr:movie:1' })],
        },
      },
    });
    render(<Journal />);
    await screen.findByText('movie no. 903');
    expect(screen.getByText('series no. 166, season 2')).toBeTruthy();
    expect(screen.getByText('movie no. 1')).toBeTruthy();
  });

  it('filters by category on the server, from the first page', async () => {
    const fn = mockFetch({
      [`GET ${PAGE}`]: { body: { total: 1, events: [entry(1, 'scan_paused')] } },
      'GET /api/audit?limit=50&offset=0&category=replacement': { body: { total: 1, events: [entry(2, 'replacement_done', { titleKey: 'radarr:movie:1' })] } },
    });
    render(<Journal />);
    await screen.findByText('Scan paused');
    await userEvent.selectOptions(screen.getByLabelText('Category'), 'replacement');
    expect(await screen.findByText('Replacement completed')).toBeTruthy();
    expect(fn).toHaveBeenCalledWith('/api/audit?limit=50&offset=0&category=replacement', expect.anything());
  });

  it('pages through the journal', async () => {
    const events = Array.from({ length: 50 }, (_, i) => entry(200 - i, 'scan_paused'));
    const fn = mockFetch({
      [`GET ${PAGE}`]: { body: { total: 120, events } },
      'GET /api/audit?limit=50&offset=50': { body: { total: 120, events: [entry(150, 'scan_resumed')] } },
    });
    render(<Journal />);
    await screen.findAllByText('Scan paused');
    expect(screen.getByText(/1–50 of 120/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Scan resumed')).toBeTruthy();
    expect(fn).toHaveBeenCalledWith('/api/audit?limit=50&offset=50', expect.anything());
  });

  it('says when the journal is empty', async () => {
    mockFetch({ [`GET ${PAGE}`]: { body: { total: 0, events: [] } } });
    render(<Journal />);
    expect(await screen.findByText(/no events recorded/i)).toBeTruthy();
  });

  it('has an error state with a retry', async () => {
    mockFetch({ [`GET ${PAGE}`]: { status: 500, body: apiError('INTERNAL', 'An internal error occurred.') } });
    render(<Journal />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/internal error/i);
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
  });
});
