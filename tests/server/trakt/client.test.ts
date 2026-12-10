import { describe, expect, it } from 'vitest';
import { createTraktClient, TRAKT_API, TRAKT_AUTH } from '../../../src/server/trakt/client.js';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('trakt client', () => {
  it('starts a device challenge and polls until tokens arrive', async () => {
    const calls: string[] = [];
    let polls = 0;
    const fetchImpl = (async (input: string) => {
      const url = String(input);
      calls.push(url);
      if (url === `${TRAKT_AUTH}/oauth/device/code`) {
        return json({ device_code: 'dev', user_code: 'ABCD', verification_url: 'https://trakt.tv/activate', expires_in: 600, interval: 5 });
      }
      if (url === `${TRAKT_AUTH}/oauth/device/token`) {
        polls += 1;
        if (polls === 1) return json({ error: 'authorization_pending' }, 400);
        return json({ access_token: 'A', refresh_token: 'R', expires_in: 3600 });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;
    const client = createTraktClient('cid', 'secret', fetchImpl);
    expect(await client.startDevice()).toMatchObject({ userCode: 'ABCD', verificationUrl: 'https://trakt.tv/activate' });
    expect(await client.pollDevice('dev')).toBe('pending');
    expect(await client.pollDevice('dev')).toMatchObject({ accessToken: 'A', refreshToken: 'R' });
  });

  it('reads movie and show ratings with tmdb ids', async () => {
    const fetchImpl = (async (input: string) => {
      const url = String(input);
      if (url.startsWith(`${TRAKT_API}/sync/ratings/movies`)) {
        return json([{ rated_at: '2014-09-01T09:10:11.000Z', rating: 3, movie: { ids: { tmdb: 10, imdb: 'tt1' } } }], 200, {
          'X-Pagination-Page-Count': '1',
        });
      }
      if (url.startsWith(`${TRAKT_API}/sync/ratings/shows`)) {
        return json([{ rated_at: '2014-09-01T09:10:11.000Z', rating: 2, show: { ids: { tvdb: 20 } } }], 200, { 'X-Pagination-Page-Count': '1' });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;
    const ratings = await createTraktClient('cid', 'secret', fetchImpl).ratings('token');
    expect(ratings).toEqual([
      { type: 'movie', rating: 3, ids: { tmdbId: 10, imdbId: 'tt1', tvdbId: null } },
      { type: 'show', rating: 2, ids: { tmdbId: null, imdbId: null, tvdbId: 20 } },
    ]);
  });

  it('keeps the personal /sync/ratings score, not community rating, votes, or ids.trakt', async () => {
    const fetchImpl = (async (input: string) => {
      const url = String(input);
      if (url.startsWith(`${TRAKT_API}/sync/ratings/movies`)) {
        return json(
          [
            {
              rated_at: '2014-09-01T09:10:11.000Z',
              rating: 8,
              type: 'movie',
              movie: {
                title: 'TRON: Legacy',
                year: 2010,
                ids: { trakt: 1, slug: 'tron-legacy-2010', imdb: 'tt1104001', tmdb: 20526 },
                rating: 7.7,
                votes: 11168,
              },
            },
          ],
          200,
          { 'X-Pagination-Page-Count': '1' },
        );
      }
      if (url.startsWith(`${TRAKT_API}/sync/ratings/shows`)) return json([], 200, { 'X-Pagination-Page-Count': '1' });
      return json({}, 404);
    }) as unknown as typeof fetch;
    expect(await createTraktClient('cid', 'secret', fetchImpl).ratings('token')).toEqual([
      { type: 'movie', rating: 8, ids: { tmdbId: 20526, imdbId: 'tt1104001', tvdbId: null } },
    ]);
  });

  it('ignores a title that was never rated, even when Trakt sends community rating, votes, and ids.trakt 1', async () => {
    const fetchImpl = (async (input: string) => {
      const url = String(input);
      if (url.startsWith(`${TRAKT_API}/sync/ratings/movies`)) {
        return json(
          [
            {
              rating: 1,
              votes: 15420,
              movie: {
                title: 'Empire of the Sun',
                year: 1987,
                ids: { trakt: 1, slug: 'empire-of-the-sun-1987', imdb: 'tt0092965', tmdb: 10110 },
                rating: 7.7,
                votes: 15420,
              },
            },
            {
              rating: 7.7,
              votes: 15420,
              movie: {
                title: 'Empire of the Sun',
                year: 1987,
                ids: { trakt: 1, slug: 'empire-of-the-sun-1987', imdb: 'tt0092965', tmdb: 10110 },
                rating: 7.7,
                votes: 15420,
              },
            },
          ],
          200,
          { 'X-Pagination-Page-Count': '1' },
        );
      }
      if (url.startsWith(`${TRAKT_API}/sync/ratings/shows`)) return json([], 200, { 'X-Pagination-Page-Count': '1' });
      return json({}, 404);
    }) as unknown as typeof fetch;
    expect(await createTraktClient('cid', 'secret', fetchImpl).ratings('token')).toEqual([]);
  });

  it('does not treat a 200 whose body cannot be read as an empty ratings list', async () => {
    const fetchImpl = (async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error('cut'));
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof fetch;
    await expect(createTraktClient('cid', 'secret', fetchImpl).ratings('token')).rejects.toMatchObject({ name: 'ArrError' });
  });

  it('does not treat a 200 that is not JSON as an empty ratings list', async () => {
    const fetchImpl = (async () => new Response('not-json', { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
    await expect(createTraktClient('cid', 'secret', fetchImpl).ratings('token')).rejects.toMatchObject({ name: 'ArrError' });
  });
});
