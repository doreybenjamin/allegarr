import { z } from 'zod';
import { ArrError, readJsonBody, readText, SMALL_RESPONSE_BYTES, unexpectedResponse } from '../arr/http.js';

// qBittorrent WebUI API v2. It reads, and removes one torrent at a time when the user clicked for it (`removeTorrent`).
// Checked against the qBittorrent wiki (WebUI API) and its sources (authcontroller, synccontroller, webapplication,
// torrentscontroller: `delete` splits `hashes` on "|" and takes "all" for every torrent, so only one hash is ever sent).

export interface QbitConfig {
  /** Normalized base URL, without trailing slash. */
  url: string;
  username: string;
  password: string;
}

export interface QbitClient {
  /** Version of qBittorrent, as it writes it ("v5.0.2"); null when the answer is empty. */
  version(): Promise<string | null>;
  /** Free space on the default save path, in bytes. */
  freeSpaceBytes(): Promise<number>;
  listTorrents(): Promise<QbitTorrent[]>;
  /** One torrent, by its hash (any case); null when qBittorrent does not have it. */
  getTorrent(hash: string): Promise<QbitTorrent | null>;
  /** Removes exactly one torrent. Its files go only when asked. Refuses anything that is not one hash. */
  removeTorrent(hash: string, options: { deleteFiles: boolean }): Promise<void>;
}

export interface QbitTorrent {
  /** Lower case. */
  hash: string;
  /** Untrusted text: shown as text only. */
  name: string;
  sizeBytes: number;
  complete: boolean;
  /** Time spent seeding since it completed. */
  seedingSeconds: number;
  /** Epoch seconds; null when unknown. */
  completedAt: number | null;
  /** null when qBittorrent gives none or caps it. */
  ratio: number | null;
  category: string;
  /** The host of the tracker only: the announce URL holds the passkey. */
  trackerHost: string | null;
}

const HASH = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
/** A torrent hash as qBittorrent uses it (v1 or v2), lower case; null for anything else, "all" and lists included. */
export const torrentHash = (raw: string): string | null => {
  const hash = raw.trim().toLowerCase();
  return HASH.test(hash) ? hash : null;
};

const torrentSchema = z.object({
  hash: z.string(),
  name: z.string(),
  size: z.number().finite().nonnegative(),
  progress: z.number().finite(),
  seeding_time: z.number().finite().nullish(),
  completion_on: z.number().finite().nullish(),
  ratio: z.number().finite().nullish(),
  category: z.string().nullish(),
  tracker: z.string().nullish(),
});

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

function toTorrent(raw: unknown): QbitTorrent | null {
  const parsed = torrentSchema.safeParse(raw);
  if (!parsed.success) return null;
  const t = parsed.data;
  const hash = torrentHash(t.hash);
  if (!hash) return null;
  return {
    hash,
    name: t.name,
    sizeBytes: t.size,
    complete: t.progress >= 1,
    seedingSeconds: Math.max(0, t.seeding_time ?? 0),
    completedAt: t.completion_on && t.completion_on > 0 ? t.completion_on : null,
    // qBittorrent writes -1 or 9999 when the ratio is out of its range.
    ratio: t.ratio !== null && t.ratio !== undefined && t.ratio >= 0 && t.ratio < 9999 ? t.ratio : null,
    category: t.category ?? '',
    trackerHost: hostOf(t.tracker),
  };
}


const TIMEOUT_MS = 30_000;

/**
 * The session lives in a cookie obtained by signing in: one sign-in per client, renewed once when qBittorrent says the
 * session is gone. Errors are ArrError: short, in French, without the password, the host or a response body.
 */
export function createQbitClient(cfg: QbitConfig, fetchImpl: typeof fetch = fetch): QbitClient {
  // qBittorrent refuses a request whose Referer or Origin is not its own address (CSRF protection).
  const referer = new URL(cfg.url).origin;
  let signedIn = false;
  let cookie: string | null = null;

  async function send(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Referer', referer);
    if (cookie) headers.set('Cookie', cookie);
    try {
      // The cookie and the password must never follow a redirect to another origin.
      return await fetchImpl(`${cfg.url}${path}`, { ...init, headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new ArrError('timeout', 'Request timed out');
      const refused = e instanceof Error && (e.cause as { code?: unknown } | undefined)?.code === 'ECONNREFUSED';
      throw new ArrError('unreachable', 'Unreachable', undefined, refused);
    }
  }

  async function signIn(): Promise<void> {
    signedIn = false;
    cookie = null;
    const response = await send('/api/v2/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: cfg.username, password: cfg.password }).toString(),
    });
    // 403: the address is banned after too many failures. 401: refused (recent versions), or the Host header check.
    if (response.status === 401 || response.status === 403) throw new ArrError('unauthorized', 'Credentials rejected by qBittorrent', response.status);
    if (!response.ok) throw unexpectedResponse(response.status);
    // Older versions answer 200 to a wrong password, and say so in the body.
    if ((await readText(response, SMALL_RESPONSE_BYTES).catch(() => '')).trim() === 'Fails.') throw new ArrError('unauthorized', 'Credentials rejected by qBittorrent');
    // The name of the cookie is not fixed across versions: keep whatever is set. None at all when this address is let in without signing in.
    cookie = response.headers.getSetCookie()[0]?.split(';')[0] ?? null;
    signedIn = true;
  }

  async function call(path: string, init: RequestInit = { method: 'GET' }): Promise<Response> {
    if (!signedIn) await signIn();
    let response = await send(path, init);
    if (response.status === 403) {
      // No valid session any more: sign in again, once.
      await signIn();
      response = await send(path, init);
    }
    if (response.status === 403) throw new ArrError('unauthorized', 'Session rejected by qBittorrent', 403);
    if (response.status === 401) throw new ArrError('unauthorized', "Request rejected by qBittorrent: check Host header validation in its settings", 401);
    if (!response.ok) throw unexpectedResponse(response.status);
    return response;
  }
  const get = (path: string) => call(path);

  async function torrents(query: string): Promise<QbitTorrent[]> {
    let body: unknown;
    try {
      body = await readJsonBody(await get(`/api/v2/torrents/info${query}`));
    } catch (e) {
      if (e instanceof ArrError) throw e;
      throw unexpectedResponse();
    }
    if (!Array.isArray(body)) throw unexpectedResponse();
    return body.flatMap((raw) => toTorrent(raw) ?? []);
  }

  return {
    async version() {
      const text = (await readText(await get('/api/v2/app/version'), SMALL_RESPONSE_BYTES).catch(() => '')).trim();
      // A page that is not a version (a proxy's login page) is not shown.
      return /^v?\d[\w.+-]{0,30}$/.test(text) ? text : null;
    },

    async freeSpaceBytes() {
      const response = await get('/api/v2/sync/maindata?rid=0');
      let body: unknown;
      try {
        body = await readJsonBody(response);
      } catch (e) {
        if (e instanceof ArrError) throw e;
        throw unexpectedResponse();
      }
      const free = (body as { server_state?: { free_space_on_disk?: unknown } } | null)?.server_state?.free_space_on_disk;
      if (typeof free !== 'number' || !Number.isFinite(free) || free < 0) throw unexpectedResponse();
      return free;
    },

    listTorrents: () => torrents(''),

    async getTorrent(raw) {
      const hash = torrentHash(raw);
      if (!hash) return null;
      return (await torrents(`?hashes=${hash}`)).find((t) => t.hash === hash) ?? null;
    },

    async removeTorrent(raw, { deleteFiles }) {
      const hash = torrentHash(raw);
      if (!hash) throw new ArrError('http', 'Invalid torrent');
      await call('/api/v2/torrents/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ hashes: hash, deleteFiles: deleteFiles ? 'true' : 'false' }).toString(),
      });
    },
  };
}
