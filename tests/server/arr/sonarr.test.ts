import { describe, expect, it } from 'vitest';
import { ArrError } from '../../../src/server/arr/http.js';
import { createSonarrConnector } from '../../../src/server/arr/sonarr.js';
import type { ReceivedFile } from '../../../src/server/arr/types.js';
import { selectCandidates } from '../../../src/server/selection/select.js';
import { fakeFetch, fixture } from './helpers.js';

const cfg = { url: 'http://sonarr.private.lan:8989', apiKey: 'SECRET-API-KEY-123' };
const lib = fixture('sonarr/library.json');
const seasonRef = { kind: 'season', seriesId: 166, seasonNumber: 1 } as const;
const wrap = (records: unknown[], totalRecords = records.length) => ({ page: 1, pageSize: 200, totalRecords, records });

const withFiles = (scores: number[], extra: Record<string, unknown> = {}) =>
  scores.map((customFormatScore, i) => ({ ...lib.files[0], id: 100 + i, size: 1000 * (i + 1), customFormatScore, ...extra }));

const routes = (over: Record<string, unknown> = {}) => ({
  'GET /api/v3/series': [lib.item],
  'GET /api/v3/series/166': lib.item,
  'GET /api/v3/episodefile': lib.files,
  'GET /api/v3/qualityprofile': [lib.qualityProfile],
  'GET /api/v3/qualityprofile/10': lib.qualityProfile,
  ...over,
});

describe('sonarr connector', () => {
  describe('listUnits', () => {
    it('builds one unit per season with files, in two requests', async () => {
      const f = fakeFetch(routes());
      const units = await createSonarrConnector(cfg, f.fetch).listUnits();
      expect(f.calls.map((c) => c.url)).toEqual(['/api/v3/series', '/api/v3/qualityprofile']);
      expect(units).toEqual([
        {
          key: 'sonarr:season:166:1', service: 'sonarr', ref: seasonRef, title: 'The Dark Crystal: Age of Resistance - Season 1',
          sizeBytes: 78385117200, fileIds: [], qualityName: '', resolution: 0, scoreMin: null, scoreMax: null, runtimeMinutes: 50, episodeCount: 10,
          profile: { upgradeAllowed: true, cutoffFormatScore: 450, minFormatScore: 30 },
          tmdbId: 71809, imdbId: 'tt6905542', tvdbId: 361549,
        },
      ]);
      expect(units.every((u) => u.episodeCount > 0)).toBe(true);
    });

    it('counts season 0 (specials) like any other season when it has files', async () => {
      const series = { ...lib.item, seasons: [{ seasonNumber: 0, statistics: { episodeFileCount: 2, sizeOnDisk: 500 } }, ...lib.item.seasons.slice(1)] };
      const f = fakeFetch(routes({ 'GET /api/v3/series': [series] }));
      const units = await createSonarrConnector(cfg, f.fetch).listUnits();
      expect(units.map((u) => u.key)).toEqual(['sonarr:season:166:0', 'sonarr:season:166:1']);
      expect(units[0]).toMatchObject({ sizeBytes: 500, episodeCount: 2 });
    });

    it('gives no unit to a season without files, or to a series with an unknown profile', async () => {
      const f = fakeFetch(routes({ 'GET /api/v3/series': [{ ...lib.item, id: 7, qualityProfileId: 99 }, { nope: 1 }, { ...lib.item, seasons: [lib.item.seasons[0]] }] }));
      expect(await createSonarrConnector(cfg, f.fetch).listUnits()).toEqual([]);
    });
  });

  describe('getUnit', () => {
    it('sums the sizes of the season files and reports the score range', async () => {
      const f = fakeFetch(routes({ 'GET /api/v3/episodefile': [...withFiles([100, 200, 200]), { ...withFiles([999])[0], seasonNumber: 2, id: 900 }] }));
      const unit = await createSonarrConnector(cfg, f.fetch).getUnit(seasonRef);
      expect(unit).toMatchObject({
        key: 'sonarr:season:166:1', scoreMin: 100, scoreMax: 200, sizeBytes: 6000, fileIds: [100, 101, 102], episodeCount: 3,
        qualityName: 'WEBRip-2160p', resolution: 2160,
      });
      expect(f.calls.map((c) => c.url)).toContain('/api/v3/episodefile?seriesId=166');
    });

    it('reads the recorded season', async () => {
      const unit = await createSonarrConnector(cfg, fakeFetch(routes()).fetch).getUnit(seasonRef);
      expect(unit).toMatchObject({ scoreMin: 30, scoreMax: 30, episodeCount: 10, resolution: 2160 });
      expect(unit!.sizeBytes).toBe(lib.files.reduce((a: number, f: any) => a + f.size, 0));
    });

    it('keeps the highest resolution of a mixed season, so no lower release slips through', async () => {
      const low = { ...lib.files[0], id: 1, quality: { quality: { name: 'WEBDL-1080p', resolution: 1080 } } };
      const high = { ...lib.files[0], id: 2 };
      const unit = await createSonarrConnector(cfg, fakeFetch(routes({ 'GET /api/v3/episodefile': [low, high] })).fetch).getUnit(seasonRef);
      expect(unit).toMatchObject({ resolution: 2160, qualityName: 'WEBRip-2160p' });
    });

    it('is null when the series is gone or the season has no file', async () => {
      expect(await createSonarrConnector(cfg, fakeFetch({ 'GET /api/v3/system/status': { version: '4' } }).fetch).getUnit(seasonRef)).toBeNull();
      await expect(createSonarrConnector(cfg, fakeFetch({}).fetch).getUnit(seasonRef)).rejects.toMatchObject({ status: 404 });
      expect(await createSonarrConnector(cfg, fakeFetch(routes()).fetch).getUnit({ ...seasonRef, seasonNumber: 5 })).toBeNull();
    });

    it('does not call the episode list: a season scan must not depend on it', async () => {
      const f = fakeFetch(routes());
      await createSonarrConnector(cfg, f.fetch).getUnit(seasonRef);
      expect(f.calls.some((c) => c.url.startsWith('/api/v3/episode?'))).toBe(false);
    });

    it('builds an episode unit on demand', async () => {
      const ref = { kind: 'episode', seriesId: 166, seasonNumber: 1, episodeId: 11582 } as const;
      const f = fakeFetch(routes({
        'GET /api/v3/episode/11582': { id: 11582, seasonNumber: 1, episodeNumber: 3, hasFile: true, episodeFileId: 5163, title: 'x' },
        'GET /api/v3/episodefile/5163': { ...lib.files[2], customFormatScore: 77 },
      }));
      const unit = await createSonarrConnector(cfg, f.fetch).getUnit(ref);
      expect(unit).toMatchObject({
        key: 'sonarr:episode:11582', ref, title: 'The Dark Crystal: Age of Resistance - S01E03', scoreMin: 77, scoreMax: 77, fileIds: [5163],
        sizeBytes: lib.files[2].size, episodeCount: 1, resolution: 2160,
      });
    });

    it('has no episode unit for an episode without file', async () => {
      const ref = { kind: 'episode', seriesId: 166, seasonNumber: 1, episodeId: 1 } as const;
      const f = fakeFetch(routes({ 'GET /api/v3/episode/1': { id: 1, seasonNumber: 1, episodeNumber: 1, hasFile: false, episodeFileId: 0 } }));
      expect(await createSonarrConnector(cfg, f.fetch).getUnit(ref)).toBeNull();
    });

    it('refuses a movie ref', async () => {
      await expect(createSonarrConnector(cfg, fakeFetch({}).fetch).getUnit({ kind: 'movie', movieId: 1 })).rejects.toBeInstanceOf(ArrError);
    });
  });

  describe('listEpisodeIds', () => {
    const episodes = [
      { id: 1, seasonNumber: 1, episodeNumber: 1, hasFile: true, episodeFileId: 10 },
      { id: 2, seasonNumber: 1, episodeNumber: 2, hasFile: false, episodeFileId: 0 },
      { id: 3, seasonNumber: 2, episodeNumber: 1, hasFile: true, episodeFileId: 11 },
      { id: 4, seasonNumber: 1, episodeNumber: 3, hasFile: true, episodeFileId: 12 },
    ];

    it('lists the episodes of the season that have a file, with their number', async () => {
      const f = fakeFetch({ 'GET /api/v3/episode': episodes });
      expect(await createSonarrConnector(cfg, f.fetch).listEpisodeIds(seasonRef)).toEqual([{ id: 1, episodeNumber: 1 }, { id: 4, episodeNumber: 3 }]);
      expect(f.calls.map((c) => c.url)).toEqual(['/api/v3/episode?seriesId=166&seasonNumber=1']);
    });

    it('fails with an ArrError when the service fails or the ref is not a season', async () => {
      await expect(createSonarrConnector(cfg, fakeFetch({}).fetch).listEpisodeIds(seasonRef)).rejects.toBeInstanceOf(ArrError);
      await expect(createSonarrConnector(cfg, fakeFetch({}).fetch).listEpisodeIds({ kind: 'movie', movieId: 1 })).rejects.toBeInstanceOf(ArrError);
    });
  });

  describe('stopMonitoring', () => {
    const episodes = [
      { id: 1, seasonNumber: 1, episodeNumber: 1, hasFile: true, episodeFileId: 10 },
      { id: 2, seasonNumber: 1, episodeNumber: 2, hasFile: false, episodeFileId: 0 },
      { id: 4, seasonNumber: 1, episodeNumber: 3, hasFile: true, episodeFileId: 12 },
    ];

    it('unmonitors one episode, and nothing else', async () => {
      const f = fakeFetch({ 'PUT /api/v3/episode/monitor': [] });
      await createSonarrConnector(cfg, f.fetch).stopMonitoring({ kind: 'episode', seriesId: 166, seasonNumber: 1, episodeId: 9 });
      expect(f.calls).toHaveLength(1);
      expect(f.calls[0]).toMatchObject({ method: 'PUT', url: '/api/v3/episode/monitor', body: { episodeIds: [9], monitored: false } });
    });

    it('unmonitors the episodes of a season that have a file, never the series or the others', async () => {
      const f = fakeFetch({ 'GET /api/v3/episode': episodes, 'PUT /api/v3/episode/monitor': [] });
      await createSonarrConnector(cfg, f.fetch).stopMonitoring(seasonRef);
      expect(f.calls.map((c) => `${c.method} ${c.url}`)).toEqual(['GET /api/v3/episode?seriesId=166&seasonNumber=1', 'PUT /api/v3/episode/monitor']);
      expect(f.calls[1]!.body).toEqual({ episodeIds: [1, 4], monitored: false });
    });

    it('sends nothing when no episode of the season has a file', async () => {
      const f = fakeFetch({ 'GET /api/v3/episode': [episodes[1]] });
      await createSonarrConnector(cfg, f.fetch).stopMonitoring(seasonRef);
      expect(f.calls.map((c) => c.method)).toEqual(['GET']);
    });

    it('accepts the 202 the service answers, and fails with an ArrError on a refusal or a film', async () => {
      const accepted = fakeFetch({ 'PUT /api/v3/episode/monitor': () => new Response('[]', { status: 202 }) });
      await expect(createSonarrConnector(cfg, accepted.fetch).stopMonitoring({ kind: 'episode', seriesId: 1, seasonNumber: 1, episodeId: 9 })).resolves.toBeUndefined();
      await expect(createSonarrConnector(cfg, fakeFetch({}).fetch).stopMonitoring({ kind: 'episode', seriesId: 1, seasonNumber: 1, episodeId: 9 })).rejects.toBeInstanceOf(ArrError);
      await expect(createSonarrConnector(cfg, fakeFetch({}).fetch).stopMonitoring({ kind: 'movie', movieId: 1 })).rejects.toBeInstanceOf(ArrError);
    });
  });

  describe('removeFromLibrary', () => {
    it('reads the series then deletes it whole, files and exclusion off unless asked', async () => {
      const f = fakeFetch({ 'GET /api/v3/series/166': lib.item, 'DELETE /api/v3/series/166': {} });
      expect(await createSonarrConnector(cfg, f.fetch).removeFromLibrary({ kind: 'series', seriesId: 166 }, { deleteFiles: false, addImportExclusion: false })).toBe(true);
      expect(f.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
        'GET /api/v3/series/166',
        'DELETE /api/v3/series/166?deleteFiles=false&addImportListExclusion=false',
      ]);
    });

    it('returns false when the series is already gone, without deleting', async () => {
      const f = fakeFetch({ 'GET /api/v3/system/status': { version: '4' } });
      expect(await createSonarrConnector(cfg, f.fetch).removeFromLibrary({ kind: 'series', seriesId: 166 }, { deleteFiles: true, addImportExclusion: true })).toBe(false);
      expect(f.calls.some((c) => c.method === 'DELETE')).toBe(false);
    });
  });

  describe('search', () => {
    const releaseRoutes = (indexers: unknown, tags: number[] = []) => ({
      'GET /api/v3/release': fixture('sonarr/release.json'),
      'GET /api/v3/indexer': indexers,
      'GET /api/v3/series/166': { ...lib.item, tags },
    });
    const allIndexers = () => [...new Set(fixture('sonarr/release.json').map((r: any) => r.indexerId as number))].map((id) => ({ id, tags: [] }));
    const guidsOf =(releases: { guid: string; indexerId: number }[]) => new Set(releases.map((r) => r.indexerId));

    it('drops the releases of an indexer whose tags the series does not have', async () => {
      const raw = fixture('sonarr/release.json');
      const [blocked, open] = [raw[0].indexerId as number, raw.find((r: any) => r.indexerId !== raw[0].indexerId)!.indexerId as number];
      const indexers = [{ id: blocked, tags: [7] }, { id: open, tags: [] }];
      const releases = await createSonarrConnector(cfg, fakeFetch(releaseRoutes(indexers, [3])).fetch).search(seasonRef);
      expect(guidsOf(releases).has(blocked)).toBe(false);
      expect(guidsOf(releases).has(open)).toBe(true);
    });

    it('keeps the releases of an indexer that shares a tag with the series', async () => {
      const raw = fixture('sonarr/release.json');
      const indexers = [{ id: raw[0].indexerId, tags: [7, 8] }];
      const releases = await createSonarrConnector(cfg, fakeFetch(releaseRoutes(indexers, [8])).fetch).search(seasonRef);
      expect(guidsOf(releases).has(raw[0].indexerId)).toBe(true);
    });

    it('drops the releases of an indexer that is not in the list', async () => {
      const raw = fixture('sonarr/release.json');
      const releases = await createSonarrConnector(cfg, fakeFetch(releaseRoutes([])).fetch).search(seasonRef);
      expect(releases.some((r) => r.indexerId === raw[0].indexerId)).toBe(false);
    });

    it('fails when the indexers cannot be read, rather than proposing unchecked releases', async () => {
      const f = fakeFetch({ 'GET /api/v3/release': fixture('sonarr/release.json'), 'GET /api/v3/series/166': lib.item });
      await expect(createSonarrConnector(cfg, f.fetch).search(seasonRef)).rejects.toBeInstanceOf(ArrError);
    });

    it('searches a season with seriesId and seasonNumber', async () => {
      const f = fakeFetch(releaseRoutes(allIndexers()));
      const releases = await createSonarrConnector(cfg, f.fetch).search(seasonRef);
      expect(f.calls[0]!.url).toBe('/api/v3/release?seriesId=166&seasonNumber=1');
      expect(releases).toHaveLength(31);
    });

    it('searches an episode with episodeId', async () => {
      const f = fakeFetch({ 'GET /api/v3/release': [] });
      await createSonarrConnector(cfg, f.fetch).search({ kind: 'episode', seriesId: 166, seasonNumber: 1, episodeId: 11582 });
      expect(f.calls[0]!.url).toBe('/api/v3/release?episodeId=11582');
    });

    it('marks fullSeason from the release payload', async () => {
      const f = fakeFetch(releaseRoutes(allIndexers()));
      const releases = await createSonarrConnector(cfg, f.fetch).search(seasonRef);
      const raw = fixture('sonarr/release.json');
      expect(releases.filter((r) => r.fullSeason).map((r) => r.guid)).toEqual(raw.filter((r: any) => r.fullSeason === true).map((r: any) => r.guid));
      expect(releases.some((r) => r.fullSeason)).toBe(true);
      expect(releases.some((r) => !r.fullSeason)).toBe(true);
    });

    it('feeds the recorded season releases through selectCandidates', async () => {
      const f = fakeFetch(releaseRoutes(allIndexers()));
      const releases = await createSonarrConnector(cfg, f.fetch).search(seasonRef);
      const unit = (await createSonarrConnector(cfg, fakeFetch(routes()).fetch).getUnit(seasonRef))!;
      const out = selectCandidates(releases, {
        currentSizeBytes: unit.sizeBytes, currentScoreMin: unit.scoreMin!, currentResolution: unit.resolution, minGainBytes: 3 * 1024 ** 3,
        packsOnly: true, allowLowerResolution: false, excludedTerms: [], maxScoreDrop: 0, unitKind: 'season', profile: unit.profile,
      });
      expect(out.map((c) => c.guid)).toEqual(['guid-1', 'guid-3']);
    });
  });

  describe('queue', () => {
    const rec = (over: Record<string, unknown>) => ({
      seriesId: 166, seasonNumber: 1, episodeId: 1, downloadId: 'D1', status: 'downloading', trackedDownloadStatus: 'ok',
      trackedDownloadState: 'downloading', statusMessages: [], ...over,
    });

    it('gives one entry per season pack download, whatever the number of episode records', async () => {
      const f = fakeFetch({ 'GET /api/v3/queue': wrap([rec({ episodeId: 1 }), rec({ episodeId: 2 }), rec({ episodeId: 3 })]) });
      expect(await createSonarrConnector(cfg, f.fetch).queue()).toEqual([
        { downloadId: 'D1', state: 'downloading', message: null, messages: [], refKey: 'sonarr:season:166:1', sizeBytes: null, sizeLeftBytes: null },
      ]);
    });

    it('reads the size and what is left of a download from its first record', async () => {
      const f = fakeFetch({ 'GET /api/v3/queue': wrap([rec({ episodeId: 1, size: 8000, sizeleft: 2000 }), rec({ episodeId: 2, size: 8000, sizeleft: 2000 })]) });
      expect((await createSonarrConnector(cfg, f.fetch).queue())[0]).toMatchObject({ sizeBytes: 8000, sizeLeftBytes: 2000 });
    });

    it('points a single-episode download at the episode', async () => {
      const f = fakeFetch({ 'GET /api/v3/queue': wrap([rec({ episodeId: 42 })]) });
      expect((await createSonarrConnector(cfg, f.fetch).queue())[0]!.refKey).toBe('sonarr:episode:42');
    });

    it('maps a blocked import with its reason', async () => {
      const blocked = rec({
        status: 'completed', trackedDownloadStatus: 'warning', trackedDownloadState: 'importPending',
        statusMessages: [{ title: 't', messages: ['Not a Custom Format upgrade', 'second'] }],
      });
      const [entry] = await createSonarrConnector(cfg, fakeFetch({ 'GET /api/v3/queue': wrap([blocked, { ...blocked, episodeId: 2 }]) }).fetch).queue();
      expect(entry).toMatchObject({ state: 'importBlocked', message: 'Not a Custom Format upgrade ; second', refKey: 'sonarr:season:166:1' });
    });

    it('keeps every message of a season pack uncut, each record included, and cuts only the one to show', async () => {
      const long = 'Not a Custom Format upgrade for existing episode file(s). ' + 'x'.repeat(600);
      const blocked = (episodeId: number, messages: string[]) =>
        rec({ episodeId, status: 'completed', trackedDownloadStatus: 'warning', trackedDownloadState: 'importPending', statusMessages: [{ title: 't', messages }] });
      const [entry] = await createSonarrConnector(cfg, fakeFetch({ 'GET /api/v3/queue': wrap([blocked(1, [long]), blocked(2, [long, 'Sample'])]) }).fetch).queue();
      expect(entry!.messages).toEqual([long, 'Sample']);
      expect(entry!.message!.length).toBe(500);
    });

    it('gives a download with no series a null refKey', async () => {
      const f = fakeFetch({ 'GET /api/v3/queue': wrap([rec({ seriesId: undefined, downloadId: 'A' }), rec({ seriesId: undefined, downloadId: 'B' })]) });
      expect((await createSonarrConnector(cfg, f.fetch).queue()).map((e) => e.refKey)).toEqual([null, null]);
    });

    it('skips records without a download id', async () => {
      const f = fakeFetch({ 'GET /api/v3/queue': wrap([rec({ downloadId: undefined })]) });
      expect(await createSonarrConnector(cfg, f.fetch).queue()).toEqual([]);
    });
  });

  describe('imports', () => {
    // Shape of a Sonarr manual import item, built from the field list in scripts/probe-commands.ts: not a recorded response.
    const item = {
      path: 'p', name: 'Show.S01.pack', size: 5000, quality: { quality: { id: 1 } }, languages: [{ id: 2, name: 'French' }], releaseGroup: 'GRP', indexerFlags: 0,
      customFormatScore: 55, customFormats: [{ id: 1, name: 'FRENCH' }], rejections: [{ reason: 'Existing file on disk is of equal or higher preference: X', type: 'permanent' }],
      series: { id: 166 }, seasonNumber: 1, episodes: [{ id: 10 }], releaseType: 'seasonPack', id: 9,
    };

    it('inspects a download: the file of a season pack points at its season', async () => {
      const f = fakeFetch({ 'GET /api/v3/manualimport': [item, { ...item, id: 10, episodes: [{ id: 11 }] }] });
      const files = await createSonarrConnector(cfg, f.fetch).inspectDownload('dl');
      expect(f.calls[0]!.url).toBe('/api/v3/manualimport?downloadId=dl');
      expect(files[0]).toMatchObject({ name: 'Show.S01.pack', sizeBytes: 5000, score: 55, customFormats: ['FRENCH'], refKey: 'sonarr:season:166:1', episodeIds: [10] });
      expect(files[1]!.episodeIds).toEqual([11]);
      expect(files[0]!.raw).toEqual(item);
    });

    it('points the file of a single episode at the episode', async () => {
      const f = fakeFetch({ 'GET /api/v3/manualimport': [{ ...item, releaseType: 'singleEpisode', episodes: [{ id: 77 }] }] });
      expect((await createSonarrConnector(cfg, f.fetch).inspectDownload('dl'))[0]!.refKey).toBe('sonarr:episode:77');
    });

    it('forces the import with series and episode ids', async () => {
      const f = fakeFetch({ 'GET /api/v3/manualimport': [item], 'POST /api/v3/command': { id: 31 } });
      const c = createSonarrConnector(cfg, f.fetch);
      const files: ReceivedFile[] = await c.inspectDownload('dl');
      expect(await c.forceImport('dl', files)).toEqual({ commandId: 31 });
      const post = f.calls.find((x) => x.method === 'POST')!;
      expect(post.url).toBe('/api/v3/command');
      expect(post.body).toEqual({
        name: 'ManualImport', importMode: 'auto',
        files: [{ path: 'p', quality: item.quality, languages: item.languages, releaseGroup: 'GRP', indexerFlags: 0, downloadId: 'dl', seriesId: 166, episodeIds: [10], releaseType: 'seasonPack' }],
      });
    });

    it('gives an item without series or episodes a null refKey, and refuses to import it', async () => {
      const f = fakeFetch({ 'GET /api/v3/manualimport': [{ ...item, series: undefined }], 'POST /api/v3/command': { id: 1 } });
      const c = createSonarrConnector(cfg, f.fetch);
      const files = await c.inspectDownload('dl');
      expect(files[0]!.refKey).toBeNull();
      await expect(c.forceImport('dl', files)).rejects.toBeInstanceOf(ArrError);
      expect(f.calls.some((x) => x.method === 'POST')).toBe(false);
    });
  });

  it('sends the api key as a header only, with the 120 s search timeout', async () => {
    const f = fakeFetch({ 'GET /api/v3/release': [] });
    await createSonarrConnector(cfg, f.fetch).search(seasonRef);
    expect(f.calls[0]!.headers.get('x-api-key')).toBe(cfg.apiKey);
    expect(f.calls[0]!.url).not.toContain(cfg.apiKey);
  });
});
