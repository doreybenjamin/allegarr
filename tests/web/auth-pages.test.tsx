import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Login } from '../../src/web/pages/Login.js';
import { Setup } from '../../src/web/pages/Setup.js';
import { apiError, mockFetch } from './helpers.js';

const fill = async (confirmation = 'correct horse battery') => {
  await userEvent.type(screen.getByLabelText(/^username/i), 'ben');
  await userEvent.type(screen.getByLabelText(/^password/i), 'correct horse battery');
  await userEvent.type(screen.getByLabelText(/^confirm password/i), confirmation);
  await userEvent.click(screen.getByRole('button', { name: /create account/i }));
};

describe('Setup page', () => {
  it('shows the account form directly, with no token and no log instructions', () => {
    render(<Setup onDone={() => {}} />);
    expect(screen.getByRole('heading', { name: /create your administrator account/i })).toBeTruthy();
    expect(screen.queryByText(/jeton/i)).toBeNull();
    expect(screen.queryByText(/logs/i)).toBeNull();
  });

  it('asks for identifiant, password and confirmation with the right autofill hints and the minimum length', () => {
    render(<Setup onDone={() => {}} />);
    const username = screen.getByLabelText(/^username/i) as HTMLInputElement;
    const password = screen.getByLabelText(/^password/i) as HTMLInputElement;
    const confirmation = screen.getByLabelText(/^confirm password/i) as HTMLInputElement;
    expect(username.autocomplete).toBe('username');
    expect(password.autocomplete).toBe('new-password');
    expect(confirmation.autocomplete).toBe('new-password');
    expect(password.type).toBe('password');
    expect(confirmation.type).toBe('password');
    expect(password.minLength).toBe(12);
    expect(screen.getByText(/12 characters minimum/i)).toBeTruthy();
  });

  it('posts the setup and calls onDone, clearing the passwords', async () => {
    const onDone = vi.fn();
    const fetchMock = mockFetch({ 'POST /api/setup': { body: { ok: true } } });
    render(<Setup onDone={onDone} />);
    await fill();
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toEqual({ username: 'ben', password: 'correct horse battery' });
    expect((screen.getByLabelText(/^password/i) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/^confirm password/i) as HTMLInputElement).value).toBe('');
  });

  it('shows a mismatch on the confirmation field and sends nothing', async () => {
    const onDone = vi.fn();
    const fetchMock = mockFetch({ 'POST /api/setup': { body: { ok: true } } });
    render(<Setup onDone={onDone} />);
    await fill('another long password');
    const confirmation = screen.getByLabelText(/^confirm password/i) as HTMLInputElement;
    expect((await screen.findByRole('alert')).textContent).toMatch(/do not match/i);
    expect(confirmation.getAttribute('aria-invalid')).toBe('true');
    expect(confirmation.value).toBe('');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('shows the refusal and empties the passwords', async () => {
    mockFetch({ 'POST /api/setup': { status: 403, body: apiError('SETUP_CLOSED', 'The account already exists.') } });
    render(<Setup onDone={() => {}} />);
    await fill();
    expect((await screen.findByRole('alert')).textContent).toMatch(/already exists/i);
    expect((screen.getByLabelText(/^password/i) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/^confirm password/i) as HTMLInputElement).value).toBe('');
  });
});

describe('Login page', () => {
  it('has username, password and an always-present optional code field with autofill hints', () => {
    render(<Login onDone={() => {}} />);
    expect((screen.getByLabelText(/^username/i) as HTMLInputElement).autocomplete).toBe('username');
    expect((screen.getByLabelText(/^password/i) as HTMLInputElement).autocomplete).toBe('current-password');
    const code = screen.getByLabelText(/two-factor authentication code/i) as HTMLInputElement;
    expect(code.autocomplete).toBe('one-time-code');
    expect(code.required).toBe(false);
    expect(screen.getByText(/optional/i)).toBeTruthy();
  });

  it('omits the code from the request when it is empty', async () => {
    const onDone = vi.fn();
    const fetchMock = mockFetch({ 'POST /api/auth/login': { body: { ok: true } } });
    render(<Login onDone={onDone} />);
    await userEvent.type(screen.getByLabelText(/^username/i), 'ben');
    await userEvent.type(screen.getByLabelText(/^password/i), 'secret');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toEqual({ username: 'ben', password: 'secret' });
  });

  it('shows one generic refusal and empties the password', async () => {
    mockFetch({ 'POST /api/auth/login': { status: 401, body: apiError('INVALID_CREDENTIALS', 'Invalid credentials.') } });
    render(<Login onDone={() => {}} />);
    await userEvent.type(screen.getByLabelText(/^username/i), 'ben');
    await userEvent.type(screen.getByLabelText(/^password/i), 'wrong');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/invalid credentials/i);
    expect((screen.getByLabelText(/^password/i) as HTMLInputElement).value).toBe('');
  });

  it('shows the lock delay on login and disables the button until it has passed', async () => {
    mockFetch({
      'POST /api/auth/login': { status: 401, body: apiError('INVALID_CREDENTIALS', 'Invalid credentials.', { retryAfterSeconds: 30 }) },
    });
    render(<Login onDone={() => {}} />);
    fireEvent.change(screen.getByLabelText(/^username/i), { target: { value: 'ben' } });
    fireEvent.change(screen.getByLabelText(/^password/i), { target: { value: 'wrong' } });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    await act(async () => {
      fireEvent.submit(screen.getByRole('button', { name: /sign in/i }).closest('form')!);
    });
    expect(screen.getByText(/try again in 30 s/i)).toBeTruthy();
    expect((screen.getByRole('button', { name: /sign in/i }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(29_000);
    });
    expect(screen.getByText(/try again in 1 s/i)).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.queryByText(/try again in/i)).toBeNull();
    expect((screen.getByRole('button', { name: /sign in/i }) as HTMLButtonElement).disabled).toBe(false);
  });
});
