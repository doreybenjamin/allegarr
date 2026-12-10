import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { SessionView } from '../../../src/shared/types.js';
import { Settings } from '../../../src/web/pages/Settings.js';
import { apiError, mockFetch } from '../helpers.js';
import { me } from './fixtures.js';

const sessions: SessionView[] = [
  { id: 1, createdAt: '2026-11-05T08:00:00.000Z', lastSeenAt: '2026-11-06T09:00:00.000Z', ip: '192.168.1.10', userAgent: 'Firefox 140', current: true },
  { id: 2, createdAt: '2026-11-01T08:00:00.000Z', lastSeenAt: '2026-11-02T09:00:00.000Z', ip: '10.0.0.7', userAgent: 'Safari <b>mobile</b>', current: false },
];

const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

async function openAccount(extra: Parameters<typeof mockFetch>[0] = {}, onSignedOut = vi.fn()) {
  const fetchMock = mockFetch({
    'GET /api/connections': { body: [] },
    'GET /api/auth/me': { body: me },
    'GET /api/auth/sessions': { body: { sessions } },
    ...extra,
  });
  render(<Settings onSignedOut={onSignedOut} />);
  await userEvent.click(await screen.findByRole('tab', { name: /account and security/i }));
  await screen.findByRole('heading', { name: 'Sessions' });
  return { fetchMock, onSignedOut };
}

describe('Settings account and security', () => {
  describe('password', () => {
    async function fill(current = 'old password 123', next = 'brand new password', confirm = next) {
      await userEvent.type(screen.getByLabelText(/^current password/i), current);
      await userEvent.type(screen.getByLabelText(/^new password/i), next);
      await userEvent.type(screen.getByLabelText(/^confirm new password/i), confirm);
      await userEvent.click(screen.getByRole('button', { name: /change password/i }));
    }

    it('has the right autofill hints and the minimum length', async () => {
      await openAccount();
      expect((screen.getByLabelText(/^current password/i) as HTMLInputElement).autocomplete).toBe('current-password');
      const next = screen.getByLabelText(/^new password/i) as HTMLInputElement;
      expect(next.autocomplete).toBe('new-password');
      expect(next.minLength).toBe(12);
    });

    it('does not send two passwords that differ', async () => {
      const { fetchMock } = await openAccount();
      await fill('old password 123', 'brand new password', 'brand new passwore');
      expect((await screen.findByText(/do not match/i)).getAttribute('role')).toBe('alert');
      expect(fetchMock.mock.calls.some((c) => c[0] === '/api/auth/password')).toBe(false);
    });

    it('goes back to the login page with an explanation once changed', async () => {
      const { fetchMock, onSignedOut } = await openAccount({ 'POST /api/auth/password': { body: { ok: true } } });
      await fill();
      await waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
      expect(onSignedOut.mock.calls[0]![0]).toMatch(/sessions.*closed/i);
      const call = fetchMock.mock.calls.find((c) => c[0] === '/api/auth/password')!;
      expect(bodyOf(call)).toEqual({ current: 'old password 123', next: 'brand new password' });
    });

    it('shows a refused current password on its field and a refused new one on its own', async () => {
      await openAccount({ 'POST /api/auth/password': { status: 403, body: apiError('INVALID_PASSWORD', 'Mot de passe incorrect ou trop de tentatives.') } });
      await fill();
      const current = screen.getByLabelText(/^current password/i);
      await waitFor(() => expect(current.getAttribute('aria-invalid')).toBe('true'));
      expect(screen.getByRole('alert').textContent).toMatch(/incorrect/i);
      expect((current as HTMLInputElement).value).toBe('');
    });

    it('shows the policy error on the new password', async () => {
      await openAccount({
        'POST /api/auth/password': { status: 400, body: apiError('VALIDATION', 'New password must be 12 to 1024 characters.', { field: 'next' }) },
      });
      await fill();
      const next = screen.getByLabelText(/^new password/i);
      await waitFor(() => expect(next.getAttribute('aria-invalid')).toBe('true'));
    });
  });

  describe('sessions', () => {
    it('lists the sessions and marks the current one', async () => {
      await openAccount();
      const items = screen.getAllByRole('listitem').filter((li) => li.textContent?.includes('Firefox') || li.textContent?.includes('Safari'));
      expect(items).toHaveLength(2);
      expect(items[0]!.textContent).toMatch(/this session/i);
      expect(items[0]!.textContent).toMatch(/192\.168\.1\.10/);
      expect(items[1]!.textContent).not.toMatch(/this session/i);
      expect(within(items[0]!).queryByRole('button')).toBeNull();
    });

    it('shows a user agent as text, not as HTML', async () => {
      await openAccount();
      expect(screen.getByText('Safari <b>mobile</b>')).toBeTruthy();
      expect(document.querySelector('b')).toBeNull();
    });

    it('revokes one session and refreshes the list', async () => {
      let list = sessions;
      const { fetchMock } = await openAccount({
        'GET /api/auth/sessions': () => ({ body: { sessions: list } }),
        'DELETE /api/auth/sessions/2': () => {
          list = [sessions[0]!];
          return { body: { ok: true } };
        },
      });
      await userEvent.click(screen.getByRole('button', { name: /close session/i }));
      await waitFor(() => expect(screen.queryByText(/Safari/)).toBeNull());
      expect(fetchMock.mock.calls.some((c) => c[0] === '/api/auth/sessions/2' && (c[1] as RequestInit).method === 'DELETE')).toBe(true);
    });

    it('revokes all of them and leaves for the login page', async () => {
      const { fetchMock, onSignedOut } = await openAccount({ 'DELETE /api/auth/sessions': { body: { ok: true } } });
      await userEvent.click(screen.getByRole('button', { name: /close all sessions/i }));
      await waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
      expect(fetchMock.mock.calls.some((c) => c[0] === '/api/auth/sessions' && (c[1] as RequestInit).method === 'DELETE')).toBe(true);
    });

    it('has an error state with a retry', async () => {
      await openAccount({ 'GET /api/auth/sessions': { status: 500, body: apiError('INTERNAL', 'Une erreur interne est survenue.') } });
      expect(within(screen.getByRole('region', { name: 'Sessions' })).getByRole('alert')).toBeTruthy();
      expect(within(screen.getByRole('region', { name: 'Sessions' })).getByRole('button', { name: /try again|réessayer/i })).toBeTruthy();
    });
  });

  describe('two-factor authentication', () => {
    const enrollment = {
      uri: 'otpauth://totp/Allegarr:ben?secret=JBSWY3DPEHPK3PXP&issuer=Allegarr',
      secret: 'JBSWY3DPEHPK3PXP',
      recoveryCodes: ['aaaa-1111', 'bbbb-2222'],
    };

    it('asks for the password, then shows the uri, the secret and the recovery codes once', async () => {
      let enabled = false;
      const { fetchMock } = await openAccount({
        'GET /api/auth/me': () => ({ body: { ...me, totpEnabled: enabled } }),
        'POST /api/auth/totp/begin': { body: enrollment },
        'POST /api/auth/totp/confirm': () => {
          enabled = true;
          return { body: { ok: true } };
        },
      });
      const section = screen.getByRole('region', { name: 'Two-factor authentication' });
      await userEvent.click(within(section).getByRole('button', { name: /enable two-factor authentication/i }));
      await userEvent.type(within(section).getByLabelText(/your password/i), 'my account password');
      await userEvent.click(within(section).getByRole('button', { name: 'Continue' }));

      expect(await within(section).findByText(enrollment.uri)).toBeTruthy();
      expect(within(section).getByText(enrollment.secret)).toBeTruthy();
      expect(within(section).getByText('aaaa-1111')).toBeTruthy();
      expect(within(section).getByText('bbbb-2222')).toBeTruthy();
      expect(section.textContent).toMatch(/will not be shown again/i);
      expect(within(section).getByRole('button', { name: /copy address/i })).toBeTruthy();
      const begin = fetchMock.mock.calls.find((c) => c[0] === '/api/auth/totp/begin')!;
      expect(bodyOf(begin)).toEqual({ confirmPassword: 'my account password' });
      expect((within(section).queryByLabelText(/your password/i) as HTMLInputElement | null)?.value ?? '').toBe('');

      await userEvent.type(within(section).getByLabelText(/6-digit code/i), '123456');
      await userEvent.click(within(section).getByRole('button', { name: 'Enable' }));
      expect(await within(section).findByText(/is enabled/i)).toBeTruthy();
      expect(bodyOf(fetchMock.mock.calls.find((c) => c[0] === '/api/auth/totp/confirm')!)).toEqual({ code: '123456' });
      expect(document.body.textContent).not.toContain('aaaa-1111');
      expect(document.body.textContent).not.toContain('JBSWY3DPEHPK3PXP');
    });

    it('shows a wrong password on its field', async () => {
      await openAccount({ 'POST /api/auth/totp/begin': { status: 403, body: apiError('INVALID_PASSWORD', 'Mot de passe incorrect ou trop de tentatives.') } });
      const section = screen.getByRole('region', { name: 'Two-factor authentication' });
      await userEvent.click(within(section).getByRole('button', { name: /enable two-factor authentication/i }));
      await userEvent.type(within(section).getByLabelText(/your password/i), 'nope');
      await userEvent.click(within(section).getByRole('button', { name: 'Continue' }));
      expect((await within(section).findByRole('alert')).textContent).toMatch(/incorrect/i);
      expect(within(section).queryByText(/otpauth/)).toBeNull();
    });

    it('shows an invalid code', async () => {
      await openAccount({
        'POST /api/auth/totp/begin': { body: enrollment },
        'POST /api/auth/totp/confirm': { status: 400, body: apiError('INVALID_CODE', 'Code invalide, ou aucune activation en cours.') },
      });
      const section = screen.getByRole('region', { name: 'Two-factor authentication' });
      await userEvent.click(within(section).getByRole('button', { name: /enable two-factor authentication/i }));
      await userEvent.type(within(section).getByLabelText(/your password/i), 'pw');
      await userEvent.click(within(section).getByRole('button', { name: 'Continue' }));
      await userEvent.type(await within(section).findByLabelText(/6-digit code/i), '000000');
      await userEvent.click(within(section).getByRole('button', { name: 'Enable' }));
      expect((await within(section).findByRole('alert')).textContent).toMatch(/code invalide/i);
      // The user can try again: the codes are still on screen.
      expect(within(section).getByText('aaaa-1111')).toBeTruthy();
    });

    it('disables it with the password and a code', async () => {
      let enabled = true;
      const { fetchMock } = await openAccount({
        'GET /api/auth/me': () => ({ body: { ...me, totpEnabled: enabled } }),
        'POST /api/auth/totp/disable': () => {
          enabled = false;
          return { body: { ok: true } };
        },
      });
      const section = screen.getByRole('region', { name: 'Two-factor authentication' });
      expect(await within(section).findByText(/is enabled/i)).toBeTruthy();
      await userEvent.type(within(section).getByLabelText(/your password/i), 'my account password');
      await userEvent.type(within(section).getByLabelText(/6-digit code/i), ' 123456 ');
      await userEvent.click(within(section).getByRole('button', { name: /disable two-factor/i }));
      expect(await within(section).findByRole('button', { name: /enable two-factor authentication/i })).toBeTruthy();
      expect(bodyOf(fetchMock.mock.calls.find((c) => c[0] === '/api/auth/totp/disable')!)).toEqual({ password: 'my account password', code: '123456' });
    });

    it('says when the code is wrong, beside the code field, and keeps the second factor on', async () => {
      await openAccount({
        'GET /api/auth/me': () => ({ body: { ...me, totpEnabled: true } }),
        'POST /api/auth/totp/disable': () => ({ status: 403, body: { error: { code: 'INVALID_CODE', message: 'Code invalide ou trop de tentatives.' } } }),
      });
      const section = screen.getByRole('region', { name: 'Two-factor authentication' });
      await userEvent.type(await within(section).findByLabelText(/your password/i), 'my account password');
      const codeField = within(section).getByLabelText(/6-digit code/i);
      await userEvent.type(codeField, '000000');
      await userEvent.click(within(section).getByRole('button', { name: /disable two-factor/i }));
      expect((await within(section).findByRole('alert')).textContent).toMatch(/code invalide/i);
      expect(codeField.getAttribute('aria-invalid')).toBe('true');
      expect(within(section).getByText(/is enabled/i)).toBeTruthy();
    });
  });
});
