import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ConnectionForm } from '../../../src/web/pages/settings/ConnectionForm.js';
import { mockFetch } from '../helpers.js';
import { radarr } from './fixtures.js';

describe('the address the browser uses', () => {
  it('is saved with the connection, without asking for the key again', async () => {
    const fn = mockFetch({ 'PUT /api/connections/radarr': { body: { ...radarr, publicUrl: 'https://films.example.net' } } });
    render(<ConnectionForm service="radarr" connection={radarr} onSaved={() => undefined} onTested={() => undefined} />);
    await userEvent.type(screen.getByLabelText('Browser address (optional)'), 'https://films.example.net');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fn).toHaveBeenCalled());
    expect(JSON.parse(String((fn.mock.calls[0]![1] as RequestInit).body))).toEqual({ baseUrl: 'http://radarr:7878', publicUrl: 'https://films.example.net', enabled: true });
  });
});
