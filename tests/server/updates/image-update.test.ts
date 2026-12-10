import { describe, expect, it, vi } from 'vitest';
import { ImageUpdateCheck, newerRelease } from '../../../src/server/updates/image-update.js';

const TOKEN = 'ghp_example-registry-token';
const HOUR = 3_600_000;

const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), init);

/** A registry that signs in with any token and lists the given pages of tags. */
function registry(...pages: string[][]) {
  return vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === '/token') return json({ token: 'bearer-example' });
    const page = Number(url.searchParams.get('page') ?? 0);
    const next = page + 1 < pages.length ? { Link: `</v2/doreybenjamin/allegarr/tags/list?page=${page + 1}>; rel="next"` } : undefined;
    return json({ tags: pages[page] }, { headers: next });
  });
}

function check(fetchImpl: typeof fetch, over: { token?: string | null; version?: string } = {}) {
  const clock = { at: Date.parse('2026-12-03T10:00:00Z') };
  const log = vi.fn();
  const updates = new ImageUpdateCheck({
    token: over.token === undefined ? TOKEN : over.token,
    currentVersion: over.version ?? '0.31.0',
    now: () => new Date(clock.at),
    fetchImpl,
    log,
  });
  return { updates, clock, log };
}

describe('newerRelease', () => {
  it('gives the highest published version above the current one, compared as numbers', () => {
    expect(newerRelease('0.9.0', ['v0.9.0', 'v0.10.0', 'v0.9.5', 'latest'])).toBe('0.10.0');
  });

  it('gives nothing when the current version is the newest, or ahead of the registry', () => {
    expect(newerRelease('0.31.0', ['v0.30.0', 'v0.31.0'])).toBeNull();
    expect(newerRelease('0.32.0', ['v0.31.0'])).toBeNull();
    expect(newerRelease('0.31.0', [])).toBeNull();
  });

  it('ignores pre-releases and tags that are not versions', () => {
    expect(newerRelease('0.31.0', ['v0.32.0-rc.1', 'sha-abc', '9.9.9', 'v1'])).toBeNull();
  });

  it('offers the final version to a pre-release of it', () => {
    expect(newerRelease('0.32.0-rc.1', ['v0.32.0'])).toBe('0.32.0');
  });
});

describe('ImageUpdateCheck', () => {
  it('asks nothing without a token', async () => {
    const fetchImpl = registry(['v9.0.0']);
    const { updates } = check(fetchImpl, { token: null });
    await updates.tick();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(updates.newer()).toBeNull();
  });

  it('signs in with the token, sends it to the sign-in only, and reads every page of tags', async () => {
    const fetchImpl = registry(['v0.30.0'], ['v0.32.0']);
    const { updates } = check(fetchImpl);
    await updates.tick();
    expect(updates.newer()).toBe('0.32.0');
    const calls = fetchImpl.mock.calls.map(([url, init]) => ({ url: new URL(String(url)), init }));
    expect(calls.map((c) => c.url.origin)).toEqual(['https://ghcr.io', 'https://ghcr.io', 'https://ghcr.io']);
    const auth = calls.map((c) => new Headers(c.init?.headers).get('Authorization'));
    expect(auth[0]).toBe(`Basic ${Buffer.from(`allegarr:${TOKEN}`).toString('base64')}`);
    expect(auth.slice(1)).toEqual(['Bearer bearer-example', 'Bearer bearer-example']);
    expect(calls.every((c) => c.init?.redirect === 'manual' && (c.init.method ?? 'GET') === 'GET')).toBe(true);
  });

  it('never follows a next page to another address', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('/token')
        ? json({ token: 'bearer-example' })
        : json({ tags: ['v0.32.0'] }, { headers: { Link: '<https://evil.example.com/v2/x>; rel="next"' } }),
    );
    const { updates } = check(fetchImpl);
    await updates.tick();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('asks again only after six hours', async () => {
    const fetchImpl = registry(['v0.31.0']);
    const { updates, clock } = check(fetchImpl);
    await updates.tick();
    clock.at += 5 * HOUR;
    await updates.tick();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    clock.at += HOUR;
    await updates.tick();
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('keeps the last answer when the registry refuses, and says so without the token', async () => {
    let refuse = false;
    const ok = registry(['v0.32.0']);
    const { updates, clock, log } = check(vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => (refuse ? json({}, { status: 401 }) : ok(input, init))));
    await updates.tick();
    refuse = true;
    clock.at += 6 * HOUR;
    await updates.tick();
    expect(updates.newer()).toBe('0.32.0');
    expect(log).toHaveBeenCalledWith('Update check failed (HTTP 401).');
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
  });

  it('survives a network failure and an answer that is not the documented one', async () => {
    for (const fetchImpl of [
      vi.fn(async () => {
        throw new TypeError(`fetch failed with ${TOKEN}`);
      }),
      vi.fn(async () => new Response('<html>')),
    ]) {
      const { updates, log } = check(fetchImpl);
      await updates.tick();
      expect(updates.newer()).toBeNull();
      expect(log).toHaveBeenCalledWith('Update check failed.');
    }
  });
});
