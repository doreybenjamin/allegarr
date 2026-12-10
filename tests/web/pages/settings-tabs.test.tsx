import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Settings } from '../../../src/web/pages/Settings.js';
import { mockFetch } from '../helpers.js';
import { me, settings } from './fixtures.js';

describe('Settings tabs', () => {
  it('shows five tabs, connections first, and moves between them with the arrow keys', async () => {
    mockFetch({
      'GET /api/connections': { body: [] },
      'GET /api/integrations': { body: [] },
      'GET /api/trackers': { body: [] },
      'GET /api/settings': { body: settings },
      'GET /api/auth/me': { body: me },
      'GET /api/auth/sessions': { body: { sessions: [] } },
    });
    render(<Settings onSignedOut={() => {}} />);
    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Connections', 'Trackers', 'Scan and selection', 'Completion', 'Account and security']);
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(tabs[0]!.id);

    tabs[0]!.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabs[1]!.getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByText('No trackers')).toBeTruthy();

    await userEvent.keyboard('{ArrowRight}');
    expect(await screen.findByLabelText(/minimum gain/i)).toBeTruthy();

    await userEvent.keyboard('{End}');
    expect(document.activeElement).toBe(tabs[4]);
    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(tabs[0]);
  });
});