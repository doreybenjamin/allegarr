import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArrError } from '../../../src/server/arr/http.js';
import { createRadarrConnector } from '../../../src/server/arr/radarr.js';
import type { ReceivedFile } from '../../../src/server/arr/types.js';
import { selectCandidates } from '../../../src/server/selection/select.js';
import { fakeFetch, fixture, json } from './helpers.js';

const API_KEY = 'SECRET-API-KEY-123';
const cfg = { url: 'http://radarr.private.lan:7878/radarr', apiKey: API_KEY };
const lib = fixture('radarr/library.json');
const movieRef = { kind: 'movie', movieId: 2714 } as const;

const libraryRoutes = () => ({
  'GET /radarr/api/v3/movie': [lib.item, { ...lib.item, id: 9, hasFile: false, movieFile: undefined, movieFileId: 0 }],
  'GET /radarr/api/v3/movie/2714': lib.item,
  'GET /radarr/api/v3/moviefile': lib.files,
  'GET /radarr/api/v3/qualityprofile': [lib.qualityProfile],
  'GET /radarr/api/v3/qualityprofile/7': lib.qualityProfile,
});
const wrap = (records: unknown[], totalRecords = records.length) => ({ page: 1, pageSize: 200, totalRecords, records });

afterEach(() => vi.restoreAllMocks());

describe('radarr connector', () => {
  it('reads the version', async () => {
    const f = fakeFetch({ 'GET /radarr/api/v3/system/status': { version: '5.3.6.9' } });
    expect(await createRadarrConnector(cfg, f.fetch).getSystemStatus()).toEqual({ version: '5.3.6.9' });
  });

  describe('listUnits', () => {
    it('lists the movies with a file and the score Radarr calculates on moviefile', async () => {
      const f = fakeFetch(libraryRoutes());
      const units = await createRadarrConnector(cfg, f.fetch).listUnits();
      expect(f.calls.map((c) => c.url)).toEqual(['/radarr/api/v3/movie', '/radarr/api/v3/qualityprofile', '/radarr/api/v3/moviefile?movieId=2714']);
      expect(units).toEqual([
        {
          key: 'radarr:movie:2714', service: 'radarr', ref: movieRef, title: 'Colony (2026)', sizeBytes: 20467109834, fileIds: [3086],
          qualityName: 'WEBDL-2160p', resolution: 2160, scoreMin: 150, scoreMax: 150, runtimeMinutes: 123, episodeCount: 1,
          profile: { upgradeAllowed: true, cutoffFormatScore: 200, minFormatScore: 150 },
          tmdbId: 1375646, imdbId: 'tt34385135', tvdbId: null,
        },
      ]);
    });

    it('replaces a stale 0 with the sum of the file formats', async () => {
      const file = { ...lib.files[0], customFormatScore: 0 };
      const f = fakeFetch({ ...libraryRoutes(), 'GET /radarr/api/v3/moviefile': [file] });
      const units = await createRadarrConnector(cfg, f.fetch).listUnits();
      expect(units[0]).toMatchObject({ scoreMin: 150, scoreMax: 150 });
    });

    it('skips a movie whose profile is unknown or whose shape is wrong, keeping the others', async () => {
      const f = fakeFetch({ ...libraryRoutes(), 'GET /radarr/api/v3/movie': [{ ...lib.item, id: 5, qualityProfileId: 99 }, { nope: 1 }, lib.item] });
      expect((await createRadarrConnector(cfg, f.fetch).listUnits()).map((u) => u.key)).toEqual(['radarr:movie:2714']);
    });

    it('fails with an ArrError, without content, when the payload is not a list', async () => {
      const f = fakeFetch({ ...libraryRoutes(), 'GET /radarr/api/v3/movie': { secret: 'LEAK' } });
      const err = await createRadarrConnector(cfg, f.fetch).listUnits().catch((e) => e);
      expect(err).toBeInstanceOf(ArrError);
      expect(String(err)).not.toContain('LEAK');
    });
  });

  describe('stopMonitoring', () => {
    it('unmonitors the film, with no other field (no move, no tag, no profile)', async () => {
      const f = fakeFetch({ 'PUT /radarr/api/v3/movie/editor': [] });
      await createRadarrConnector(cfg, f.fetch).stopMonitoring(movieRef);
      expect(f.calls).toHaveLength(1);
      expect(f.calls[0]).toMatchObject({ method: 'PUT', url: '/radarr/api/v3/movie/editor', body: { movieIds: [2714], monitored: false } });
      expect(Object.keys(f.calls[0]!.body).sort()).toEqual(['monitored', 'movieIds']);
    });

    it('fails with an ArrError on a refusal or a season', async () => {
      await expect(createRadarrConnector(cfg, fakeFetch({}).fetch).stopMonitoring(movieRef)).rejects.toBeInstanceOf(ArrError);
      await expect(createRadarrConnector(cfg, fakeFetch({}).fetch).stopMonitoring({ kind: 'season', seriesId: 1, seasonNumber: 1 })).rejects.toBeInstanceOf(ArrError);
    });
  });

  describe('removeFromLibrary', () => {
    it('reads the film then deletes it, files and exclusion off unless asked', async () => {
      const f = fakeFetch({ 'GET /radarr/api/v3/movie/2714': lib.item, 'DELETE /radarr/api/v3/movie/2714': {} });
      expect(await createRadarrConnector(cfg, f.fetch).removeFromLibrary(movieRef, { deleteFiles: false, addImportExclusion: false })).toBe(true);
      expect(f.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
        'GET /radarr/api/v3/movie/2714',
        'DELETE /radarr/api/v3/movie/2714?deleteFiles=false&addImportExclusion=false',
      ]);
    });

    it('sends the file and exclusion flags when asked', async () => {
      const f = fakeFetch({ 'GET /radarr/api/v3/movie/2714': lib.item, 'DELETE /radarr/api/v3/movie/2714': {} });
      await createRadarrConnector(cfg, f.fetch).removeFromLibrary(movieRef, { deleteFiles: true, addImportExclusion: true });
      expect(f.calls[1]!.url).toBe('/radarr/api/v3/movie/2714?deleteFiles=true&addImportExclusion=true');
    });

    it('returns false when the film is already gone, without deleting', async () => {
      const f = fakeFetch({ 'GET /radarr/api/v3/system/status': { version: '5' } });
      expect(await createRadarrConnector(cfg, f.fetch).removeFromLibrary(movieRef, { deleteFiles: false, addImportExclusion: false })).toBe(false);
      expect(f.calls.some((c) => c.method === 'DELETE')).toBe(false);
    });
  });

  describe('getUnit', () => {
    it('loads the real score of the file', async () => {
      const f = fakeFetch(libraryRoutes());
      const unit = await createRadarrConnector(cfg, f.fetch).getUnit(movieRef);
      expect(unit).toMatchObject({ key: 'radarr:movie:2714', scoreMin: 150, scoreMax: 150, sizeBytes: 20467109834, fileIds: [3086], resolution: 2160, qualityName: 'WEBDL-2160p' });
      expect(f.calls.map((c) => c.url)).toContain('/radarr/api/v3/moviefile?movieId=2714');
    });

    it('sums the profile format scores when the stored score is 0 or missing and the file lists its formats', async () => {
      const zero = fakeFetch({ ...libraryRoutes(), 'GET /radarr/api/v3/moviefile': [{ ...lib.files[0], customFormatScore: 0 }] });
      expect(await createRadarrConnector(cfg, zero.fetch).getUnit(movieRef)).toMatchObject({ scoreMin: 150, scoreMax: 150 });
      const { customFormatScore: _dropped, ...withoutScore } = lib.files[0];
      const missing = fakeFetch({ ...libraryRoutes(), 'GET /radarr/api/v3/moviefile': [withoutScore] });
      expect(await createRadarrConnector(cfg, missing.fetch).getUnit(movieRef)).toMatchObject({ scoreMin: 150, scoreMax: 150 });
    });

    it('keeps a missing score unknown, and a real zero, when the file lists no format', async () => {
      const { customFormatScore: _score, customFormats: _formats, ...bare } = lib.files[0];
      const missing = fakeFetch({ ...libraryRoutes(), 'GET /radarr/api/v3/moviefile': [bare] });
      expect(await createRadarrConnector(cfg, missing.fetch).getUnit(movieRef)).toMatchObject({ scoreMin: null, scoreMax: null });
      const zero = fakeFetch({ ...libraryRoutes(), 'GET /radarr/api/v3/moviefile': [{ ...bare, customFormatScore: 0, customFormats: [] }] });
      expect(await createRadarrConnector(cfg, zero.fetch).getUnit(movieRef)).toMatchObject({ scoreMin: 0, scoreMax: 0 });
    });
    it('is null when the movie is gone or has no file', async () => {
      const gone = fakeFetch({ 'GET /radarr/api/v3/system/status': { version: '6' } });
      expect(await createRadarrConnector(cfg, gone.fetch).getUnit(movieRef)).toBeNull();
      expect(gone.calls.map((c) => c.url)).toContain('/radarr/api/v3/system/status');
      const empty = fakeFetch({ ...libraryRoutes(), 'GET /radarr/api/v3/moviefile': [] });
      expect(await createRadarrConnector(cfg, empty.fetch).getUnit(movieRef)).toBeNull();
    });
    it('takes a 404 for an error, not a gone movie, when the service itself does not answer', async () => {
      // A wrong base path or a proxy while Radarr restarts answers 404 to everything.
      const everything404 = fakeFetch({});
      await expect(createRadarrConnector(cfg, everything404.fetch).getUnit(movieRef)).rejects.toMatchObject({ status: 404 });
      const down = fakeFetch({ 'GET /radarr/api/v3/system/status': () => new Response('', { status: 502 }) });
      await expect(createRadarrConnector(cfg, down.fetch).getUnit(movieRef)).rejects.toBeInstanceOf(ArrError);
    });
    it('refuses a season ref', async () => {
      const f = fakeFetch({});
      await expect(createRadarrConnector(cfg, f.fetch).getUnit({ kind: 'season', seriesId: 1, seasonNumber: 1 })).rejects.toBeInstanceOf(ArrError);
    });
  });

  describe('search', () => {
    const allIndexers = () => [...new Set(fixture('radarr/release.json').map((r: any) => r.indexerId as number))].map((id) => ({ id, tags: [] }));
    const releaseRoutes = (indexers: unknown = allIndexers(), tags: number[] = []) => ({
      'GET /radarr/api/v3/release': fixture('radarr/release.json'),
      'GET /radarr/api/v3/indexer': indexers,
      'GET /radarr/api/v3/movie/2714': { ...lib.item, tags },
    });

    it('drops the releases of an indexer whose tags the movie does not have', async () => {
      const raw = fixture('radarr/release.json');
      const blocked = raw[0].indexerId as number;
      const indexers = allIndexers().map((i: any) => (i.id === blocked ? { ...i, tags: [7] } : i));
      const releases = await createRadarrConnector(cfg, fakeFetch(releaseRoutes(indexers, [3])).fetch).search(movieRef);
      expect(releases.some((r) => r.indexerId === blocked)).toBe(false);
      expect(releases.length).toBeGreaterThan(0);
    });

    it('keeps the releases of an indexer that shares a tag with the movie', async () => {
      const blocked = fixture('radarr/release.json')[0].indexerId as number;
      const indexers = allIndexers().map((i: any) => (i.id === blocked ? { ...i, tags: [7] } : i));
      const releases = await createRadarrConnector(cfg, fakeFetch(releaseRoutes(indexers, [7])).fetch).search(movieRef);
      expect(releases.some((r) => r.indexerId === blocked)).toBe(true);
    });

    it('maps the recorded release response', async () => {
      const f = fakeFetch(releaseRoutes());
      const releases = await createRadarrConnector(cfg, f.fetch).search(movieRef);
      expect(f.calls[0]!.url).toBe('/radarr/api/v3/release?movieId=2714');
      expect(releases).toHaveLength(79);
      expect(releases[0]).toMatchObject({ indexer: expect.any(String), sizeBytes: expect.any(Number), score: expect.any(Number), rejections: expect.any(Array) });
    });

    it('feeds the recorded releases through selectCandidates, keeping the not-an-upgrade ones', async () => {
      const f = fakeFetch(releaseRoutes());
      const releases = await createRadarrConnector(cfg, f.fetch).search(movieRef);
      const file = lib.files[0];
      const out = selectCandidates(releases, {
        currentSizeBytes: file.size, currentScoreMin: file.customFormatScore, currentResolution: file.quality.quality.resolution,
        minGainBytes: 3 * 1024 ** 3, packsOnly: true, allowLowerResolution: false, excludedTerms: [], maxScoreDrop: 0, unitKind: 'movie',
        profile: { upgradeAllowed: true, cutoffFormatScore: 200 },
      });
      expect(out.length).toBeGreaterThan(0);
    });
  });

  it('sends the api key as a header, never in the url', async () => {
    const f = fakeFetch(libraryRoutes());
    await createRadarrConnector(cfg, f.fetch).listUnits();
    for (const c of f.calls) {
      expect(c.headers.get('x-api-key')).toBe(API_KEY);
      expect(c.url).not.toContain(API_KEY);
    }
  });

  it('never leaks the api key in errors', async () => {
    const f = fakeFetch({ 'GET /radarr/api/v3/movie': json({ message: API_KEY }, 401) });
    const err = await createRadarrConnector(cfg, f.fetch).listUnits().catch((e) => e);
    expect(err).toBeInstanceOf(ArrError);
    expect(err.kind).toBe('unauthorized');
    expect(String(err) + JSON.stringify(err) + err.stack).not.toContain(API_KEY);
  });

  it('turns malformed JSON into an ArrError', async () => {
    const f = fakeFetch({ 'GET /radarr/api/v3/movie': new Response('<html>login</html>', { status: 200 }) });
    const err = await createRadarrConnector(cfg, f.fetch).listUnits().catch((e) => e);
    expect(err).toBeInstanceOf(ArrError);
    expect(String(err)).not.toContain('login');
  });

  it('times out after 120 s for search and listUnits, 30 s for the other calls', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    const f = fakeFetch({
      ...libraryRoutes(), 'GET /radarr/api/v3/release': [], 'GET /radarr/api/v3/queue': wrap([]), 'GET /radarr/api/v3/manualimport': [],
      'GET /radarr/api/v3/command/5': { status: 'started', result: 'unknown' }, 'POST /radarr/api/v3/release': {}, 'GET /radarr/api/v3/system/status': {},
    });
    const c = createRadarrConnector(cfg, f.fetch);
    const timeoutOf = async (fn: () => Promise<unknown>) => {
      spy.mockClear();
      await fn();
      return spy.mock.calls.map(([ms]) => ms);
    };
    expect(await timeoutOf(() => c.search(movieRef))).toEqual([120_000]);
    expect(await timeoutOf(() => c.listUnits())).toEqual([120_000, 30_000, 120_000]);
    expect(await timeoutOf(() => c.getUnit(movieRef))).toEqual([30_000, 30_000, 30_000]);
    expect(await timeoutOf(() => c.queue())).toEqual([30_000]);
    expect(await timeoutOf(() => c.inspectDownload('abc'))).toEqual([30_000]);
    expect(await timeoutOf(() => c.commandStatus(5))).toEqual([30_000]);
    expect(await timeoutOf(() => c.grab({ guid: 'g', indexerId: 1 }))).toEqual([120_000]);
    expect(await timeoutOf(() => c.getSystemStatus())).toEqual([30_000]);
  });

  it('reports a timeout as an ArrError', async () => {
    const hang = ((_u: string, init: RequestInit) =>
      Promise.reject(init.signal!.reason)) as unknown as typeof fetch;
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort(new DOMException('t', 'TimeoutError')));
    const err = await createRadarrConnector(cfg, hang).queue().catch((e) => e);
    expect(err).toMatchObject({ kind: 'timeout' });
  });

  describe('queue', () => {
    it('maps the recorded downloading entry', async () => {
      const f = fakeFetch({ 'GET /radarr/api/v3/queue': wrap(fixture('radarr/queue-1.json')) });
      expect(await createRadarrConnector(cfg, f.fetch).queue()).toEqual([
        { downloadId: 'REDACTED', state: 'downloading', message: null, messages: [], refKey: 'radarr:movie:2714', sizeBytes: 4930453062, sizeLeftBytes: 4816977478 },
      ]);
    });

    it('maps the recorded blocked entry (importPending + warning) with its reason', async () => {
      const f = fakeFetch({ 'GET /radarr/api/v3/queue': wrap(fixture('radarr/queue-2.json')) });
      const [entry] = await createRadarrConnector(cfg, f.fetch).queue();
      expect(entry).toMatchObject({ state: 'importBlocked', refKey: 'radarr:movie:2714' });
      expect(entry!.message).toContain('Not a Custom Format upgrade for existing movie file(s)');
    });

    const base = fixture('radarr/queue-1.json')[0];
    it.each([
      ['importPending, ok', { trackedDownloadState: 'importPending', trackedDownloadStatus: 'ok', status: 'completed' }, 'importPending', null],
      ['importing', { trackedDownloadState: 'importing', trackedDownloadStatus: 'ok', status: 'completed' }, 'importing', null],
      ['failed state', { trackedDownloadState: 'failed', trackedDownloadStatus: 'error', errorMessage: 'Disk full' }, 'failed', 'Disk full'],
      ['failedPending state', { trackedDownloadState: 'failedPending', trackedDownloadStatus: 'error' }, 'failed', null],
      ['status failed', { status: 'failed', errorMessage: 'Boom' }, 'failed', 'Boom'],
      ['a warning with a message on a download in progress', { status: 'warning', errorMessage: 'Slow' }, 'downloading', 'Slow'],
      ['a warning with a message on an unknown state', { status: 'warning', errorMessage: 'Slow', trackedDownloadState: 'somethingNew' }, 'other', 'Slow'],
      ['an unknown state', { trackedDownloadState: 'somethingNew' }, 'other', null],
    ])('maps %s', async (_name, over, state, message) => {
      const f = fakeFetch({ 'GET /radarr/api/v3/queue': wrap([{ ...base, ...over }]) });
      const [entry] = await createRadarrConnector(cfg, f.fetch).queue();
      expect(entry).toMatchObject({ state, message });
    });

    it('follows the pages until totalRecords is reached', async () => {
      const rec = (i: number) => ({ ...base, downloadId: `d${i}`, id: i });
      const f = fakeFetch({
        'GET /radarr/api/v3/queue': (c: { url: string }) =>
          c.url.includes('page=2') ? wrap(Array.from({ length: 50 }, (_, i) => rec(200 + i)), 250) : wrap(Array.from({ length: 200 }, (_, i) => rec(i)), 250),
      });
      const entries = await createRadarrConnector(cfg, f.fetch).queue();
      expect(entries).toHaveLength(250);
      expect(f.calls.map((c) => c.url)).toEqual(['/radarr/api/v3/queue?page=1&pageSize=200', '/radarr/api/v3/queue?page=2&pageSize=200']);
    });

    it('stops on an empty page even if totalRecords lies', async () => {
      const f = fakeFetch({ 'GET /radarr/api/v3/queue': (c: { url: string }) => (c.url.includes('page=1') ? wrap([base], 5) : wrap([], 5)) });
      expect(await createRadarrConnector(cfg, f.fetch).queue()).toHaveLength(1);
    });

    it('gives an undecidable ref a null refKey, never a shared sentinel', async () => {
      const { movieId: _movieId, ...noMovie } = base;
      const f = fakeFetch({ 'GET /radarr/api/v3/queue': wrap([{ ...noMovie, downloadId: 'a' }, { ...noMovie, downloadId: 'b' }]) });
      expect((await createRadarrConnector(cfg, f.fetch).queue()).map((e) => e.refKey)).toEqual([null, null]);
    });

    it('rejects a payload of the wrong shape', async () => {
      const f = fakeFetch({ 'GET /radarr/api/v3/queue': { records: 'LEAK' } });
      const err = await createRadarrConnector(cfg, f.fetch).queue().catch((e) => e);
      expect(err).toBeInstanceOf(ArrError);
      expect(String(err)).not.toContain('LEAK');
    });
  });

  describe('inspectDownload', () => {
    it('returns the received files with their real score, keeping the raw item', async () => {
      const f = fakeFetch({ 'GET /radarr/api/v3/manualimport': fixture('radarr/manualimport.json') });
      const files = await createRadarrConnector(cfg, f.fetch).inspectDownload('abc 1');
      expect(f.calls[0]!.url).toBe('/radarr/api/v3/manualimport?downloadId=abc+1');
      expect(files).toHaveLength(1);
      expect(files[0]).toMatchObject({
        name: 'Colony.2026.MULTi.VFF.4KLight.SDR.CUSTOM.WEBRip.DDP5.1.x265-[BATGirl]', sizeBytes: 4930453062, score: 125,
        customFormats: ['4K Light', 'FRENCH', 'MULTI'], refKey: 'radarr:movie:2714', episodeIds: [],
      });
      expect(files[0]!.rejections).toEqual([expect.stringContaining('Not a Custom Format upgrade')]);
      expect(files[0]!.raw).toEqual(fixture('radarr/manualimport.json')[0]);
    });
  });

  it('gives a received file with no movie a null refKey instead of failing', async () => {
    const { movie: _movie, ...orphan } = fixture('radarr/manualimport.json')[0];
    const f = fakeFetch({ 'GET /radarr/api/v3/manualimport': [orphan] });
    const [file] = await createRadarrConnector(cfg, f.fetch).inspectDownload('dl');
    expect(file!.refKey).toBeNull();
    await expect(createRadarrConnector(cfg, fakeFetch({ 'POST /radarr/api/v3/command': { id: 1 } }).fetch).forceImport('dl', [file!])).rejects.toBeInstanceOf(ArrError);
  });

  describe('forceImport', () => {
    const received = async (): Promise<ReceivedFile[]> =>
      createRadarrConnector(cfg, fakeFetch({ 'GET /radarr/api/v3/manualimport': fixture('radarr/manualimport.json') }).fetch).inspectDownload('dl');

    it('posts a ManualImport command with the candidates of the download', async () => {
      const f = fakeFetch({ 'POST /radarr/api/v3/command': { id: 1599296, status: 'queued' } });
      const out = await createRadarrConnector(cfg, f.fetch).forceImport('dl', await received());
      expect(out).toEqual({ commandId: 1599296 });
      const expected = fixture('radarr/import-command.json').body;
      expect(f.calls[0]).toMatchObject({ method: 'POST', url: '/radarr/api/v3/command' });
      expect(f.calls[0]!.body).toEqual({
        name: 'ManualImport', importMode: 'auto',
        files: [{ path: 'REDACTED', quality: expected.files[0].quality, languages: expected.files[0].languages, releaseGroup: 'BATGirl', indexerFlags: 0, downloadId: 'dl', movieId: 2714 }],
      });
    });

    it('refuses an empty list and a file that is not a manual import item', async () => {
      const f = fakeFetch({ 'POST /radarr/api/v3/command': { id: 1 } });
      const c = createRadarrConnector(cfg, f.fetch);
      await expect(c.forceImport('dl', [])).rejects.toBeInstanceOf(ArrError);
      const bad: ReceivedFile = { raw: 'x', name: 'n', sizeBytes: 1, score: 1, customFormats: [], rejections: [], refKey: 'k', episodeIds: [] };
      await expect(c.forceImport('dl', [bad])).rejects.toBeInstanceOf(ArrError);
      expect(f.calls).toHaveLength(0);
    });

    it('rejects a command response without an id', async () => {
      const f = fakeFetch({ 'POST /radarr/api/v3/command': { status: 'queued' } });
      await expect(createRadarrConnector(cfg, f.fetch).forceImport('dl', await received())).rejects.toBeInstanceOf(ArrError);
    });
  });

  it('reads a command status', async () => {
    const f = fakeFetch({ 'GET /radarr/api/v3/command/1599296': fixture('radarr/import-command.json') });
    expect(await createRadarrConnector(cfg, f.fetch).commandStatus(1599296)).toEqual({ status: 'started', result: 'unknown' });
    const g = fakeFetch({ 'GET /radarr/api/v3/command/2': { status: 'completed' } });
    expect(await createRadarrConnector(cfg, g.fetch).commandStatus(2)).toEqual({ status: 'completed', result: null });
  });

  it('grabs a release by guid and indexer only', async () => {
    const f = fakeFetch({ 'POST /radarr/api/v3/release': fixture('radarr/grab-response.json') });
    await createRadarrConnector(cfg, f.fetch).grab({ guid: 'guid-1', indexerId: 49 });
    expect(f.calls[0]).toMatchObject({ method: 'POST', url: '/radarr/api/v3/release', body: { guid: 'guid-1', indexerId: 49 } });
  });
});
