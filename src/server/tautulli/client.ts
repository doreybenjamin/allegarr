import { ArrError, readJsonBody, SMALL_RESPONSE_BYTES, unexpectedResponse } from '../arr/http.js';
import { isWatched } from '../library/cleanup-match.js';
import { cachedRead, cacheScope, LIBRARY_READ_TTL_MS, LIBRARY_STALE_MS, mapPool, MEDIA_ID_TTL_MS, secretFingerprint } from '../library/read-cache.js';
import { mergeIds, parseMediaIds, type MediaIds } from '../library/media-ids.js';

// Tautulli API v2: GET /api/v2?cmd=… with X-Api-Key (preferred) or apikey=. Docs: https://docs.tautulli.com/api-reference

export interface TautulliUserRaw {
  user_id?: unknown;
  username?: unknown;
  friendly_name?: unknown;
  is_active?: unknown;
  keep_history?: unknown;
  is_archived?: unknown;
  deleted_user?: unknown;
}

export interface TautulliHistoryItem {
  userId: number;
  media: 'movie' | 'show';
  ids: MediaIds;
  ratingKey: string | null;
}

export interface TautulliClient {
  version(): Promise<string | null>;
  users(): Promise<TautulliUserRaw[]>;
  history(minPercent: number): Promise<TautulliHistoryItem[]>;
}

const HISTORY_PAGE = 1000;
const HISTORY_PAGES = 50;
const HISTORY_CONCURRENCY = 4;
const METADATA_CONCURRENCY = 8;

interface TautulliCfg {
  url: string;
  apiKey: string;
}

const envelope = (body: unknown): unknown => {
  if (!body || typeof body !== 'object' || !('response' in body)) throw unexpectedResponse();
  const response = (body as { response?: { result?: unknown; data?: unknown } }).response;
  if (!response || response.result !== 'success') throw new ArrError('http', 'Unexpected response');
  return response.data;
};

async function tautulliGet(cfg: TautulliCfg, cmd: string, query: Record<string, string | number> = {}, fetchImpl: typeof fetch = fetch, maxBytes = SMALL_RESPONSE_BYTES): Promise<unknown> {
  const params = new URLSearchParams({ cmd });
  for (const [k, v] of Object.entries(query)) params.set(k, String(v));
  const timeout = AbortSignal.timeout(30_000);
  let response: Response;
  try {
    response = await fetchImpl(`${cfg.url}/api/v2?${params}`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'X-Api-Key': cfg.apiKey },
      redirect: 'manual',
      signal: timeout,
    });
  } catch (e) {
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new ArrError('timeout', 'Request timed out');
    throw new ArrError('unreachable', 'Unreachable');
  }
  if (response.status === 401 || response.status === 403) throw new ArrError('unauthorized', 'API key rejected', response.status);
  if (!response.ok) throw new ArrError('http', `Unexpected response (HTTP ${response.status})`, response.status);
  return envelope(await readJsonBody(response, maxBytes));
}

const ratingKeyOf = (v: unknown): string | null => (v == null || v === '' ? null : String(v));

function historyItem(raw: Record<string, unknown>, minPercent: number): TautulliHistoryItem | null {
  if (!isWatched(raw, minPercent)) return null;
  const userId = Number(raw.user_id);
  if (!Number.isInteger(userId) || userId === 0) return null;
  const mediaType = String(raw.media_type ?? '');
  const media: 'movie' | 'show' | null = mediaType === 'movie' ? 'movie' : mediaType === 'episode' ? 'show' : null;
  if (!media) return null;
  const ratingKey = ratingKeyOf(media === 'movie' ? raw.rating_key : raw.grandparent_rating_key);
  return { userId, media, ids: parseMediaIds(raw), ratingKey };
}

function historyPage(data: unknown): { rows: unknown[]; recordsFiltered: number | null } {
  if (!data || typeof data !== 'object') return { rows: [], recordsFiltered: null };
  const box = data as { data?: unknown; recordsFiltered?: unknown };
  const rows = Array.isArray(box.data) ? box.data : [];
  const total = Number(box.recordsFiltered);
  return { rows, recordsFiltered: Number.isFinite(total) && total >= 0 ? total : null };
}

function collectHistory(rows: unknown[], minPercent: number, seen: Set<string>, out: TautulliHistoryItem[]): void {
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const item = historyItem(raw as Record<string, unknown>, minPercent);
    if (!item) continue;
    const key = `${item.userId}:${item.media}:${item.ratingKey ?? JSON.stringify(item.ids)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
}

export function createTautulliClient(cfg: TautulliCfg, fetchImpl?: typeof fetch): TautulliClient {
  const get = (cmd: string, query: Record<string, string | number> = {}, maxBytes?: number) => tautulliGet(cfg, cmd, query, fetchImpl, maxBytes);
  const scope = cacheScope(fetchImpl);
  const fp = secretFingerprint(`${cfg.url}\0${cfg.apiKey}`);
  return {
    async version() {
      const data = await get('get_server_info');
      const version = data && typeof data === 'object' ? (data as { pms_version?: unknown }).pms_version : undefined;
      return typeof version === 'string' && version ? version : null;
    },

    async users() {
      return cachedRead(scope, `tautulli:users:${fp}`, LIBRARY_READ_TTL_MS, async () => {
        const data = await get('get_users');
        return Array.isArray(data) ? (data as TautulliUserRaw[]) : [];
      }, Date.now, LIBRARY_STALE_MS);
    },

    async history(minPercent) {
      return cachedRead(scope, `tautulli:history:${fp}:${minPercent}`, LIBRARY_READ_TTL_MS, async () => {
        const page = (start: number) =>
          get('get_history', { start, length: HISTORY_PAGE, grouping: 1 }, 8 * 1024 * 1024).then(historyPage);
        const first = await page(0);
        const pages: unknown[][] = [first.rows];
        if (first.rows.length >= HISTORY_PAGE) {
          if (first.recordsFiltered != null) {
            const totalPages = Math.min(HISTORY_PAGES, Math.max(1, Math.ceil(first.recordsFiltered / HISTORY_PAGE)));
            if (totalPages > 1) {
              const rest = await mapPool(
                Array.from({ length: totalPages - 1 }, (_, i) => (i + 1) * HISTORY_PAGE),
                HISTORY_CONCURRENCY,
                (start) => page(start),
              );
              pages.push(...rest.map((p) => p.rows));
            }
          } else {
            for (let n = 1; n < HISTORY_PAGES; n += 1) {
              const next = await page(n * HISTORY_PAGE);
              pages.push(next.rows);
              if (next.rows.length < HISTORY_PAGE) break;
            }
          }
        }

        const out: TautulliHistoryItem[] = [];
        const seen = new Set<string>();
        for (const rows of pages) collectHistory(rows, minPercent, seen, out);

        const missing = [...new Set(out.filter((i) => !i.ids.tmdbId && !i.ids.imdbId && !i.ids.tvdbId && i.ratingKey).map((i) => i.ratingKey!))];
        const meta = new Map<string, MediaIds>();
        await mapPool(missing, METADATA_CONCURRENCY, async (key) => {
          try {
            const ids = await cachedRead(scope, `tautulli:meta:${fp}:${key}`, MEDIA_ID_TTL_MS, async () =>
              parseMediaIds(await get('get_metadata', { rating_key: key }, 1024 * 1024)),
            );
            meta.set(key, ids);
          } catch {
            // A missing metadata row is not fatal: the play stays unmatched.
          }
        });
        return out.map((item) => (item.ratingKey && meta.has(item.ratingKey) ? { ...item, ids: mergeIds(item.ids, meta.get(item.ratingKey)!) } : item));
      }, Date.now, LIBRARY_STALE_MS);
    },
  };
}
