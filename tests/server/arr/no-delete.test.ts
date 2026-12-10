import { describe, expect, it } from 'vitest';
import { createRadarrConnector } from '../../../src/server/arr/radarr.js';
import { createSonarrConnector } from '../../../src/server/arr/sonarr.js';
import type { ArrConnector, ReceivedFile } from '../../../src/server/arr/types.js';
import { fixture, json } from './helpers.js';

// A replacement never deletes: the one DELETE is removeFromLibrary, on a click from Library.
describe('no connector method issues a DELETE except removeFromLibrary', () => {
  const file: ReceivedFile = {
    raw: { path: 'p', movie: { id: 1 }, series: { id: 1 }, episodes: [{ id: 1 }], seasonNumber: 1 },
    name: 'n', sizeBytes: 1, score: 1, customFormats: [], rejections: [], refKey: 'k', episodeIds: [1],
  };
  const lib = { radarr: fixture('radarr/library.json'), sonarr: fixture('sonarr/library.json') };

  const everyMethod = (c: ArrConnector) => [
    () => c.getSystemStatus(),
    () => c.listUnits(),
    () => c.getUnit({ kind: 'movie', movieId: 1 }),
    () => c.getUnit({ kind: 'season', seriesId: 1, seasonNumber: 1 }),
    () => c.getUnit({ kind: 'episode', seriesId: 1, seasonNumber: 1, episodeId: 1 }),
    () => c.listEpisodeIds({ kind: 'season', seriesId: 1, seasonNumber: 1 }),
    () => c.search({ kind: 'movie', movieId: 1 }),
    () => c.search({ kind: 'season', seriesId: 1, seasonNumber: 1 }),
    () => c.grab({ guid: 'g', indexerId: 1 }),
    () => c.queue(),
    () => c.inspectDownload('d'),
    () => c.forceImport('d', [file]),
    () => c.commandStatus(1),
    () => c.stopMonitoring({ kind: 'movie', movieId: 1 }),
    () => c.stopMonitoring({ kind: 'season', seriesId: 1, seasonNumber: 1 }),
    () => c.stopMonitoring({ kind: 'episode', seriesId: 1, seasonNumber: 1, episodeId: 1 }),
    () => c.importDownloadIds({ kind: 'movie', movieId: 1 }, [1]),
    () => c.importDownloadIds({ kind: 'season', seriesId: 1, seasonNumber: 1 }, [1]),
    () => c.removeFromLibrary({ kind: 'movie', movieId: 1 }, { deleteFiles: false, addImportExclusion: false }),
    () => c.removeFromLibrary({ kind: 'series', seriesId: 1 }, { deleteFiles: false, addImportExclusion: false }),
  ];

  it.each([
    ['radarr', createRadarrConnector],
    ['sonarr', createSonarrConnector],
  ] as const)('%s', async (service, create) => {
    const methods: string[] = [];
    const puts: string[] = [];
    // Answers anything with a body that is valid for no endpoint: only the HTTP methods matter here.
    const spy = (async (url: string, init: RequestInit = {}) => {
      methods.push(init.method ?? 'GET');
      if (init.method === 'PUT') puts.push(String(url).replace(/^https?:\/\/[^/]+/, ''));
      return json(service === 'radarr' ? [lib.radarr.item] : [lib.sonarr.item]);
    }) as unknown as typeof fetch;
    const connector = create({ url: 'http://x', apiKey: 'k' }, spy);
    for (const call of everyMethod(connector)) await call().catch(() => undefined);
    expect(methods.length).toBeGreaterThan(5);
    expect(methods.every((m) => m === 'GET' || m === 'POST' || m === 'PUT' || m === 'DELETE')).toBe(true);
    expect(methods.filter((m) => m === 'DELETE').length).toBeGreaterThan(0);
    // The only PUT is the one that stops the monitoring of one title: nothing else may be written.
    expect(new Set(puts)).toEqual(new Set([service === 'radarr' ? '/api/v3/movie/editor' : '/api/v3/episode/monitor']));
    expect(Object.keys(connector).filter((k) => /delete|remove/i.test(k))).toEqual(['removeFromLibrary']);
  });
});
