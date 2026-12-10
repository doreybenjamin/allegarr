import { ArrError, readJsonBody, unexpectedResponse } from '../arr/http.js';
import { cachedRead, cacheScope, LIBRARY_READ_TTL_MS, LIBRARY_STALE_MS, mapPool, secretFingerprint } from '../library/read-cache.js';
import { parseMediaIds, type MediaIds } from '../library/media-ids.js';

// Plex Media Server: X-Plex-Token. List a section: GET /library/sections/{id}/all, paged (developer.plex.tv). userRating is 0–10.

export interface PlexRatedItem {
  ids: MediaIds;
  rating: number;
  type: 'movie' | 'show';
}

export interface PlexClient {
  version(): Promise<string | null>;
  ratings(): Promise<PlexRatedItem[]>;
}

interface PlexCfg {
  url: string;
  token: string;
}

async function plexGet(
  cfg: PlexCfg,
  path: string,
  fetchImpl: typeof fetch = fetch,
  maxBytes = 8 * 1024 * 1024,
  extraHeaders: Record<string, string> = {},
): Promise<{ body: unknown; headers: Headers }> {
  const timeout = AbortSignal.timeout(30_000);
  let response: Response;
  try {
    response = await fetchImpl(`${cfg.url}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'X-Plex-Token': cfg.token, 'X-Plex-Client-Identifier': 'allegarr', ...extraHeaders },
      redirect: 'manual',
      signal: timeout,
    });
  } catch (e) {
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new ArrError('timeout', 'Request timed out');
    throw new ArrError('unreachable', 'Unreachable');
  }
  if (response.status === 401 || response.status === 403) throw new ArrError('unauthorized', 'Token rejected', response.status);
  if (!response.ok) throw new ArrError('http', `Unexpected response (HTTP ${response.status})`, response.status);
  return { body: await readJsonBody(response, maxBytes), headers: response.headers };
}

const container = (body: unknown): Record<string, unknown> => {
  if (!body || typeof body !== 'object') throw unexpectedResponse();
  const media = (body as { MediaContainer?: unknown }).MediaContainer;
  return media && typeof media === 'object' ? (media as Record<string, unknown>) : (body as Record<string, unknown>);
};

function itemsOf(body: unknown, type: 'movie' | 'show'): PlexRatedItem[] {
  const meta = container(body).Metadata;
  if (!Array.isArray(meta)) return [];
  const out: PlexRatedItem[] = [];
  for (const raw of meta) {
    if (!raw || typeof raw !== 'object') continue;
    const rating = Number((raw as { userRating?: unknown }).userRating);
    if (!Number.isFinite(rating) || rating <= 0) continue;
    out.push({ type, rating, ids: parseMediaIds(raw) });
  }
  return out;
}

const SECTION_PAGE = 500;
const SECTION_PAGES = 100;
const SECTION_CONCURRENCY = 4;

async function sectionPage(
  cfg: PlexCfg,
  key: string | number,
  kind: 'movie' | 'show',
  start: number,
  fetchImpl?: typeof fetch,
): Promise<{ items: PlexRatedItem[]; next: number; total: number; count: number }> {
  const qs = `includeGuids=1&userRating>=1&X-Plex-Container-Start=${start}&X-Plex-Container-Size=${SECTION_PAGE}`;
  const { body, headers } = await plexGet(cfg, `/library/sections/${key}/all?${qs}`, fetchImpl, 8 * 1024 * 1024, {
    'X-Plex-Container-Start': String(start),
    'X-Plex-Container-Size': String(SECTION_PAGE),
  });
  const box = container(body);
  const meta = Array.isArray(box.Metadata) ? box.Metadata : [];
  const total = Number(headers.get('X-Plex-Container-Total-Size') ?? box.totalSize);
  const offset = Number(headers.get('X-Plex-Container-Start') ?? box.offset ?? start);
  const next = (Number.isFinite(offset) ? offset : start) + meta.length;
  return { items: itemsOf(body, kind), next, total, count: meta.length };
}

async function sectionRatings(cfg: PlexCfg, key: string | number, kind: 'movie' | 'show', fetchImpl?: typeof fetch): Promise<PlexRatedItem[]> {
  const first = await sectionPage(cfg, key, kind, 0, fetchImpl);
  if (first.count === 0) return first.items;
  if (first.count > SECTION_PAGE) return first.items;
  if (Number.isFinite(first.total) && first.next >= first.total) return first.items;
  if (!Number.isFinite(first.total) && first.count < SECTION_PAGE) return first.items;

  if (Number.isFinite(first.total) && first.total > first.next) {
    const starts: number[] = [];
    for (let start = first.next; start < first.total && starts.length < SECTION_PAGES - 1; start += SECTION_PAGE) starts.push(start);
    const rest = await mapPool(starts, SECTION_CONCURRENCY, (start) => sectionPage(cfg, key, kind, start, fetchImpl));
    return [first.items, ...rest.map((page) => page.items)].flat();
  }

  const out = [...first.items];
  let start = first.next;
  for (let page = 1; page < SECTION_PAGES; page += 1) {
    const next = await sectionPage(cfg, key, kind, start, fetchImpl);
    out.push(...next.items);
    if (next.count === 0) return out;
    if (next.count > SECTION_PAGE) return out;
    if (Number.isFinite(next.total) && next.next >= next.total) return out;
    if (!Number.isFinite(next.total) && next.count < SECTION_PAGE) return out;
    start = next.next;
  }
  throw unexpectedResponse();
}

export function createPlexClient(cfg: PlexCfg, fetchImpl?: typeof fetch): PlexClient {
  const scope = cacheScope(fetchImpl);
  const fp = secretFingerprint(`${cfg.url}\0${cfg.token}`);
  return {
    async version() {
      const { body } = await plexGet(cfg, '/identity', fetchImpl, 64 * 1024);
      const version = container(body).version;
      return typeof version === 'string' && version ? version : null;
    },

    async ratings() {
      return cachedRead(scope, `plex:ratings:${fp}`, LIBRARY_READ_TTL_MS, async () => {
        const { body: sectionsBody } = await plexGet(cfg, '/library/sections', fetchImpl, 1024 * 1024);
        const dirs = container(sectionsBody).Directory;
        const sections = Array.isArray(dirs) ? dirs : [];
        const wanted = sections.flatMap((dir) => {
          if (!dir || typeof dir !== 'object') return [];
          const key = (dir as { key?: unknown }).key;
          const type = (dir as { type?: unknown }).type;
          if (typeof key !== 'string' && typeof key !== 'number') return [];
          const kind: 'movie' | 'show' | null = type === 'movie' ? 'movie' : type === 'show' ? 'show' : null;
          if (!kind) return [];
          return [{ key, kind }];
        });
        const parts = await Promise.all(wanted.map((section) => sectionRatings(cfg, section.key, section.kind, fetchImpl)));
        return parts.flat();
      }, Date.now, LIBRARY_STALE_MS);
    },
  };
}
