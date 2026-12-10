import { describe, expect, it } from 'vitest';
import { createPlexClient } from '../../../src/server/plex/client.js';

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

describe('plex client', () => {
  it('lists personal ratings from movie and show sections, never a 0', async () => {
    const fetchImpl = (async (input: string, init: RequestInit = {}) => {
      expect(new Headers(init.headers).get('X-Plex-Token')).toBe('TOKEN');
      const url = String(input);
      if (url.endsWith('/library/sections')) {
        return json({ MediaContainer: { Directory: [{ key: '1', type: 'movie' }, { key: '2', type: 'show' }, { key: '3', type: 'artist' }] } });
      }
      if (url.includes('/library/sections/1/all')) {
        expect(url).toMatch(/userRating>=1|userRating%3E=1/);
        expect(url).toMatch(/X-Plex-Container-Size=500/);
        return json({
          MediaContainer: {
            Metadata: [
              { userRating: 3, Guid: [{ id: 'tmdb://10' }] },
              { userRating: 0, Guid: [{ id: 'tmdb://11' }] },
            ],
          },
        });
      }
      if (url.includes('/library/sections/2/all')) {
        return json({ MediaContainer: { Metadata: [{ userRating: 2, Guid: [{ id: 'tvdb://20' }] }] } });
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;
    const ratings = await createPlexClient({ url: 'http://plex:32400', token: 'TOKEN' }, fetchImpl).ratings();
    expect(ratings).toEqual([
      { type: 'movie', rating: 3, ids: { tmdbId: 10, imdbId: null, tvdbId: null } },
      { type: 'show', rating: 2, ids: { tmdbId: null, imdbId: null, tvdbId: 20 } },
    ]);
  });

  it('pages through a section until totalSize is reached', async () => {
    const starts: string[] = [];
    const fetchImpl = (async (input: string, init: RequestInit = {}) => {
      const url = String(input);
      if (url.endsWith('/library/sections')) {
        return json({ MediaContainer: { Directory: [{ key: '1', type: 'movie' }] } });
      }
      if (url.includes('/library/sections/1/all')) {
        const parsed = new URL(url, 'http://plex:32400');
        const start =
          parsed.searchParams.get('X-Plex-Container-Start') ?? new Headers(init.headers).get('X-Plex-Container-Start') ?? '0';
        starts.push(start);
        if (start === '0') {
          return json({
            MediaContainer: {
              size: 1,
              totalSize: 2,
              offset: 0,
              Metadata: [{ userRating: 3, Guid: [{ id: 'tmdb://10' }] }],
            },
          });
        }
        return json({
          MediaContainer: {
            size: 1,
            totalSize: 2,
            offset: 1,
            Metadata: [{ userRating: 2, Guid: [{ id: 'tmdb://11' }] }],
          },
        });
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;
    const ratings = await createPlexClient({ url: 'http://plex:32400', token: 'TOKEN' }, fetchImpl).ratings();
    expect(starts).toEqual(['0', '1']);
    expect(ratings).toEqual([
      { type: 'movie', rating: 3, ids: { tmdbId: 10, imdbId: null, tvdbId: null } },
      { type: 'movie', rating: 2, ids: { tmdbId: 11, imdbId: null, tvdbId: null } },
    ]);
  });
});
