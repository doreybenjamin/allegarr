import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { IntegrationView } from '../../../src/shared/types.js';
import { Settings } from '../../../src/web/pages/Settings.js';
import { apiError, mockFetch, styleAttributes, type Handler } from '../helpers.js';
import { radarr } from './fixtures.js';

const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

const qbit: IntegrationView = {
  service: 'qbittorrent',
  baseUrl: 'http://qbittorrent:8080',
  username: 'admin',
  enabled: true,
  hasSecret: true,
  lastTestedAt: '2026-11-05T10:00:00Z',
  lastTestOk: true,
  lastTestError: null,
  version: 'v5.0.2',
};
const prowlarr: IntegrationView = { ...qbit, service: 'prowlarr', baseUrl: 'http://prowlarr:9696', username: null, version: '1.30.2' };
const INDEXERS = 'GET /api/prowlarr/indexers';
const indexers = {
  status: 'ok',
  error: null,
  indexers: [
    { id: 1, name: 'Tracker <b>A</b>', enabled: true, protocol: 'torrent', privacy: 'private' },
    { id: 2, name: 'Tracker B', enabled: false, protocol: 'torrent', privacy: 'semiPrivate' },
    { id: 3, name: 'Public C', enabled: true, protocol: 'torrent', privacy: 'public' },
  ],
};

async function renderIntegrations(list: IntegrationView[] = [], extra: Record<string, Handler> = {}) {
  const fetchMock = mockFetch({ 'GET /api/connections': { body: [radarr] }, 'GET /api/integrations': { body: list }, ...extra });
  render(<Settings onSignedOut={() => {}} />);
  const qbitForm = await screen.findByRole('region', { name: 'qBittorrent' });
  return { fetchMock, qbitForm, prowlarrForm: screen.getByRole('region', { name: 'Prowlarr' }) };
}

describe('Settings integrations', () => {
  it('offers qBittorrent with a user name and a password, and Prowlarr with a key, and says what each is read for', async () => {
    const { qbitForm, prowlarrForm } = await renderIntegrations();
    expect(within(qbitForm).getByLabelText('Username')).toBeTruthy();
    expect((within(qbitForm).getByLabelText('Password') as HTMLInputElement).type).toBe('password');
    expect(qbitForm.textContent).toMatch(/reads free disk space.*removes a torrent only on your click, or by automatic cleanup if you turn it on/);
    expect(within(prowlarrForm).queryByLabelText('Username')).toBeNull();
    expect(within(prowlarrForm).getByLabelText('API key')).toBeTruthy();
    expect(prowlarrForm.textContent).toMatch(/Not connected yet/);
    expect(styleAttributes()).toEqual([]);
  });

  it('tells how to copy the Plex token from a title’s XML URL in Plex Web', async () => {
    await renderIntegrations();
    const plexForm = screen.getByRole('region', { name: 'Plex' });
    expect((within(plexForm).getByLabelText('Token') as HTMLInputElement).type).toBe('password');
    expect(plexForm.textContent).toMatch(
      /Plex Web: a title → Get Info → View XML, then copy X-Plex-Token from the URL \(temporary\)\. Long-lived token: Plex PIN auth, not offered here/,
    );
    expect(plexForm.textContent).not.toMatch(/Autorisations d’applications/);
  });

  it('never fills the password and shows the last test of a saved connection', async () => {
    const { qbitForm } = await renderIntegrations([qbit]);
    expect((within(qbitForm).getByLabelText('Password') as HTMLInputElement).value).toBe('');
    expect((within(qbitForm).getByLabelText('Username') as HTMLInputElement).value).toBe('admin');
    expect(qbitForm.textContent).toMatch(/Password saved; leave blank to keep it/);
    expect(qbitForm.textContent).toMatch(/Last test: succeeded.*version v5\.0\.2/);
  });

  it('saves the typed values, with the password as typed', async () => {
    const { fetchMock, qbitForm } = await renderIntegrations([], { 'PUT /api/integrations/qbittorrent': { body: qbit } });
    await userEvent.type(within(qbitForm).getByLabelText(/address/i), 'http://qbittorrent:8080');
    await userEvent.type(within(qbitForm).getByLabelText('Username'), ' admin ');
    await userEvent.type(within(qbitForm).getByLabelText('Password'), ' p4ss ');
    await userEvent.click(within(qbitForm).getByRole('button', { name: 'Save' }));
    expect(await within(qbitForm).findByText('Saved.')).toBeTruthy();
    const put = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PUT')!;
    expect(bodyOf(put)).toEqual({ baseUrl: 'http://qbittorrent:8080', username: 'admin', secret: ' p4ss ', enabled: true });
    expect((within(qbitForm).getByLabelText('Password') as HTMLInputElement).value).toBe('');
  });

  it('puts a refused field on that field, and a failed test in words', async () => {
    const { qbitForm, prowlarrForm } = await renderIntegrations([], {
      'PUT /api/integrations/qbittorrent': { status: 400, body: apiError('USERNAME_REQUIRED', "Le nom d'utilisateur est requis.") },
      'POST /api/integrations/prowlarr/test': { body: { ok: false, version: null, error: 'API key rejected' } },
    });
    await userEvent.click(within(qbitForm).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(within(qbitForm).getByLabelText('Username').getAttribute('aria-invalid')).toBe('true'));
    await userEvent.type(within(prowlarrForm).getByLabelText(/address/i), 'http://prowlarr:9696');
    await userEvent.type(within(prowlarrForm).getByLabelText('API key'), 'KEY');
    await userEvent.click(within(prowlarrForm).getByRole('button', { name: 'Test' }));
    expect(await within(prowlarrForm).findByText('Test failed: API key rejected.')).toBeTruthy();
  });

  it('lists the indexers of a connected Prowlarr as text, and counts those with a ratio', async () => {
    const { prowlarrForm } = await renderIntegrations([prowlarr], { [INDEXERS]: { body: indexers } });
    expect(await within(prowlarrForm).findByText('Tracker <b>A</b>')).toBeTruthy();
    expect(prowlarrForm.querySelector('b')).toBeNull();
    expect(prowlarrForm.textContent).toMatch(/3 indexers, including 2 with a ratio to watch/);
    expect(prowlarrForm.textContent).toMatch(/Torrent · Semi-private/);
  });

  it('has empty and error states for the indexers, and retries', async () => {
    let calls = 0;
    const { prowlarrForm } = await renderIntegrations([prowlarr], {
      [INDEXERS]: () => (++calls === 1 ? { body: { status: 'error', indexers: [], error: 'Service injoignable' } } : { body: { status: 'ok', indexers: [], error: null } }),
    });
    expect((await within(prowlarrForm).findByRole('alert')).textContent).toMatch(/Prowlarr did not return its list: Service injoignable\./);
    await userEvent.click(within(prowlarrForm).getByRole('button', { name: 'Try again' }));
    expect(await within(prowlarrForm).findByText(/is not listing any indexers/)).toBeTruthy();
  });

  it('does not read the indexers of a Prowlarr that is switched off', async () => {
    const { fetchMock, prowlarrForm } = await renderIntegrations([{ ...prowlarr, enabled: false }]);
    expect(within(prowlarrForm).queryByText('Indexers seen by Prowlarr')).toBeNull();
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('indexers'))).toBe(false);
  });

  it('keeps Radarr and Sonarr usable when the integrations cannot be read', async () => {
    mockFetch({ 'GET /api/connections': { body: [radarr] }, 'GET /api/integrations': { status: 500, body: apiError('INTERNAL', 'Une erreur interne est survenue.') } });
    render(<Settings onSignedOut={() => {}} />);
    expect(await screen.findByRole('region', { name: 'Radarr' })).toBeTruthy();
    expect((await screen.findByRole('alert')).textContent).toMatch(/erreur interne/i);
  });
});