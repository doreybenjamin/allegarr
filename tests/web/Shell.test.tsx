import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Shell } from '../../src/web/components/Shell.js';
import { mockFetch, styleAttributes } from './helpers.js';
import { overview, progress } from './pages/fixtures.js';

const show = (newerVersion: string | null = null) => {
  mockFetch({ 'GET /api/progress': { body: progress }, 'GET /api/connections': { body: [] }, 'GET /api/overview': { body: { ...overview, newerVersion } } });
  render(
    <Shell username="admin" onLogout={() => {}}>
      <p>Page</p>
    </Shell>,
  );
};

describe('Shell', () => {
  it('gives the version of the application at the foot of the rail', () => {
    show();
    const version = screen.getByText(/^Allegarr v\d+\.\d+\.\d+/);
    expect(version.closest('[data-slot=rail-foot]')).toBeTruthy();
    expect(version.textContent).toBe(`Allegarr v${__APP_VERSION__}`);
  });

  it('marks the version with a "!" when a newer image is published, and says which one', async () => {
    show('9.0.0');
    const mark = await screen.findByRole('img', { name: 'Update available: version 9.0.0' });
    expect(mark.textContent).toContain('!');
    expect(mark.closest('header')).toBeTruthy();
    expect(mark.getAttribute('tabindex')).toBe('0');
    expect(styleAttributes()).toEqual([]);
  });

  it('shows no mark while the application is up to date', async () => {
    show();
    await screen.findByText('recoverable of', { exact: false });
    expect(screen.queryByRole('img', { name: /Update/ })).toBeNull();
  });

  it('has the journal in the main navigation, between the activity and the settings', () => {
    show();
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(expect.arrayContaining(['Activity', 'Log', 'Settings']));
    const labels = links.map((l) => l.textContent);
    expect(labels.indexOf('Log')).toBe(labels.indexOf('Activity') + 1);
    expect(labels.indexOf('Settings')).toBe(labels.indexOf('Log') + 1);
    expect(within(nav).getByRole('link', { name: 'Log' }).getAttribute('href')).toBe('/journal');
  });
});
