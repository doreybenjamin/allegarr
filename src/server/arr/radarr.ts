import { z } from 'zod';
import { createCore, importedDownloadIds, isRecord, LIBRARY_TIMEOUT_MS, type Json, type QueueRecord } from './core.js';
import { ArrError, unexpectedResponse, type ArrConfig } from './http.js';
import { parseShape } from './map.js';
import { arrMediaIds } from '../library/media-ids.js';
import type { ArrConnector, LibraryProfile, LibraryUnit, UnitRef } from './types.js';

const num = z.number().finite();
const qualitySchema = z.object({ quality: z.object({ name: z.string().nullish(), resolution: num.nullish() }).nullish() }).nullish();

// Listing a library does not carry the score of the file: `movieFile` has none (docs/probe-results.md).
const listedMovieSchema = z.object({
  id: num,
  title: z.string(),
  year: num.nullish(),
  hasFile: z.boolean(),
  runtime: num.nullish(),
  qualityProfileId: num,
  movieFileId: num.nullish(),
  sizeOnDisk: num.nullish(),
  tmdbId: num.nullish(),
  imdbId: z.union([z.string(), num]).nullish(),
  movieFile: z.object({ id: num, size: num, quality: qualitySchema }).nullish(),
});
type Movie = z.infer<typeof listedMovieSchema>;

const fileSchema = z.object({
  id: num,
  movieId: num.nullish(),
  size: num,
  customFormatScore: num.nullish(),
  customFormats: z.array(z.object({ id: num })).nullish(),
  quality: qualitySchema,
});

const titleOf = (m: Movie) => (m.year ? `${m.title} (${m.year})` : m.title);
const keyOf = (movieId: number) => `radarr:movie:${movieId}`;

/**
 * The file's score. A non-zero score from `moviefile` is the one Radarr calculated. A 0 next to listed formats is the
 * column left stale on the movie list: the note is then the sum of the profile points for the formats it knows.
 * With no formats, a missing score stays unknown, and a stored zero stays zero.
 */
function movieFileScore(file: { customFormatScore?: number | null; customFormats?: { id: number }[] | null }, formatScores: Map<number, number>): number | null {
  if (typeof file.customFormatScore === 'number' && file.customFormatScore !== 0) return file.customFormatScore;
  const known = (file.customFormats ?? []).filter((format) => formatScores.has(format.id));
  if (known.length > 0) return known.reduce((sum, format) => sum + (formatScores.get(format.id) ?? 0), 0);
  return file.customFormatScore ?? null;
}

function scoreRange(scores: (number | null)[] | null): { min: number | null; max: number | null } {
  const known = scores?.filter((score): score is number => score !== null) ?? [];
  if (known.length === 0) return { min: null, max: null };
  return { min: Math.min(...known), max: Math.max(...known) };
}

function toUnit(m: Movie, profile: LibraryProfile, files: { ids: number[]; size: number; quality: z.infer<typeof qualitySchema>; scores: (number | null)[] | null }): LibraryUnit {
  const range = scoreRange(files.scores);
  const ids = arrMediaIds(m);
  return {
    key: keyOf(m.id),
    service: 'radarr',
    ref: { kind: 'movie', movieId: m.id },
    title: titleOf(m),
    sizeBytes: files.size,
    fileIds: files.ids,
    qualityName: files.quality?.quality?.name ?? '',
    resolution: files.quality?.quality?.resolution ?? 0,
    scoreMin: range.min,
    scoreMax: range.max,
    runtimeMinutes: m.runtime ?? null,
    episodeCount: 1,
    profile,
    tmdbId: ids.tmdbId,
    imdbId: ids.imdbId,
    tvdbId: ids.tvdbId,
  };
}

const idOf = (item: Json, key: 'movie'): number => {
  const owner = item[key];
  const id = isRecord(owner) ? owner.id : undefined;
  if (typeof id !== 'number' || !Number.isFinite(id)) throw unexpectedResponse();
  return id;
};

export function createRadarrConnector(cfg: ArrConfig, fetchImpl?: typeof fetch): ArrConnector {
  const core = createCore(cfg, fetchImpl, {
    service: 'radarr',
    releaseQuery(ref: UnitRef) {
      if (ref.kind !== 'movie') throw new ArrError('http', 'Unit incompatible with Radarr');
      return { movieId: String(ref.movieId) };
    },
    ownerPath(ref: UnitRef) {
      if (ref.kind !== 'movie') throw new ArrError('http', 'Unit incompatible with Radarr');
      return `movie/${ref.movieId}`;
    },
    queueRefKey: (group: QueueRecord[]) => (group[0]?.movieId != null ? keyOf(group[0].movieId) : null),
    manualRefKey: (item) => (isRecord(item.movie) && typeof item.movie.id === 'number' ? keyOf(item.movie.id) : null),
    manualEpisodeIds: () => [],
    importFile: (item, downloadId) => ({
      path: item.path,
      quality: item.quality,
      languages: item.languages,
      releaseGroup: item.releaseGroup,
      indexerFlags: item.indexerFlags,
      downloadId,
      ...(typeof item.folderName === 'string' ? { folderName: item.folderName } : {}),
      movieId: idOf(item, 'movie'),
    }),
  });

  return {
    ...core.shared,

    async listUnits() {
      const [rawMovies, loadedProfiles] = await Promise.all([core.get('movie', {}, LIBRARY_TIMEOUT_MS), core.profiles()]);
      if (!Array.isArray(rawMovies)) throw unexpectedResponse();
      const listed: Movie[] = [];
      for (const raw of rawMovies) {
        const parsed = listedMovieSchema.safeParse(raw);
        if (!parsed.success) continue;
        const m = parsed.data;
        if (!m.hasFile || !loadedProfiles.profiles.get(m.qualityProfileId)) continue;
        listed.push(m);
      }
      // The movie list leaves the file score at 0. `moviefile` is where Radarr calculates it, and it accepts several films at once.
      const filesByMovie = new Map<number, z.infer<typeof fileSchema>[]>();
      for (let i = 0; i < listed.length; i += 80) {
        const ids = listed.slice(i, i + 80).map((m) => m.id);
        const rawFiles = await core.get('moviefile', { movieId: ids }, LIBRARY_TIMEOUT_MS);
        if (!Array.isArray(rawFiles)) throw unexpectedResponse();
        for (const raw of rawFiles) {
          const parsed = fileSchema.safeParse(raw);
          if (!parsed.success || parsed.data.movieId == null) continue;
          const group = filesByMovie.get(parsed.data.movieId) ?? [];
          group.push(parsed.data);
          filesByMovie.set(parsed.data.movieId, group);
        }
      }
      return listed.map((m) => {
        const profile = loadedProfiles.profiles.get(m.qualityProfileId)!;
        const files = filesByMovie.get(m.id) ?? [];
        const fileId = m.movieFile?.id ?? m.movieFileId;
        const formatScores = loadedProfiles.formatScores.get(m.qualityProfileId) ?? new Map<number, number>();
        return toUnit(m, profile, {
          ids: files.length > 0 ? files.map((f) => f.id) : fileId ? [fileId] : [],
          size: files.length > 0 ? files.reduce((sum, f) => sum + f.size, 0) : (m.movieFile?.size ?? m.sizeOnDisk ?? 0),
          quality: files[0]?.quality ?? m.movieFile?.quality,
          scores: files.length > 0 ? files.map((f) => movieFileScore(f, formatScores)) : null,
        });
      });
    },

    async listEpisodeIds() {
      throw new ArrError('http', 'Unit incompatible with Radarr');
    },

    // Read from the source of Radarr (MovieEditorController, develop), not yet tried on a real instance. Only `monitored` is sent:
    // `rootFolderPath` with `moveFiles` would move files, and an absent field leaves the film as it is.
    async stopMonitoring(ref) {
      if (ref.kind !== 'movie') throw new ArrError('http', 'Unit incompatible with Radarr');
      await core.put('movie/editor', { movieIds: [ref.movieId], monitored: false });
    },

    async importDownloadIds(ref, fileIds) {
      if (ref.kind !== 'movie') throw new ArrError('http', 'Unit incompatible with Radarr');
      return importedDownloadIds(await core.get('history/movie', { movieId: ref.movieId }), fileIds);
    },

    async titleState(ref) {
      if (ref.kind !== 'movie') throw new ArrError('http', 'Unit incompatible with Radarr');
      return core.titleState('movie', 'movieId', ref.movieId, (raw) => raw.hasFile === false);
    },

    async removeFromLibrary(ref, options, beforeDelete) {
      if (ref.kind !== 'movie') throw new ArrError('http', 'Unit incompatible with Radarr');
      const existing = await core.orGone(core.get(`movie/${ref.movieId}`));
      if (existing === null) return false;
      beforeDelete?.(core.titleIds(existing));
      await core.del(`movie/${ref.movieId}`, { deleteFiles: options.deleteFiles, addImportExclusion: options.addImportExclusion });
      return true;
    },

    async getUnit(ref) {
      if (ref.kind !== 'movie') throw new ArrError('http', 'Unit incompatible with Radarr');
      const rawMovie = await core.orGone(core.get(`movie/${ref.movieId}`));
      if (rawMovie === null) return null;
      const movie = parseShape(listedMovieSchema, rawMovie);
      const [rawFiles, loaded] = await Promise.all([core.get('moviefile', { movieId: ref.movieId }), core.profile(movie.qualityProfileId)]);
      if (!Array.isArray(rawFiles)) throw unexpectedResponse();
      const files = rawFiles.map((f) => parseShape(fileSchema, f));
      if (files.length === 0) return null;
      return toUnit(movie, loaded.profile, {
        ids: files.map((f) => f.id),
        size: files.reduce((sum, f) => sum + f.size, 0),
        quality: files[0]!.quality,
        scores: files.map((f) => movieFileScore(f, loaded.formatScores)),
      });
    },
  };
}
