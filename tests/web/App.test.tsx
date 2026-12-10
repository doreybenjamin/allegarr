import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/web/App.js';
import { apiError, mockFetch } from './helpers.js';
import { overview, progress } from './pages/fixtures.js';

const me = { username: 'ben', totpEnabled: false, sessionId: 1 };
const connected = [{ service: 'radarr', baseUrl: 'http://radarr:7878', enabled: true, hasApiKey: true, lastTestedAt: null, lastTestOk: null, lastTestError: null, version: null }];

describe('App boot', () => {
  it('goes to the first setup when the account does not exist', async () => {
    mockFetch({ 'GET /api/setup/status': { body: { needsSetup: true } } });
    render(<App />);
    expect(await screen.findByRole('heading', { name: /create your administrator account/i })).toBeTruthy();
    expect(window.location.pathname).toBe('/configuration');
  });

  it('goes to the login page without a session', async () => {
    mockFetch({
      'GET /api/setup/status': { body: { needsSetup: false } },
      'GET /api/auth/me': { status: 401, body: apiError('UNAUTHENTICATED', 'Sign-in required.') },
    });
    render(<App />);
    expect(await screen.findByRole('heading', { name: /sign in/i })).toBeTruthy();
    expect(window.location.pathname).toBe('/connexion');
  });

  it('shows the shell with the current page marked', async () => {
    mockFetch({ 'GET /api/setup/status': { body: { needsSetup: false } }, 'GET /api/auth/me': { body: me }, 'GET /api/connections': { body: connected } });
    window.history.replaceState(null, '', '/journal');
    render(<App />);
    const current = await screen.findByRole('link', { name: /^log$/i });
    expect(current.getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: /overview/i }).getAttribute('aria-current')).toBeNull();
    expect(screen.getByRole('link', { name: /skip to content/i })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: /^log$/i })).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('shows the number of titles to replace in the tabs and the scan in the header', async () => {
    mockFetch({
      'GET /api/setup/status': { body: { needsSetup: false } },
      'GET /api/auth/me': { body: me },
      'GET /api/connections': { body: connected },
      'GET /api/candidates?limit=1': { body: { titles: [], total: overview.candidatesCount } },
      'GET /api/progress': { body: progress },
    });
    render(<App />);
    expect(await within(await screen.findByRole('navigation', { name: /main/i })).findByText('41')).toBeTruthy();
    expect(screen.getByRole('link', { name: /41 possible replacements/ }).getAttribute('href')).toBe('/remplacements');
    // The scan is one line of the header, linking to Activity where it is driven.
    expect((await screen.findByRole('link', { name: /scan/i })).getAttribute('href')).toBe('/activite');
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('moves a signed-in user away from the login page', async () => {
    mockFetch({ 'GET /api/setup/status': { body: { needsSetup: false } }, 'GET /api/auth/me': { body: me }, 'GET /api/connections': { body: connected } });
    window.history.replaceState(null, '', '/connexion');
    render(<App />);
    await screen.findByRole('navigation', { name: /main/i });
    expect(window.location.pathname).toBe('/');
  });

  it('navigates without reloading and logs out', async () => {
    const fetchMock = mockFetch({
      'GET /api/setup/status': { body: { needsSetup: false } },
      'GET /api/auth/me': { body: me },
      'GET /api/connections': { body: connected },
      'POST /api/auth/logout': { body: { ok: true } },
    });
    render(<App />);
    await userEvent.click(await screen.findByRole('link', { name: /replacements/i }));
    expect(window.location.pathname).toBe('/remplacements');
    expect(screen.getByRole('heading', { level: 1, name: /replacements/i })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /sign out/i }));
    await waitFor(() => expect(window.location.pathname).toBe('/connexion'));
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({ method: 'POST' }));
    expect(await screen.findByRole('heading', { name: /sign in/i })).toBeTruthy();
  });

  it('sends a signed-in user with no connected service to the settings, with a welcome', async () => {
    mockFetch({ 'GET /api/setup/status': { body: { needsSetup: false } }, 'GET /api/auth/me': { body: me }, 'GET /api/connections': { body: [] } });
    render(<App />);
    expect(await screen.findByText(/Welcome to Allegarr/i)).toBeTruthy();
    expect(window.location.pathname).toBe('/reglages');
    expect(screen.getByRole('tab', { name: 'Connections', selected: true })).toBeTruthy();
  });

  it('leaves the user free to go elsewhere after the redirect', async () => {
    mockFetch({ 'GET /api/setup/status': { body: { needsSetup: false } }, 'GET /api/auth/me': { body: me }, 'GET /api/connections': { body: [] } });
    render(<App />);
    await screen.findByText(/Welcome to Allegarr/i);
    await userEvent.click(screen.getByRole('link', { name: /replacements/i }));
    expect(window.location.pathname).toBe('/remplacements');
    expect(screen.getByRole('heading', { level: 1, name: /replacements/i })).toBeTruthy();
  });

  it('does not redirect when a service is configured', async () => {
    mockFetch({ 'GET /api/setup/status': { body: { needsSetup: false } }, 'GET /api/auth/me': { body: me }, 'GET /api/connections': { body: connected } });
    render(<App />);
    await screen.findByRole('navigation', { name: /main/i });
    expect(window.location.pathname).toBe('/');
  });

  it('does not redirect when the connections cannot be read', async () => {
    mockFetch({
      'GET /api/setup/status': { body: { needsSetup: false } },
      'GET /api/auth/me': { body: me },
      'GET /api/connections': { status: 500, body: apiError('INTERNAL', 'An internal error occurred.') },
    });
    render(<App />);
    await screen.findByRole('navigation', { name: /main/i });
    expect(window.location.pathname).toBe('/');
  });

  it('stays in the shell and says so when the logout fails', async () => {
    mockFetch({
      'GET /api/setup/status': { body: { needsSetup: false } },
      'GET /api/auth/me': { body: me },
      'GET /api/connections': { body: connected },
      'POST /api/auth/logout': { status: 500, body: apiError('INTERNAL', 'An internal error occurred.') },
    });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: /sign out/i }));
    expect(await screen.findByText(/sign-out failed/i)).toBeTruthy();
    expect(screen.getByRole('navigation', { name: /main/i })).toBeTruthy();
    expect(window.location.pathname).toBe('/');
  });

  it('leaves for the login page when the session was already gone at logout', async () => {
    let gone = false;
    mockFetch({
      'GET /api/setup/status': { body: { needsSetup: false } },
      'GET /api/auth/me': () => (gone ? { status: 401, body: apiError('UNAUTHENTICATED', 'Sign-in required.') } : { body: me }),
      'GET /api/connections': { body: connected },
      'POST /api/auth/logout': () => {
        gone = true;
        return { status: 401, body: apiError('UNAUTHENTICATED', 'Sign-in required.') };
      },
    });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: /sign out/i }));
    expect(await screen.findByRole('heading', { name: /sign in/i })).toBeTruthy();
  });

  it('explains on the login page why the user was signed out after a password change', async () => {
    mockFetch({
      'GET /api/setup/status': { body: { needsSetup: false } },
      'GET /api/auth/me': { body: me },
      'GET /api/connections': { body: connected },
      'GET /api/auth/sessions': { body: { sessions: [] } },
      'POST /api/auth/password': { body: { ok: true } },
    });
    window.history.replaceState(null, '', '/reglages');
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: /account and security/i }));
    await userEvent.type(await screen.findByLabelText(/^current password/i), 'old password 123');
    await userEvent.type(screen.getByLabelText(/^new password/i), 'brand new password');
    await userEvent.type(screen.getByLabelText(/^confirm/i), 'brand new password');
    await userEvent.click(screen.getByRole('button', { name: /change password/i }));
    expect(await screen.findByRole('heading', { name: /sign in/i })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/password was changed/i);
    expect(window.location.pathname).toBe('/connexion');
  });

  it('offers a retry when the server cannot be reached', async () => {
    mockFetch({ 'GET /api/setup/status': { status: 500, body: apiError('INTERNAL', 'An internal error occurred.') } });
    render(<App />);
    expect(await screen.findByRole('button', { name: /try again/i })).toBeTruthy();
  });
});
