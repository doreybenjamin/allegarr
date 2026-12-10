import { describe, expect, it } from 'vitest';
import { createTautulliClient } from '../../../src/server/tautulli/client.js';

const ok = (data: unknown) => new Response(JSON.stringify({ response: { result: 'success', data } }), { headers: { 'content-type': 'application/json' } });

describe('tautulli client', () => {
  it('reads watched history and fills missing ids from metadata', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: string) => {
      const url = new URL(String(input));
      calls.push(`${url.searchParams.get('cmd')}:${url.searchParams.get('rating_key') ?? ''}`);
      expect(url.origin + url.pathname).toBe('http://tautulli:8181/api/v2');
      const cmd = url.searchParams.get('cmd');
      if (cmd === 'get_history') {
        return ok({
          data: [
            { user_id: 1, media_type: 'movie', percent_complete: 90, rating_key: '10', guid: 'plex://movie/x' },
            { user_id: 1, media_type: 'episode', percent_complete: 20, grandparent_rating_key: '20' },
            { user_id: 2, media_type: 'movie', watched_status: 1, percent_complete: 5, rating_key: '10', Guid: [{ id: 'tmdb://99' }] },
          ],
        });
      }
      if (cmd === 'get_metadata' && url.searchParams.get('rating_key') === '10') return ok({ guid: 'tmdb://272' });
      return ok({});
    }) as unknown as typeof fetch;
    const history = await createTautulliClient({ url: 'http://tautulli:8181', apiKey: 'K' }, fetchImpl).history(85);
    expect(history).toEqual([
      expect.objectContaining({ userId: 1, media: 'movie', ids: expect.objectContaining({ tmdbId: 272 }) }),
      expect.objectContaining({ userId: 2, media: 'movie', ids: expect.objectContaining({ tmdbId: 99 }) }),
    ]);
    expect(calls.some((c) => c.startsWith('get_metadata:10'))).toBe(true);
  });

  it('groups history and skips metadata when guids are already on the row', async () => {
    const cmds: string[] = [];
    const fetchImpl = (async (input: string) => {
      const url = new URL(String(input));
      cmds.push(url.searchParams.get('cmd') ?? '');
      if (url.searchParams.get('cmd') === 'get_history') {
        expect(url.searchParams.get('grouping')).toBe('1');
        return ok({
          recordsFiltered: 1,
          data: [{ user_id: 1, media_type: 'movie', percent_complete: 90, rating_key: '10', Guid: [{ id: 'tmdb://99' }] }],
        });
      }
      return ok({});
    }) as unknown as typeof fetch;
    const history = await createTautulliClient({ url: 'http://tautulli:8181', apiKey: 'K' }, fetchImpl).history(85);
    expect(history).toEqual([expect.objectContaining({ userId: 1, ids: expect.objectContaining({ tmdbId: 99 }) })]);
    expect(cmds).toEqual(['get_history']);
  });

  it('fills missing metadata concurrently and reuses the history on a second read', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    let historyCalls = 0;
    let metadataCalls = 0;
    const fetchImpl = (async (input: string) => {
      const url = new URL(String(input));
      const cmd = url.searchParams.get('cmd');
      if (cmd === 'get_history') {
        historyCalls += 1;
        return ok({
          recordsFiltered: 2,
          data: [
            { user_id: 1, media_type: 'movie', percent_complete: 90, rating_key: '10', guid: 'plex://movie/a' },
            { user_id: 1, media_type: 'movie', percent_complete: 91, rating_key: '11', guid: 'plex://movie/b' },
          ],
        });
      }
      if (cmd === 'get_metadata') {
        metadataCalls += 1;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 30));
        inFlight -= 1;
        const key = url.searchParams.get('rating_key');
        return ok({ Guid: [{ id: `tmdb://${key === '10' ? 1 : 2}` }] });
      }
      return ok({});
    }) as unknown as typeof fetch;
    const client = createTautulliClient({ url: 'http://tautulli:8181', apiKey: 'K' }, fetchImpl);
    const first = await client.history(85);
    const second = await client.history(85);
    expect(first.map((h) => h.ids.tmdbId)).toEqual([1, 2]);
    expect(second.map((h) => h.ids.tmdbId)).toEqual([1, 2]);
    expect(historyCalls).toBe(1);
    expect(metadataCalls).toBe(2);
    expect(maxInFlight).toBeGreaterThan(1);
  });
});
