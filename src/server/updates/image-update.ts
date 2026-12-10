import { readJsonBody, SMALL_RESPONSE_BYTES } from '../arr/http.js';

// The published image, read with the OCI distribution API: sign in at /token, then list the tags (`Link` gives the next page).
const REGISTRY = 'https://ghcr.io';
const REPOSITORY = 'doreybenjamin/allegarr';
const CHECK_INTERVAL_MS = 6 * 3_600_000;
const TIMEOUT_MS = 30_000;
const MAX_PAGES = 20;

const VERSION = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.]+)?$/;

/** The highest published version (tags `vX.Y.Z`, pre-releases left out) that is above the current one, or null. */
export function newerRelease(current: string, tags: readonly string[]): string | null {
  const running = VERSION.exec(current);
  if (!running) return null;
  let best = running.slice(1, 4).map(Number);
  // A pre-release is below the final version of the same number.
  let inclusive = running[4] !== undefined;
  let found: string | null = null;
  for (const tag of tags) {
    const match = tag.startsWith('v') ? VERSION.exec(tag.slice(1)) : null;
    if (!match || match[4] !== undefined) continue;
    const parts = match.slice(1, 4).map(Number);
    const gap = parts.map((n, i) => n - best[i]!).find((d) => d !== 0) ?? 0;
    if (gap > 0 || (gap === 0 && inclusive)) {
      best = parts;
      inclusive = false;
      found = tag.slice(1);
    }
  }
  return found;
}

class RegistryRefusal extends Error {
  constructor(readonly status: number) {
    super('Registry refused');
  }
}

interface Options {
  /** A GitHub token allowed to read packages, or a reader called on each check. Without one, nothing is asked. */
  token: string | null | (() => string | null);
  currentVersion: string;
  now: () => Date;
  fetchImpl?: typeof fetch;
  log: (line: string) => void;
}

/**
 * Says whether a newer image of Allegarr is published. Reads the registry only: it pulls nothing and updates nothing.
 * The token is sent to the sign-in of the registry and nowhere else, and never reaches the log.
 */
export class ImageUpdateCheck {
  private found: string | null = null;
  private askedAt: number | null = null;

  constructor(private readonly options: Options) {}

  newer(): string | null {
    return this.found;
  }

  /** At most one question every six hours. A failure keeps the last answer. */
  async tick(): Promise<void> {
    const token = typeof this.options.token === 'function' ? this.options.token() : this.options.token;
    const { currentVersion, now, log } = this.options;
    if (!token) return;
    const at = now().getTime();
    if (this.askedAt !== null && at - this.askedAt < CHECK_INTERVAL_MS) return;
    this.askedAt = at;
    try {
      this.found = newerRelease(currentVersion, await this.tags(token));
    } catch (e) {
      // Nothing of the error itself: its message could quote the token.
      log(`Update check failed${e instanceof RegistryRefusal ? ` (HTTP ${e.status})` : ''}.`);
    }
  }

  private async get(url: string, authorization: string): Promise<{ body: Record<string, unknown>; link: string | null }> {
    const response = await (this.options.fetchImpl ?? fetch)(url, {
      headers: { Accept: 'application/json', Authorization: authorization },
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new RegistryRefusal(response.status);
    const body = (await readJsonBody(response, SMALL_RESPONSE_BYTES)) as Record<string, unknown> | null;
    return { body: body ?? {}, link: response.headers.get('Link') };
  }

  private async tags(token: string): Promise<string[]> {
    const basic = `Basic ${Buffer.from(`allegarr:${token}`).toString('base64')}`;
    const signIn = await this.get(`${REGISTRY}/token?service=ghcr.io&scope=repository:${REPOSITORY}:pull`, basic);
    if (typeof signIn.body.token !== 'string') throw new Error('No token');
    const bearer = `Bearer ${signIn.body.token}`;

    const tags: string[] = [];
    let path: string | null = `/v2/${REPOSITORY}/tags/list?n=1000`;
    for (let page = 0; path && page < MAX_PAGES; page += 1) {
      const { body, link }: { body: Record<string, unknown>; link: string | null } = await this.get(`${REGISTRY}${path}`, bearer);
      if (!Array.isArray(body.tags)) throw new Error('No tags');
      tags.push(...body.tags.filter((t): t is string => typeof t === 'string'));
      // Only a path of the registry itself is followed.
      path = /<(\/v2\/[^>]*)>\s*;\s*rel="next"/.exec(link ?? '')?.[1] ?? null;
    }
    return tags;
  }
}
