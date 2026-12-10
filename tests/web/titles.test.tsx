import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/web/App.js';
import { apiError, mockFetch } from './helpers.js';
import { candidates, me, overview, progress, radarr } from './pages/fixtures.js';

const signedIn = {
  'GET /api/setup/status': { body: { needsSetup: false } },
  'GET /api/auth/me': { body: me },
  'GET /api/connections': { body: [radarr] },
  'GET /api/progress': { body: progress },
  'GET /api/overview': { body: overview },
  'GET /api/candidates?limit=1': { body: candidates() },
  'GET /api/candidates?limit=8': { body: candidates() },
  'GET /api/candidates?limit=25&offset=0': { body: candidates() },
  'GET /api/replacements?limit=200': { body: [] },
};

describe('document title and landmark name', () => {
  it('names each connected page after its h1', async () => {
    mockFetch(signedIn);
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'Overview' }, { timeout: 4000 });
    await waitFor(() => expect(document.title).toBe('Overview · Allegarr'), { timeout: 4000 });
    await userEvent.click(screen.getByRole('link', { name: /^replacements/i }));
    await waitFor(() => expect(document.title).toBe('Replacements · Allegarr'), { timeout: 4000 });
    await userEvent.click(screen.getByRole('link', { name: /activity/i }));
    await waitFor(() => expect(document.title).toBe('Activity · Allegarr'), { timeout: 4000 });
    await userEvent.click(screen.getByRole('link', { name: /settings/i }));
    await waitFor(() => expect(document.title).toBe('Settings · Allegarr'), { timeout: 4000 });
  });

  it('moves the focus to a main landmark that carries the page name after a route change', async () => {
    mockFetch(signedIn);
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'Overview' });
    await userEvent.click(screen.getByRole('link', { name: /^replacements/i }));
    const main = await screen.findByRole('main', { name: 'Replacements' });
    await waitFor(() => expect(document.activeElement).toBe(main));
  });

  it('keeps every page h1 focusable by script and unique', async () => {
    mockFetch(signedIn);
    render(<App />);
    for (const [link, name] of [
      [/overview/i, 'Overview'],
      [/^replacements/i, 'Replacements'],
      [/activity/i, 'Activity'],
      [/settings/i, 'Settings'],
    ] as const) {
      await userEvent.click(await screen.findByRole('link', { name: link }));
      const h1 = await screen.findByRole('heading', { level: 1, name });
      expect(h1.getAttribute('tabindex')).toBe('-1');
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    }
  });

  it('titles the login and the first setup pages, and names their landmark', async () => {
    mockFetch({ 'GET /api/setup/status': { body: { needsSetup: false } }, 'GET /api/auth/me': { status: 401, body: apiError('UNAUTHENTICATED', 'Sign-in required.') } });
    const { unmount } = render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'Sign in' });
    expect(document.title).toBe('Sign in · Allegarr');
    expect(screen.getByRole('main', { name: 'Sign in' })).toBeTruthy();
    unmount();
    mockFetch({ 'GET /api/setup/status': { body: { needsSetup: true } } });
    const { unmount: unmountSetup } = render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'Create your administrator account' });
    expect(document.title).toBe('Create your administrator account · Allegarr');
    unmountSetup();
  });

  it('titles the unreachable page', async () => {
    mockFetch({ 'GET /api/setup/status': { status: 500, body: apiError('INTERNAL', 'An internal error occurred.') } });
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'Allegarr is unreachable' });
    await waitFor(() => expect(document.title).toBe('Allegarr is unreachable'));
  });
});
