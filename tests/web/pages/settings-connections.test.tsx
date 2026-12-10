import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Settings } from '../../../src/web/pages/Settings.js';
import { apiError, mockFetch, isChecked } from '../helpers.js';
import { renderLive } from '../live.js';
import { candidates, overview, progress, radarr, sonarr } from './fixtures.js';

const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

async function renderConnections(list = [radarr, sonarr], extra: Parameters<typeof mockFetch>[0] = {}) {
  const fetchMock = mockFetch({ 'GET /api/connections': { body: list }, 'GET /api/integrations': { body: [] }, ...extra });
  render(<Settings onSignedOut={() => {}} />);
  const region = await screen.findByRole('region', { name: 'Radarr' });
  return { fetchMock, radarrForm: region, sonarrForm: screen.getByRole('region', { name: 'Sonarr' }) };
}

describe('Settings connections in the shell', () => {
  it('reads the connections once, through the read the shell shares, and again after a save', async () => {
    const fetchMock = mockFetch({
      'GET /api/connections': { body: [radarr] },
      'GET /api/integrations': { body: [] },
      'GET /api/progress': { body: progress },
      'GET /api/candidates?limit=1': { body: candidates() },
      'GET /api/overview': { body: overview },
      'PUT /api/connections/radarr': { body: radarr },
    });
    renderLive(<Settings onSignedOut={() => {}} />);
    const form = await screen.findByRole('region', { name: 'Radarr' });
    const reads = () => fetchMock.mock.calls.filter((c) => c[0] === '/api/connections').length;
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => c[0] === '/api/integrations')).toBe(true));
    expect(reads()).toBe(1);

    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    // The scan chip and banner read the same list: they learn of the change at once.
    await waitFor(() => expect(reads()).toBe(2));
  });
});

describe('Settings connections', () => {
  it('keeps an environment connection read-only and masks the key', async () => {
    const { radarrForm } = await renderConnections([{ ...radarr, definedByEnv: true }]);
    expect(radarrForm.textContent).toMatch(/Defined by environment/);
    expect(within(radarrForm).queryByRole('button', { name: 'Save' })).toBeNull();
    expect(within(radarrForm).getByLabelText('API key')).toHaveProperty('disabled', true);
    expect(within(radarrForm).getByLabelText('API key')).toHaveProperty('value', '');
    expect(radarrForm.textContent).not.toContain('super-secret');
  });

  it('opens on the connections tab, with one form per service', async () => {
    const { radarrForm, sonarrForm } = await renderConnections();
    expect(screen.getByRole('tab', { name: 'Connections', selected: true })).toBeTruthy();
    for (const form of [radarrForm, sonarrForm]) {
      expect(within(form).getByLabelText(/^address [(]url/i)).toBeTruthy();
      expect(within(form).getByLabelText(/api key/i)).toBeTruthy();
      expect(within(form).getByRole('checkbox', { name: /^enabled$/i })).toBeTruthy();
      expect(within(form).getByRole('button', { name: 'Test' })).toBeTruthy();
      expect(within(form).getByRole('button', { name: 'Save' })).toBeTruthy();
    }
    expect((within(radarrForm).getByLabelText(/^address [(]url/i) as HTMLInputElement).value).toBe('http://radarr:7878');
    expect(isChecked(within(sonarrForm).getByRole('checkbox', { name: /^enabled$/i }))).toBe(false);
  });

  it('never fills the api key field and shows that a key is saved', async () => {
    const { radarrForm } = await renderConnections([radarr]);
    const key = within(radarrForm).getByLabelText(/api key/i) as HTMLInputElement;
    expect(key.value).toBe('');
    expect(key.type).toBe('password');
    // Browsers ignore "off" on a password field and would offer the login password of Allegarr.
    expect(key.getAttribute('autocomplete')).toBe('new-password');
    expect(radarrForm.textContent).toMatch(/Key saved; leave blank to keep it/);
    expect(radarrForm.textContent).toMatch(/Settings → General → API Key/);
  });

  it('welcomes a user who has not connected anything yet', async () => {
    await renderConnections([]);
    expect(screen.getByText(/connect Radarr or Sonarr/i)).toBeTruthy();
    const key = within(screen.getByRole('region', { name: 'Radarr' })).getByLabelText(/api key/i);
    expect(key.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.queryByText(/Key saved/)).toBeNull();
  });

  it('shows the version, date and result of the last test, or its error', async () => {
    const { radarrForm, sonarrForm } = await renderConnections();
    expect(radarrForm.textContent).toMatch(/Last test/);
    expect(radarrForm.textContent).toMatch(/version 5\.0\.0/i);
    expect(radarrForm.textContent).toMatch(/Nov 5/);
    expect(sonarrForm.textContent).toMatch(/Connection refused/);
  });

  it('has loading and error states, and retries', async () => {
    let calls = 0;
    mockFetch({
      'GET /api/integrations': { body: [] },
      'GET /api/connections': () => (++calls === 1 ? { status: 500, body: apiError('INTERNAL', 'Une erreur interne est survenue.') } : { body: [radarr] }),
    });
    render(<Settings onSignedOut={() => {}} />);
    expect(screen.getByRole('status').textContent).toMatch(/loading/i);
    expect((await screen.findByRole('alert')).textContent).toMatch(/erreur interne/i);
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('region', { name: 'Radarr' })).toBeTruthy();
  });

  it('tests typed values and shows the version', async () => {
    const { fetchMock, radarrForm } = await renderConnections([radarr], {
      'POST /api/connections/radarr/test': { body: { ok: true, version: '5.1.2', error: null } },
    });
    await userEvent.type(within(radarrForm).getByLabelText(/api key/i), 'abc123');
    await userEvent.click(within(radarrForm).getByRole('button', { name: 'Test' }));
    expect((await within(radarrForm).findByText(/version 5\.1\.2/i)).textContent).toMatch(/successful/i);
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/connections/radarr/test')!;
    expect(bodyOf(call)).toEqual({ baseUrl: 'http://radarr:7878', apiKey: 'abc123' });
  });

  it('shows the error of a failed test', async () => {
    const { radarrForm } = await renderConnections([radarr], {
      'POST /api/connections/radarr/test': { body: { ok: false, version: null, error: 'API key rejected' } },
    });
    await userEvent.type(within(radarrForm).getByLabelText(/api key/i), 'abc123');
    await userEvent.click(within(radarrForm).getByRole('button', { name: 'Test' }));
    expect(await within(radarrForm).findByText(/API key rejected/)).toBeTruthy();
  });

  it('tests the saved connection when nothing was typed, then reloads the saved result', async () => {
    let tested = false;
    const { fetchMock, radarrForm } = await renderConnections([radarr], {
      'POST /api/connections/radarr/test': () => {
        tested = true;
        return { body: { ok: true, version: '5.0.0', error: null } };
      },
    });
    await userEvent.click(within(radarrForm).getByRole('button', { name: 'Test' }));
    await waitFor(() => expect(tested).toBe(true));
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/connections/radarr/test')!;
    expect((call[1] as RequestInit).body).toBeUndefined();
    await waitFor(() => expect(fetchMock.mock.calls.filter((c) => c[0] === '/api/connections')).toHaveLength(2));
  });

  it('shows the refusal when a new url is tested without a key', async () => {
    const { fetchMock, radarrForm } = await renderConnections([radarr], {
      'POST /api/connections/radarr/test': { status: 400, body: apiError('API_KEY_REQUIRED', 'The API key is required.') },
    });
    const url = within(radarrForm).getByLabelText(/^address [(]url/i);
    await userEvent.clear(url);
    await userEvent.type(url, 'http://other:7878');
    await userEvent.click(within(radarrForm).getByRole('button', { name: 'Test' }));
    expect((await within(radarrForm).findByRole('alert')).textContent).toMatch(/API key is required/i);
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/connections/radarr/test')!;
    expect(bodyOf(call)).toEqual({ baseUrl: 'http://other:7878' });
  });

  it('saves without asking when the url is unchanged, sending no key if none was typed', async () => {
    const { fetchMock, radarrForm } = await renderConnections([radarr], {
      'PUT /api/connections/radarr': { body: { ...radarr, enabled: false } },
    });
    await userEvent.click(within(radarrForm).getByRole('checkbox', { name: /^enabled$/i }));
    await userEvent.click(within(radarrForm).getByRole('button', { name: 'Save' }));
    expect(await within(radarrForm).findByText(/^saved\./i)).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/connections/radarr')!;
    expect(bodyOf(call)).toEqual({ baseUrl: 'http://radarr:7878', enabled: false });
  });

  it('warns before a url change erases the titles, and saves only once confirmed', async () => {
    const { fetchMock, radarrForm } = await renderConnections([radarr], {
      'PUT /api/connections/radarr': { body: { ...radarr, baseUrl: 'http://other:7878', lastTestedAt: null, lastTestOk: null, version: null } },
    });
    const url = within(radarrForm).getByLabelText(/^address [(]url/i);
    await userEvent.clear(url);
    await userEvent.type(url, 'http://other:7878');
    await userEvent.type(within(radarrForm).getByLabelText(/api key/i), 'newkey');
    await userEvent.click(within(radarrForm).getByRole('button', { name: 'Save' }));

    const warning = await screen.findByRole('alertdialog');
    expect(warning.textContent).toMatch(/cleared/i);
    expect(warning.textContent).toMatch(/api key/i);
    expect(fetchMock.mock.calls.some((c) => c[0] === '/api/connections/radarr')).toBe(false);

    await userEvent.click(within(warning).getByRole('button', { name: /cancel/i }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(fetchMock.mock.calls.some((c) => c[0] === '/api/connections/radarr')).toBe(false);

    await userEvent.click(within(radarrForm).getByRole('button', { name: 'Save' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /change address/i }));
    await within(radarrForm).findByText(/^saved\./i);
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/connections/radarr')!;
    expect(bodyOf(call)).toEqual({ baseUrl: 'http://other:7878', apiKey: 'newkey', enabled: true });
  });

  it('empties the key field after a save and keeps the key out of the page', async () => {
    const { radarrForm } = await renderConnections([radarr], { 'PUT /api/connections/radarr': { body: radarr } });
    const key = within(radarrForm).getByLabelText(/api key/i) as HTMLInputElement;
    await userEvent.type(key, 'super-secret-key-42');
    await userEvent.click(within(radarrForm).getByRole('button', { name: 'Save' }));
    await within(radarrForm).findByText(/^saved\./i);
    expect(key.value).toBe('');
    expect(document.body.innerHTML).not.toContain('super-secret-key-42');
  });

  it('shows that a replacement in progress blocks the change', async () => {
    const { radarrForm } = await renderConnections([radarr], {
      'PUT /api/connections/radarr': {
        status: 409,
        body: apiError('REPLACEMENT_RUNNING', 'A replacement is running: the connection cannot be changed right now.'),
      },
    });
    await userEvent.click(within(radarrForm).getByRole('button', { name: 'Save' }));
    expect((await within(radarrForm).findByRole('alert')).textContent).toMatch(/replacement is running/i);
  });

  it('puts a refused key on the key field', async () => {
    const { radarrForm } = await renderConnections([radarr], {
      'PUT /api/connections/radarr': { status: 400, body: apiError('INVALID_API_KEY', 'The API key contains invalid characters.') },
    });
    await userEvent.type(within(radarrForm).getByLabelText(/api key/i), 'abc');
    await userEvent.click(within(radarrForm).getByRole('button', { name: 'Save' }));
    const key = within(radarrForm).getByLabelText(/api key/i);
    await waitFor(() => expect(key.getAttribute('aria-invalid')).toBe('true'));
    expect(within(radarrForm).getByRole('alert').textContent).toMatch(/invalid characters/);
  });
});
