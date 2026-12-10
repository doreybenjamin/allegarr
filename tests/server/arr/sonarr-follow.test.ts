import { describe, expect, it } from 'vitest';
import { createSonarrConnector } from '../../../src/server/arr/sonarr.js';

const NOW = new Date('2026-06-01T00:00:00Z');
const past = '2026-05-01T00:00:00Z';
const future = '2026-07-01T00:00:00Z';

const episode = (id: number, seasonNumber: number, airDateUtc: string | null, hasFile = false) => ({ id, seasonNumber, episodeNumber: id, airDateUtc, hasFile, monitored: false });

function world(over: { status?: string; tvdbId?: number } = {}) {
  const series = {
    id: 7,
    tvdbId: over.tvdbId ?? 88,
    title: 'Silo',
    status: over.status ?? 'continuing',
    monitored: false,
    monitorNewItems: 'none',
    seasons: [0, 1, 2, 3].map((seasonNumber) => ({ seasonNumber, monitored: false })),
  };
  // Season 1 is over, season 2 is on air (one aired, one aired and here, one to come), season 3 has nothing announced.
  const episodes = [episode(1, 0, past), episode(11, 1, past), episode(21, 2, past), episode(22, 2, past, true), episode(23, 2, future)];
  const writes: { method: string; path: string; body: unknown }[] = [];
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    if (method !== 'GET') {
      writes.push({ method, path: url.pathname, body: JSON.parse(String(init!.body)) });
      return Response.json({ id: 1 }, { status: 202 });
    }
    if (url.pathname === '/api/v3/series/7') return Response.json(series);
    if (url.pathname === '/api/v3/episode') return Response.json(episodes);
    return new Response('missing', { status: 404 });
  }) as unknown as typeof fetch;
  return { sonarr: createSonarrConnector({ url: 'http://sonarr:8989', apiKey: 'KEY' }, fetchImpl), writes, series };
}

describe('Sonarr series on air', () => {
  it('names the seasons that are not over, never the specials', async () => {
    const { sonarr, writes } = world();
    expect(await sonarr.airingSeasons!(7, NOW)).toEqual([2, 3]);
    expect(writes).toEqual([]);
  });

  it('calls no season of an ended series on air', async () => {
    expect(await world({ status: 'ended' }).sonarr.airingSeasons!(7, NOW)).toEqual([]);
  });

  it('monitors the series and the seasons on air, then searches the episodes already out and missing', async () => {
    const { sonarr, writes, series } = world();
    expect(await sonarr.followSeries!({ seriesId: 7, tvdbId: 88 }, NOW)).toEqual({ seasons: [2, 3], searched: 1 });
    expect(writes).toEqual([
      {
        method: 'PUT',
        path: '/api/v3/series/7',
        body: { ...series, monitored: true, monitorNewItems: 'all', seasons: [{ seasonNumber: 0, monitored: false }, { seasonNumber: 1, monitored: false }, { seasonNumber: 2, monitored: true }, { seasonNumber: 3, monitored: true }] },
      },
      { method: 'PUT', path: '/api/v3/episode/monitor', body: { episodeIds: [21, 22, 23], monitored: true } },
      { method: 'POST', path: '/api/v3/command', body: { name: 'EpisodeSearch', episodeIds: [21] } },
    ]);
  });

  it('writes nothing for an ended series, or when the id names another series', async () => {
    const ended = world({ status: 'ended' });
    expect(await ended.sonarr.followSeries!({ seriesId: 7, tvdbId: 88 }, NOW)).toBeNull();
    expect(ended.writes).toEqual([]);
    const other = world({ tvdbId: 99 });
    await expect(other.sonarr.followSeries!({ seriesId: 7, tvdbId: 88 }, NOW)).rejects.toThrow();
    expect(other.writes).toEqual([]);
  });
});
