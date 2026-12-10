import { describe, expect, it } from 'vitest';
import type { IntegrationCredentials } from '../../../src/server/integrations/store.js';
import { networkById } from '../../../src/server/sonder/networks.js';
import { discoverNetwork, tmdbVersion } from '../../../src/server/sonder/tmdb.js';

const cfg = (secret: string): IntegrationCredentials => ({ url: 'https://api.themoviedb.org', username: '', secret });

function page(names: string[], pages: number) {
  return {
    page: 1,
    total_pages: pages,
    results: names.map((name, i) => ({ id: i + 1, name, title: name, first_air_date: '2024-01-02', release_date: '2023-05-01' })),
  };
}

describe('TMDB catalogue', () => {
  it('reads a v3 key from the query and a v4 token from the header, and never puts the key in an error', async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const fetchImpl = (async (input: string, init?: RequestInit) => {
      const url = String(input);
      seen.push({ url, auth: new Headers(init?.headers).get('authorization') });
      if (new Headers(init?.headers).get('authorization')) return new Response('no', { status: 401 });
      if (url.includes('/configuration')) return Response.json({ images: { base_url: 'http://image.tmdb.org/t/p/' } });
      return new Response('no', { status: 401 });
    }) as unknown as typeof fetch;

    expect(await tmdbVersion(cfg('abcdef0123456789'), fetchImpl)).toBe('3');
    expect(seen[0]?.url).toContain('api_key=abcdef0123456789');
    expect(seen[0]?.auth).toBeNull();

    const token = 'aaa.bbb.ccc';
    await expect(tmdbVersion(cfg(token), fetchImpl)).rejects.toThrow('API key rejected.');
    expect(seen[1]?.url).not.toContain(token);
    expect(seen[1]?.auth).toBe(`Bearer ${token}`);
    await expect(tmdbVersion(cfg(token), fetchImpl)).rejects.toThrow(/^(?!.*aaa\.bbb)/);
  });

  it('lists films by watch provider and series by network, in French order, and says when the list is cut', async () => {
    const network = networkById('apple-tv')!;
    const urls: string[] = [];
    const fetchImpl = (async (input: string) => {
      const url = new URL(String(input));
      urls.push(`${url.pathname}?${url.searchParams}`);
      const pageNo = Number(url.searchParams.get('page'));
      if (url.pathname.endsWith('/discover/movie')) return Response.json(page(pageNo === 1 ? ['Zed', 'Alpha'] : [], 1));
      return Response.json({ page: pageNo, total_pages: 16, results: [{ id: pageNo, name: `Series ${String(pageNo).padStart(2, '0')}`, first_air_date: '2020-01-01' }] });
    }) as unknown as typeof fetch;

    const found = await discoverNetwork(cfg('key'), network, fetchImpl);
    expect(found.movies.titles.map((t) => t.title)).toEqual(['Alpha', 'Zed']);
    expect(found.movies.titles[0]?.year).toBe(2023);
    expect(found.movies.truncated).toBe(false);
    expect(found.series.titles).toHaveLength(15);
    expect(found.series.truncated).toBe(true);
    expect(urls.some((u) => u.includes('with_networks=2552'))).toBe(true);
    expect(urls.some((u) => u.includes('with_watch_providers=350') && u.includes('watch_region=FR'))).toBe(true);
    expect(urls.every((u) => u.includes('language=en-US'))).toBe(true);
  });

  it('reads HBO Max as the two TMDB networks it is made of, and as one watch provider for films', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (input: string) => {
      const url = new URL(String(input));
      urls.push(`${url.pathname}?${decodeURIComponent(url.searchParams.toString())}`);
      return Response.json({ page: 1, total_pages: 1, results: [] });
    }) as unknown as typeof fetch;
    await discoverNetwork(cfg('key'), networkById('hbo-max')!, fetchImpl);
    expect(urls.some((u) => u.includes('/discover/tv') && u.includes('with_networks=49|3186'))).toBe(true);
    expect(urls.some((u) => u.includes('/discover/movie') && u.includes('with_watch_providers=1899'))).toBe(true);
  });

  it('keeps the cover, the popularity and the rating of each title, and falls back when TMDB omits them', async () => {
    const fetchImpl = (async (input: string) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/discover/tv')) return Response.json({ page: 1, total_pages: 1, results: [] });
      return Response.json({
        page: 1,
        total_pages: 1,
        results: [
          { id: 1, title: 'Avec', release_date: '2024-01-01', poster_path: '/abc_12-3.jpg', popularity: 88.5, vote_average: 7.84, vote_count: 1200 },
          { id: 2, title: 'Sans', release_date: '2024-01-01', poster_path: '/../etc/passwd', popularity: 'x', vote_average: null },
        ],
      });
    }) as unknown as typeof fetch;
    const found = await discoverNetwork(cfg('key'), networkById('apple-tv')!, fetchImpl);
    const [withArt, withoutArt] = found.movies.titles;
    expect(withArt).toMatchObject({ poster: '/abc_12-3.jpg', popularity: 88.5, rating: 7.8, votes: 1200 });
    // A cover path that is not a plain file name is dropped: it will be asked of TMDB later.
    expect(withoutArt).toMatchObject({ poster: null, popularity: 0, rating: 0, votes: 0 });
  });

  it('bounds each call with a timeout and says so when TMDB is too slow', async () => {
    let signal: AbortSignal | null | undefined;
    const fetchImpl = (async (_input: string, init?: RequestInit) => {
      signal = init?.signal;
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    }) as unknown as typeof fetch;
    await expect(tmdbVersion(cfg('key'), fetchImpl)).rejects.toThrow('TMDB did not respond in time.');
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('reads the pages after the first side by side, in French order, up to the page limit', async () => {
    const network = networkById('apple-tv')!;
    let inFlight = 0;
    let peak = 0;
    const fetchImpl = (async (input: string) => {
      const url = new URL(String(input));
      const pageNo = Number(url.searchParams.get('page'));
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      if (url.pathname.endsWith('/discover/movie')) return Response.json(page([], 1));
      return Response.json({ page: pageNo, total_pages: 6, results: [{ id: pageNo, name: `Series ${pageNo}`, first_air_date: '2020-01-01' }] });
    }) as unknown as typeof fetch;
    const found = await discoverNetwork(cfg('key'), network, fetchImpl);
    expect(found.series.titles.map((t) => t.title)).toEqual(['Series 1', 'Series 2', 'Series 3', 'Series 4', 'Series 5', 'Series 6']);
    expect(peak).toBeGreaterThan(2);
  });
});
