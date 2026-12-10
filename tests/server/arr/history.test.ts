import { describe, expect, it } from 'vitest';
import { createRadarrConnector } from '../../../src/server/arr/radarr.js';
import { createSonarrConnector } from '../../../src/server/arr/sonarr.js';
import { fakeFetch } from './helpers.js';

const CFG = { url: 'http://arr:7878', apiKey: 'KEY' };
const HASH_A = 'A'.repeat(40);
const HASH_B = 'B'.repeat(40);

// Shape of HistoryResource (Radarr.Api.V3 / Sonarr.Api.V3), reduced. The event is read by name or by number, the file id by
// any case of its key: neither form is confirmed on a real instance yet.
describe('importDownloadIds', () => {
  it('Radarr: the downloads whose import brought in the current files', async () => {
    const f = fakeFetch({
      'GET /api/v3/history/movie': [
        { eventType: 'grabbed', downloadId: HASH_B, data: {} },
        { eventType: 'downloadFolderImported', downloadId: HASH_A, data: { fileId: '12' } },
        { eventType: 3, downloadId: HASH_A, data: { FileId: '13' } },
        { eventType: 'downloadFolderImported', downloadId: HASH_B, data: { fileId: '99' } },
        { eventType: 'downloadFolderImported', downloadId: null, data: { fileId: '12' } },
        { nonsense: true },
      ],
    });
    const ids = await createRadarrConnector(CFG, f.fetch).importDownloadIds({ kind: 'movie', movieId: 7 }, [12, 13]);
    expect(ids).toEqual([HASH_A]);
    expect(f.calls[0]!.url).toBe('/api/v3/history/movie?movieId=7');
    expect(f.calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('Sonarr: the downloads of the files of a season', async () => {
    const f = fakeFetch({
      'GET /api/v3/history/series': [
        { eventType: 'downloadFolderImported', episodeId: 1, downloadId: HASH_A, data: { fileId: '5' } },
        { eventType: 'downloadFolderImported', episodeId: 2, downloadId: HASH_B, data: { fileId: '6' } },
      ],
    });
    const ids = await createSonarrConnector(CFG, f.fetch).importDownloadIds({ kind: 'season', seriesId: 3, seasonNumber: 2 }, [5, 6]);
    expect(ids.sort()).toEqual([HASH_A, HASH_B]);
    expect(f.calls[0]!.url).toBe('/api/v3/history/series?seriesId=3&seasonNumber=2');
  });

  it('finds nothing in a history that is not a list', async () => {
    const f = fakeFetch({ 'GET /api/v3/history/movie': { records: [] } });
    await expect(createRadarrConnector(CFG, f.fetch).importDownloadIds({ kind: 'movie', movieId: 7 }, [1])).rejects.toMatchObject({ kind: 'http' });
  });
});
