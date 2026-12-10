import { ArrError, readText, SMALL_RESPONSE_BYTES, unexpectedResponse } from '../arr/http.js';
import { cachedRead, cacheScope, LIBRARY_READ_TTL_MS, LIBRARY_STALE_MS, mapPool, secretFingerprint } from '../library/read-cache.js';
import { hasAnyId, parseMediaIds, type MediaIds } from '../library/media-ids.js';

// Trakt API v2: https://api.trakt.tv with trakt-api-key, trakt-api-version: 2, Bearer token for sync.
// Device flow: https://developer.trakt.tv/docs/authentication-oauth (auth.trakt.tv).

export const TRAKT_API = 'https://api.trakt.tv';
export const TRAKT_AUTH = 'https://auth.trakt.tv';
const TRAKT_PAGE_CONCURRENCY = 3;
const TRAKT_MAX_PAGES = 100;

export interface TraktDeviceCodes {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  interval: number;
}

export interface TraktTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
}

export interface TraktRating {
  ids: MediaIds;
  rating: number;
  type: 'movie' | 'show';
}

/** Personal /sync/ratings item only: rated_at plus an integer 1–10. Community movie.rating, votes and ids.trakt do not count. */
function personalRating(raw: unknown, type: 'movies' | 'shows'): TraktRating | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.rated_at !== 'string' || !row.rated_at.trim()) return null;
  const rating = Number(row.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 10) return null;
  const media = type === 'movies' ? row.movie : row.show;
  if (!media || typeof media !== 'object') return null;
  const ids = parseMediaIds({ ids: (media as { ids?: unknown }).ids });
  if (!hasAnyId(ids)) return null;
  return { type: type === 'movies' ? 'movie' : 'show', rating, ids };
}

const headers = (clientId: string, token?: string): Headers => {
  const h = new Headers({
    'Content-Type': 'application/json',
    'trakt-api-key': clientId,
    'trakt-api-version': '2',
    Accept: 'application/json',
    'User-Agent': 'Allegarr/1.0',
  });
  if (token) h.set('Authorization', `Bearer ${token}`);
  return h;
};

async function traktFetch(url: string, init: RequestInit, fetchImpl: typeof fetch = fetch, maxBytes = SMALL_RESPONSE_BYTES): Promise<{ status: number; body: unknown; headers: Headers }> {
  const timeout = AbortSignal.timeout(30_000);
  let response: Response;
  try {
    response = await fetchImpl(url, { ...init, redirect: 'manual', signal: timeout });
  } catch (e) {
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new ArrError('timeout', 'Request timed out');
    throw new ArrError('unreachable', 'Unreachable');
  }
  let text: string;
  try {
    text = await readText(response, maxBytes);
  } catch (e) {
    if (e instanceof ArrError) throw e;
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new ArrError('timeout', 'Request timed out');
    throw unexpectedResponse(response.status);
  }
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      if (response.status >= 200 && response.status < 300) throw unexpectedResponse(response.status);
    }
  }
  return { status: response.status, body, headers: response.headers };
}

export function createTraktClient(clientId: string, clientSecret: string, fetchImpl?: typeof fetch) {
  const scope = cacheScope(fetchImpl);
  return {
    async testClient(): Promise<string | null> {
      const { status } = await traktFetch(`${TRAKT_API}/movies/trending?limit=1`, { method: 'GET', headers: headers(clientId) }, fetchImpl);
      if (status === 401 || status === 403) throw new ArrError('unauthorized', 'Trakt client rejected', status);
      if (status < 200 || status >= 300) throw new ArrError('http', `Unexpected response (HTTP ${status})`, status);
      return '2';
    },

    async startDevice(): Promise<TraktDeviceCodes> {
      const { status, body } = await traktFetch(
        `${TRAKT_AUTH}/oauth/device/code`,
        { method: 'POST', headers: headers(clientId), body: JSON.stringify({ client_id: clientId }) },
        fetchImpl,
      );
      if (status < 200 || status >= 300 || !body || typeof body !== 'object') throw new ArrError('http', 'Unable to start Trakt connection', status);
      const data = body as Record<string, unknown>;
      const deviceCode = String(data.device_code ?? '');
      const userCode = String(data.user_code ?? '');
      const verificationUrl = String(data.verification_url ?? '');
      const expiresIn = Number(data.expires_in);
      const interval = Number(data.interval);
      if (!deviceCode || !userCode || !verificationUrl) throw new ArrError('http', 'Unexpected response');
      return { deviceCode, userCode, verificationUrl, expiresIn: Number.isFinite(expiresIn) ? expiresIn : 600, interval: Number.isFinite(interval) && interval > 0 ? interval : 5 };
    },

    async pollDevice(deviceCode: string): Promise<TraktTokens | 'pending' | 'expired'> {
      const { status, body } = await traktFetch(
        `${TRAKT_AUTH}/oauth/device/token`,
        { method: 'POST', headers: headers(clientId), body: JSON.stringify({ code: deviceCode, client_id: clientId, client_secret: clientSecret }) },
        fetchImpl,
      );
      if (status === 200 && body && typeof body === 'object') {
        const data = body as Record<string, unknown>;
        const accessToken = String(data.access_token ?? '');
        const refreshToken = String(data.refresh_token ?? '');
        const expiresIn = Number(data.expires_in);
        if (!accessToken || !refreshToken) throw new ArrError('http', 'Unexpected response');
        return { accessToken, refreshToken, expiresAt: new Date(Date.now() + (Number.isFinite(expiresIn) ? expiresIn : 7 * 86400) * 1000).toISOString() };
      }
      const error = body && typeof body === 'object' ? String((body as { error?: unknown }).error ?? '') : '';
      if (status === 400 && (error === 'authorization_pending' || error === 'slow_down')) return 'pending';
      if (status === 400 && (error === 'expired_token' || error === 'access_denied')) return 'expired';
      if (status === 404) return 'pending';
      throw new ArrError('http', 'Trakt connection rejected', status);
    },

    async refresh(refreshToken: string): Promise<TraktTokens> {
      const { status, body } = await traktFetch(
        `${TRAKT_AUTH}/oauth/token`,
        {
          method: 'POST',
          headers: headers(clientId),
          body: JSON.stringify({ refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret, grant_type: 'refresh_token' }),
        },
        fetchImpl,
      );
      if (status !== 200 || !body || typeof body !== 'object') throw new ArrError('unauthorized', 'Trakt session expired', status);
      const data = body as Record<string, unknown>;
      const accessToken = String(data.access_token ?? '');
      const nextRefresh = String(data.refresh_token ?? refreshToken);
      const expiresIn = Number(data.expires_in);
      if (!accessToken) throw new ArrError('unauthorized', 'Trakt session expired', status);
      return { accessToken, refreshToken: nextRefresh, expiresAt: new Date(Date.now() + (Number.isFinite(expiresIn) ? expiresIn : 7 * 86400) * 1000).toISOString() };
    },

    async ratings(accessToken: string): Promise<TraktRating[]> {
      return cachedRead(scope, `trakt:ratings:${secretFingerprint(accessToken)}`, LIBRARY_READ_TTL_MS, async () => {
        const readPage = async (type: 'movies' | 'shows', page: number): Promise<{ items: TraktRating[]; pages: number; empty: boolean }> => {
          const { status, body, headers: resHeaders } = await traktFetch(
            `${TRAKT_API}/sync/ratings/${type}?page=${page}&limit=100`,
            { method: 'GET', headers: headers(clientId, accessToken) },
            fetchImpl,
            4 * 1024 * 1024,
          );
          if (status === 401) throw new ArrError('unauthorized', 'Trakt session expired', status);
          if (status < 200 || status >= 300) throw new ArrError('http', `Unexpected response (HTTP ${status})`, status);
          if (!Array.isArray(body)) throw unexpectedResponse(status);
          const items: TraktRating[] = [];
          for (const raw of body) {
            const item = personalRating(raw, type);
            if (item) items.push(item);
          }
          const pages = Number(resHeaders.get('X-Pagination-Page-Count') ?? 1);
          return { items, pages: Number.isFinite(pages) && pages > 0 ? pages : 1, empty: body.length === 0 };
        };
        // Films and series are read side by side; once the first page gives the page count, the rest follow a few at a time.
        const readType = async (type: 'movies' | 'shows'): Promise<TraktRating[]> => {
          const first = await readPage(type, 1);
          if (first.empty || first.pages <= 1) return first.items;
          const rest = await mapPool(
            Array.from({ length: Math.min(first.pages, TRAKT_MAX_PAGES) - 1 }, (_, i) => i + 2),
            TRAKT_PAGE_CONCURRENCY,
            async (page) => (await readPage(type, page)).items,
          );
          return [first.items, ...rest].flat();
        };
        const [movies, shows] = await Promise.all([readType('movies'), readType('shows')]);
        return [...movies, ...shows];
      }, Date.now, LIBRARY_STALE_MS);
    },
  };
}
