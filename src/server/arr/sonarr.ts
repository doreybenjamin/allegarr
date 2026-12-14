import { z } from 'zod';
import { createCore, importedDownloadIds, isRecord, LIBRARY_TIMEOUT_MS, type Json, type QueueRecord } from './core.js';
import { ArrError, unexpectedResponse, type ArrConfig } from './http.js';
import { parseShape } from './map.js';
import { arrMediaIds } from '../library/media-ids.js';
import { seasonTitle } from './season-title.js';
import type { ArrConnector, LibraryProfile, LibraryUnit, UnitRef } from './types.js';

const num = z.number().finite();
const qualitySchema = z.object({ quality: z.object({ name: z.string().nullish(), resolution: num.nullish() }).nullish() }).nullish();

// `GET series` gives the size and the number of files of each season, but no score and no quality.
const seriesSchema = z.object({
  id: num,
  title: z.string(),
  runtime: num.nullish(),
  qualityProfileId: num,
  tmdbId: num.nullish(),
  tvdbId: num.nullish(),
  imdbId: z.union([z.string(), num]).nullish(),
  seasons: z.array(
    z.object({
      seasonNumber: num,
      statistics: z.object({ episodeFileCount: num.nullish(), sizeOnDisk: num.nullish() }).nullish(),
    }),
  ),
});
type Series = z.infer<typeof seriesSchema>;

const fileSchema = z.object({ id: num, seasonNumber: num.nullish(), size: num, customFormatScore: num.nullish(), quality: qualitySchema });
type EpisodeFile = z.infer<typeof fileSchema>;

const episodeSchema = z.object({ id: num, seasonNumber: num, episodeNumber: num, hasFile: z.boolean(), episodeFileId: num.nullish() });

const seasonKey = (seriesId: number, seasonNumber: number) => `sonarr:season:${seriesId}:${seasonNumber}`;
const episodeKey = (episodeId: number) => `sonarr:episode:${episodeId}`;
const pad = (n: number) => String(n).padStart(2, '0');


const incompatible = () => new ArrError('http', 'Unit incompatible with Sonarr');

/** Season pack when several episodes share the download, the episode otherwise. */
function refKeyOf(seriesId: number | null | undefined, seasonNumber: number | null | undefined, episodeIds: number[], seasonWide: boolean): string | null {
  if (seriesId == null) return null;
  if (!seasonWide && episodeIds.length === 1) return episodeKey(episodeIds[0]!);
  return seasonNumber == null ? null : seasonKey(seriesId, seasonNumber);
}

const numbers = (v: unknown): number[] => (Array.isArray(v) ? v.flatMap((x) => (isRecord(x) && typeof x.id === 'number' ? [x.id] : [])) : []);

function manualItem(item: Json): { seriesId: number; seasonNumber: number | null; episodeIds: number[]; releaseType: unknown } {
  const series = item.series;
  const seriesId = isRecord(series) ? series.id : undefined;
  const episodeIds = numbers(item.episodes);
  if (typeof seriesId !== 'number' || episodeIds.length === 0) throw unexpectedResponse();
  return { seriesId, seasonNumber: typeof item.seasonNumber === 'number' ? item.seasonNumber : null, episodeIds, releaseType: item.releaseType };
}

function fileStats(files: EpisodeFile[]) {
  // A mixed season is described by its best file: a release below it is a lower resolution.
  const best = files.reduce((a, b) => ((b.quality?.quality?.resolution ?? 0) > (a.quality?.quality?.resolution ?? 0) ? b : a));
  const scores = files.map((f) => f.customFormatScore ?? 0);
  return {
    ids: files.map((f) => f.id),
    size: files.reduce((sum, f) => sum + f.size, 0),
    qualityName: best.quality?.quality?.name ?? '',
    resolution: best.quality?.quality?.resolution ?? 0,
    scoreMin: Math.min(...scores),
    scoreMax: Math.max(...scores),
  };
}

export function createSonarrConnector(cfg: ArrConfig, fetchImpl?: typeof fetch): ArrConnector {
  const core = createCore(cfg, fetchImpl, {
    service: 'sonarr',
    releaseQuery(ref: UnitRef): Record<string, string> {
      if (ref.kind === 'season') return { seriesId: String(ref.seriesId), seasonNumber: String(ref.seasonNumber) };
      if (ref.kind === 'episode') return { episodeId: String(ref.episodeId) };
      throw incompatible();
    },
    ownerPath(ref: UnitRef) {
      if (ref.kind === 'movie') throw incompatible();
      return `series/${ref.seriesId}`;
    },
    queueRefKey: (group: QueueRecord[]) => {
      const first = group[0]!;
      const episodeIds = [...new Set(group.flatMap((r) => (r.episodeId == null ? [] : [r.episodeId])))];
      return refKeyOf(first.seriesId, first.seasonNumber, episodeIds, false);
    },
    manualRefKey: (item) => {
      const series = isRecord(item.series) ? item.series.id : undefined;
      return refKeyOf(typeof series === 'number' ? series : null, typeof item.seasonNumber === 'number' ? item.seasonNumber : null, numbers(item.episodes), item.releaseType === 'seasonPack');
    },
    manualEpisodeIds: (item) => numbers(item.episodes),
    // Unverified against a real Sonarr (docs/probe-results.md): built like the verified Radarr body, with seriesId, episodeIds and releaseType.
    importFile: (item, downloadId) => {
      const m = manualItem(item);
      return {
        path: item.path,
        quality: item.quality,
        languages: item.languages,
        releaseGroup: item.releaseGroup,
        indexerFlags: item.indexerFlags,
        downloadId,
        seriesId: m.seriesId,
        episodeIds: m.episodeIds,
        releaseType: item.releaseType,
      };
    },
  });

  const seasonUnit = (s: Series, seasonNumber: number, profile: LibraryProfile, d: Partial<ReturnType<typeof fileStats>> & { episodeCount: number; size: number }): LibraryUnit => {
    const ids = arrMediaIds(s);
    return {
      key: seasonKey(s.id, seasonNumber),
      service: 'sonarr',
      ref: { kind: 'season', seriesId: s.id, seasonNumber },
      title: seasonTitle(s.title, seasonNumber),
      sizeBytes: d.size,
      fileIds: d.ids ?? [],
      qualityName: d.qualityName ?? '',
      resolution: d.resolution ?? 0,
      scoreMin: d.scoreMin ?? null,
      scoreMax: d.scoreMax ?? null,
      runtimeMinutes: s.runtime ?? null,
      episodeCount: d.episodeCount,
      profile,
      tmdbId: ids.tmdbId,
      imdbId: ids.imdbId,
      tvdbId: ids.tvdbId,
    };
  };

  /** The episodes of the season that have a file, read as documented (see `listEpisodeIds` below). */
  async function seasonEpisodeIds(seriesId: number, seasonNumber: number): Promise<number[]> {
    const raw = await core.get('episode', { seriesId, seasonNumber });
    if (!Array.isArray(raw)) throw unexpectedResponse();
    return raw
      .map((e) => parseShape(episodeSchema, e))
      .filter((e) => e.seasonNumber === seasonNumber && e.hasFile)
      .map((e) => e.id);
  }

  // `airDateUtc` and `seasonNumber` of an episode, `status` of a series: read from the source of Sonarr (EpisodeResource,
  // SeriesResource, develop).
  const airingSchema = z.object({ id: num, seasonNumber: num, hasFile: z.boolean(), airDateUtc: z.string().nullish() });

  /** The series as read, and the episodes of its seasons that are not over. A season is over once every episode has aired. */
  async function onAir(seriesId: number, now: Date) {
    const raw = await core.orGone(core.get(`series/${seriesId}`));
    if (raw === null) throw new ArrError('http', 'This series is no longer in Sonarr.');
    if (!isRecord(raw) || typeof raw.status !== 'string' || !Array.isArray(raw.seasons)) throw unexpectedResponse();
    const ongoing = raw.status === 'continuing' || raw.status === 'upcoming';
    if (!ongoing) return { series: raw, seasons: raw.seasons as unknown[], ongoing, airing: [] as number[], episodes: [] };
    const list = await core.get('episode', { seriesId });
    if (!Array.isArray(list)) throw unexpectedResponse();
    const all = list.map((e) => parseShape(airingSchema, e));
    const aired = (e: { airDateUtc?: string | null }) => !!e.airDateUtc && Date.parse(e.airDateUtc) <= now.getTime();
    const airing = (raw.seasons as unknown[]).flatMap((season) => {
      if (!isRecord(season) || typeof season.seasonNumber !== 'number' || season.seasonNumber < 1) return [];
      const own = all.filter((e) => e.seasonNumber === season.seasonNumber);
      return own.length === 0 || own.some((e) => !aired(e)) ? [season.seasonNumber] : [];
    });
    const episodes = all.filter((e) => airing.includes(e.seasonNumber)).map((e) => ({ id: e.id, wanted: aired(e) && !e.hasFile }));
    return { series: raw, seasons: raw.seasons as unknown[], ongoing, airing, episodes };
  }

  return {
    ...core.shared,

    async airingSeasons(seriesId, now) {
      return (await onAir(seriesId, now)).airing;
    },

    async followSeries({ seriesId, tvdbId }, now) {
      const { series, seasons, ongoing, airing, episodes } = await onAir(seriesId, now);
      if (tvdbId !== null && series.tvdbId !== tvdbId) throw new ArrError('http', 'This series is no longer in Sonarr.');
      if (!ongoing) return null;
      // Turning a season on turns its episodes on (SeriesService.UpdateSeries); a season already on says nothing of them, hence the next call.
      await core.put(`series/${seriesId}`, {
        ...series,
        monitored: true,
        monitorNewItems: 'all',
        seasons: seasons.map((season) => (isRecord(season) && airing.includes(season.seasonNumber as number) ? { ...season, monitored: true } : season)),
      });
      if (episodes.length > 0) await core.put('episode/monitor', { episodeIds: episodes.map((e) => e.id), monitored: true });
      const wanted = episodes.filter((e) => e.wanted).map((e) => e.id);
      if (wanted.length > 0) await core.command({ name: 'EpisodeSearch', episodeIds: wanted });
      return { seasons: airing, searched: wanted.length };
    },

    // Read from the source of Sonarr (EpisodeController, develop), not yet tried on a real instance: the service answers 202.
    // Never the series nor the season flag: the episodes to come must stay monitored.
    async stopMonitoring(ref) {
      if (ref.kind === 'movie') throw incompatible();
      const episodeIds = ref.kind === 'episode' ? [ref.episodeId] : await seasonEpisodeIds(ref.seriesId, ref.seasonNumber);
      if (episodeIds.length === 0) return;
      await core.put('episode/monitor', { episodeIds, monitored: false });
    },

    async importDownloadIds(ref, fileIds) {
      if (ref.kind === 'movie') throw incompatible();
      return importedDownloadIds(await core.get('history/series', { seriesId: ref.seriesId, seasonNumber: ref.seasonNumber }), fileIds);
    },

    async titleState(ref) {
      if (ref.kind !== 'series') throw incompatible();
      return core.titleState('series', 'seriesId', ref.seriesId, (raw) => isRecord(raw.statistics) && raw.statistics.episodeFileCount === 0);
    },

    async removeFromLibrary(ref, options, beforeDelete) {
      if (ref.kind !== 'series') throw incompatible();
      const existing = await core.orGone(core.get(`series/${ref.seriesId}`));
      if (existing === null) return false;
      beforeDelete?.(core.titleIds(existing));
      await core.del(`series/${ref.seriesId}`, { deleteFiles: options.deleteFiles, addImportListExclusion: options.addImportExclusion });
      return true;
    },

    async listUnits() {
      const [rawSeries, { profiles }] = await Promise.all([core.get('series', {}, LIBRARY_TIMEOUT_MS), core.profiles()]);
      if (!Array.isArray(rawSeries)) throw unexpectedResponse();
      const units: LibraryUnit[] = [];
      for (const raw of rawSeries) {
        const parsed = seriesSchema.safeParse(raw);
        if (!parsed.success) continue;
        const profile = profiles.get(parsed.data.qualityProfileId);
        if (!profile) continue;
        for (const season of parsed.data.seasons) {
          const files = season.statistics?.episodeFileCount ?? 0;
          if (files <= 0) continue;
          units.push(seasonUnit(parsed.data, season.seasonNumber, profile, { size: season.statistics?.sizeOnDisk ?? 0, episodeCount: files }));
        }
      }
      return units;
    },

    // Unverified against a real Sonarr: the episode list endpoint is read as documented, with the shape of the episode schema.
    async listEpisodeIds(ref) {
      if (ref.kind !== 'season') throw incompatible();
      const raw = await core.get('episode', { seriesId: ref.seriesId, seasonNumber: ref.seasonNumber });
      if (!Array.isArray(raw)) throw unexpectedResponse();
      return raw
        .map((e) => parseShape(episodeSchema, e))
        .filter((e) => e.seasonNumber === ref.seasonNumber && e.hasFile)
        .map((e) => ({ id: e.id, episodeNumber: e.episodeNumber }));
    },

    async getUnit(ref) {
      if (ref.kind === 'movie') throw incompatible();
      const rawSeries = await core.orGone(core.get(`series/${ref.seriesId}`));
      if (rawSeries === null) return null;
      const series = parseShape(seriesSchema, rawSeries);

      if (ref.kind === 'season') {
        const [rawFiles, loaded] = await Promise.all([core.get('episodefile', { seriesId: ref.seriesId }), core.profile(series.qualityProfileId)]);
        if (!Array.isArray(rawFiles)) throw unexpectedResponse();
        const files = rawFiles.map((f) => parseShape(fileSchema, f)).filter((f) => f.seasonNumber === ref.seasonNumber);
        if (files.length === 0) return null;
        const stats = fileStats(files);
        return seasonUnit(series, ref.seasonNumber, loaded.profile, { ...stats, episodeCount: files.length });
      }

      const rawEpisode = await core.orGone(core.get(`episode/${ref.episodeId}`));
      if (rawEpisode === null) return null;
      const episode = parseShape(episodeSchema, rawEpisode);
      if (!episode.hasFile || !episode.episodeFileId) return null;
      const [rawFile, loaded] = await Promise.all([core.orGone(core.get(`episodefile/${episode.episodeFileId}`)), core.profile(series.qualityProfileId)]);
      if (rawFile === null) return null;
      const stats = fileStats([parseShape(fileSchema, rawFile)]);
      return {
        key: episodeKey(episode.id),
        service: 'sonarr',
        ref,
        title: `${series.title} - S${pad(episode.seasonNumber)}E${pad(episode.episodeNumber)}`,
        sizeBytes: stats.size,
        fileIds: stats.ids,
        qualityName: stats.qualityName,
        resolution: stats.resolution,
        scoreMin: stats.scoreMin,
        scoreMax: stats.scoreMax,
        runtimeMinutes: series.runtime ?? null,
        episodeCount: 1,
        profile: loaded.profile,
      };
    },
  };
}
