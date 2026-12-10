import { describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../../src/web/api.js';
import { apiError, mockFetch } from './helpers.js';

describe('api', () => {
  it('sends same-origin credentials and a JSON body, and returns the parsed response', async () => {
    const fetchMock = mockFetch({ 'POST /api/thing': { body: { ok: true } } });
    const result = await api<{ ok: boolean }>('/api/thing', { method: 'POST', body: { a: 1 } });
    expect(result).toEqual({ ok: true });
    const init = fetchMock.mock.calls[0]![1]!;
    expect(init.credentials).toBe('same-origin');
    expect(init.body).toBe('{"a":1}');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
  });

  it('throws an ApiError carrying code, message, field and retry delay', async () => {
    mockFetch({ 'POST /api/x': { status: 400, body: apiError('VALIDATION', 'Invalid value.', { field: 'password', retryAfterSeconds: 7 }) } });
    const error = await api('/api/x', { method: 'POST', body: {} }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, code: 'VALIDATION', message: 'Invalid value.', field: 'password', retryAfterSeconds: 7 });
  });

  it('goes to the login page on a 401', async () => {
    mockFetch({ 'GET /api/settings': { status: 401, body: apiError('UNAUTHENTICATED', 'Sign-in required.') } });
    window.history.replaceState(null, '', '/reglages');
    await expect(api('/api/settings')).rejects.toBeInstanceOf(ApiError);
    expect(window.location.pathname).toBe('/connexion');
  });

  it('does not redirect on a 401 from the login request itself', async () => {
    mockFetch({ 'POST /api/auth/login': { status: 401, body: apiError('INVALID_CREDENTIALS', 'Invalid credentials.') } });
    window.history.replaceState(null, '', '/connexion');
    const pushState = vi.spyOn(window.history, 'pushState');
    await expect(api('/api/auth/login', { method: 'POST', body: {} })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(pushState).not.toHaveBeenCalled();
  });

  it('turns a non-JSON failure into an ApiError', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502 })));
    await expect(api('/api/x')).rejects.toMatchObject({ status: 502, code: 'HTTP_ERROR', message: expect.stringMatching(/responded unexpectedly/i) });
  });

  it('turns a network failure into an ApiError', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    await expect(api('/api/x')).rejects.toMatchObject({ status: 0, code: 'NETWORK', message: expect.stringMatching(/could not reach/i) });
  });

  it('never writes to web storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    mockFetch({ 'GET /api/x': { body: {} } });
    await api('/api/x');
    expect(setItem).not.toHaveBeenCalled();
  });
});
