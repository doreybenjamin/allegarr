import type { ApiErrorBody } from '../shared/types.js';
import { navigate } from './router.js';

/** A failed API call. The message is safe to show. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly field?: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiInit {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Sent as JSON. */
  body?: unknown;
  signal?: AbortSignal;
}

const LOGIN_PATH = '/api/auth/login';

function toApiError(status: number, payload: unknown): ApiError {
  const error = (payload as Partial<ApiErrorBody> | null)?.error;
  if (error && typeof error.code === 'string' && typeof error.message === 'string') {
    return new ApiError(status, error.code, error.message, error.field, error.retryAfterSeconds);
  }
  return new ApiError(status, 'HTTP_ERROR', 'The server responded unexpectedly. Try again in a moment.');
}

/**
 * Calls the Allegarr API with the session cookie. Response bodies are never logged. A 401 sends the user to the login
 * page, except for the login request itself, whose 401 is just a refusal.
 */
export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  const headers = new Headers({ Accept: 'application/json' });
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');

  let response: Response;
  try {
    response = await fetch(path, {
      method: init.method ?? 'GET',
      headers,
      credentials: 'same-origin',
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK', 'Could not reach the Allegarr server. Check that it is running and try again.');
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // Not JSON: handled below.
  }

  if (!response.ok) {
    if (response.status === 401 && path !== LOGIN_PATH) navigate('/connexion');
    throw toApiError(response.status, payload);
  }
  if (payload === null) throw toApiError(response.status, null);
  return payload as T;
}
