import { z } from 'zod';
import { ArrError, arrFetch, arrJson, unexpectedResponse, type ArrConfig } from './http.js';
import { mapReleases, parseShape } from './map.js';
import type { ArrConnector, TitleState, LibraryProfile, QueueEntry, QueueState, ReceivedFile, Service, UnitRef } from './types.js';

// What Radarr and Sonarr do the same way. Each connector adds its library and what differs
// (release query, how a queue entry points at a title, the files of a manual import).

export const SEARCH_TIMEOUT_MS = 120_000;
export const LIBRARY_TIMEOUT_MS = 120_000;
const GRAB_TIMEOUT_MS = 120_000;
const QUEUE_PAGE_SIZE = 200;
const MAX_QUEUE_PAGES = 100;
const MAX_MESSAGE_LENGTH = 500;

export type Json = Record<string, unknown>;
export const isRecord = (v: unknown): v is Json => v !== null && typeof v === 'object' && !Array.isArray(v);

const count = z.number().finite();

export const queueRecordSchema = z.object({
  downloadId: z.string().min(1).nullish(),
  movieId: count.nullish(),
  seriesId: count.nullish(),
  seasonNumber: count.nullish(),
  episodeId: count.nullish(),
  status: z.string().nullish(),
  trackedDownloadStatus: z.string().nullish(),
  trackedDownloadState: z.string().nullish(),
  errorMessage: z.string().nullish(),
  size: count.nullish(),
  sizeleft: count.nullish(),
  statusMessages: z.array(z.object({ messages: z.array(z.string()).nullish() })).nullish(),
});
export type QueueRecord = z.infer<typeof queueRecordSchema>;

const queuePageSchema = z.object({ totalRecords: count, records: z.array(z.unknown()) });

const manualItemSchema = z.object({
  name: z.string(),
  size: count,
  customFormatScore: count.nullish(),
  customFormats: z.array(z.object({ name: z.string() })).nullish(),
  rejections: z.array(z.union([z.string(), z.object({ reason: z.string() }).transform((r) => r.reason)])).nullish(),
});

const indexerSchema = z.object({ id: count, tags: z.array(count).nullish() });
const ownerSchema = z.object({ tags: z.array(count).nullish() });

const commandSchema =z.object({ id: count });
const commandStatusSchema = z.object({ status: z.string(), result: z.string().nullish() });

const formatItemSchema = z.object({ format: count, score: count });

const historySchema = z.object({
  eventType: z.union([z.string(), z.number()]),
  downloadId: z.string().min(1).nullish(),
  data: z.record(z.string(), z.unknown()).nullish(),
});

/**
 * From a history list (Radarr `history/movie`, Sonarr `history/series`): the downloads imported as one of `fileIds`. The event
 * is DownloadFolderImported, by name or by number (3); the file id is the `fileId` of its data, whatever its case. Read from
 * the sources of Radarr and Sonarr (HistoryController, HistoryService), not yet tried on a real instance.
 */
export function importedDownloadIds(raw: unknown, fileIds: number[]): string[] {
  if (!Array.isArray(raw)) throw unexpectedResponse();
  const wanted = new Set(fileIds);
  const out = new Set<string>();
  for (const item of raw) {
    const parsed = historySchema.safeParse(item);
    if (!parsed.success || !parsed.data.downloadId) continue;
    const { eventType, data } = parsed.data;
    if (!(eventType === 3 || (typeof eventType === 'string' && eventType.toLowerCase() === 'downloadfolderimported'))) continue;
    const fileId = Object.entries(data ?? {}).find(([k]) => k.toLowerCase() === 'fileid')?.[1];
    const id = typeof fileId === 'number' ? fileId : typeof fileId === 'string' && /^\d+$/.test(fileId) ? Number(fileId) : NaN;
    if (wanted.has(id)) out.add(parsed.data.downloadId);
  }
  return [...out];
}

export const profileSchema = z.object({
  id: count,
  upgradeAllowed: z.boolean(),
  cutoffFormatScore: count,
  minFormatScore: count,
  // A format the schema does not recognise is skipped: the profile itself still loads.
  formatItems: z.array(z.unknown()).optional(),
});

export interface CoreHooks {
  service: Service;
  /** Query of `GET release` for the unit. */
  releaseQuery(ref: UnitRef): Record<string, string>;
  /** Path of the film or series the unit belongs to; its `tags` restrict the indexers. */
  ownerPath(ref: UnitRef): string;
  /** Key of the title the download (all its queue records) is for. */
  queueRefKey(group: QueueRecord[]): string | null;
  /** Key of the title a manual import item is for. */
  manualRefKey(item: Json): string | null;
  /** Episodes a manual import item holds: none for a film. */
  manualEpisodeIds(item: Json): number[];
  /** One entry of the `files` of a ManualImport command. */
  importFile(item: Json, downloadId: string): Json;
}

const flattenMessages = (r: QueueRecord) => (r.statusMessages ?? []).flatMap((m) => m.messages ?? []);
const joined = (parts: string[]): string | null => {
  const text = parts.filter(Boolean).join(' ; ');
  return text ? text.slice(0, MAX_MESSAGE_LENGTH) : null;
};

/** Mapping documented in docs/probe-results.md. */
export function queueState(r: QueueRecord): { state: QueueState; message: string | null } {
  const tracked = r.trackedDownloadState;
  if (tracked === 'failed' || tracked === 'failedPending' || r.status === 'failed') {
    return { state: 'failed', message: joined([r.errorMessage ?? '', ...(r.errorMessage ? [] : flattenMessages(r))]) };
  }
  // A warning with a message is not a failure: the download may still be healthy.
  if (tracked === 'downloading') return { state: 'downloading', message: joined([r.errorMessage ?? '']) };
  if (tracked === 'importPending') {
    if (r.trackedDownloadStatus === 'warning') return { state: 'importBlocked', message: joined(flattenMessages(r)) };
    return { state: 'importPending', message: null };
  }
  if (tracked === 'importing') return { state: 'importing', message: null };
  return { state: 'other', message: joined([r.errorMessage ?? '']) };
}

export function createCore(cfg: ArrConfig, fetchImpl: typeof fetch | undefined, hooks: CoreHooks) {
  const get = (path: string, query: Record<string, string | number | Array<string | number>> = {}, timeoutMs?: number) => {
    // A list is repeated (`movieId=1&movieId=2`): Radarr binds that to several films in one call.
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      for (const item of Array.isArray(value) ? value : [value]) params.append(key, String(item));
    }
    const qs = params.toString();
    return arrJson(cfg, `/api/v3/${path}${qs ? `?${qs}` : ''}`, { method: 'GET', ...(timeoutMs ? { timeoutMs } : {}) }, fetchImpl);
  };
  const post = (path: string, body: unknown) =>
    arrJson(cfg, `/api/v3/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, fetchImpl);

  // The answer is not read: the services answer 200 (Radarr) or 202 (Sonarr) with the updated items.
  const put = async (path: string, body: unknown) => {
    const response = await arrFetch(cfg, `/api/v3/${path}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, fetchImpl);
    await response.body?.cancel().catch(() => undefined);
  };

  /**
   * A 404 on a single item means it is gone, but only if the service itself answers: a wrong base path, or a proxy while
   * the service restarts, answers 404 to everything. Without a status, the 404 stays an error.
   */
  const orGone = async <T>(promise: Promise<T>): Promise<T | null> => {
    try {
      return await promise;
    } catch (e) {
      if (!(e instanceof ArrError && e.kind === 'http' && e.status === 404)) throw e;
      try {
        await get('system/status');
      } catch {
        throw e;
      }
      return null;
    }
  };

  function formatScoresOf(items: unknown[] | undefined): Map<number, number> {
    const scores = new Map<number, number>();
    for (const item of items ?? []) {
      const parsed = formatItemSchema.safeParse(item);
      if (parsed.success) scores.set(parsed.data.format, parsed.data.score);
    }
    return scores;
  }

  async function profiles(): Promise<{ profiles: Map<number, LibraryProfile>; formatScores: Map<number, Map<number, number>> }> {
    const raw = await get('qualityprofile');
    if (!Array.isArray(raw)) throw unexpectedResponse();
    const profiles = new Map<number, LibraryProfile>();
    const formatScores = new Map<number, Map<number, number>>();
    for (const item of raw) {
      const p = profileSchema.safeParse(item);
      if (!p.success) continue;
      profiles.set(p.data.id, { upgradeAllowed: p.data.upgradeAllowed, cutoffFormatScore: p.data.cutoffFormatScore, minFormatScore: p.data.minFormatScore });
      formatScores.set(p.data.id, formatScoresOf(p.data.formatItems));
    }
    return { profiles, formatScores };
  }

  async function profile(id: number): Promise<{ profile: LibraryProfile; formatScores: Map<number, number> }> {
    const p = parseShape(profileSchema, await get(`qualityprofile/${id}`));
    return {
      profile: { upgradeAllowed: p.upgradeAllowed, cutoffFormatScore: p.cutoffFormatScore, minFormatScore: p.minFormatScore },
      formatScores: formatScoresOf(p.formatItems),
    };
  }

  // The answer is not read: DELETE answers 200 with an empty body (Radarr) or 200 with the item (older Sonarr).
  const del = async (path: string, query: Record<string, string | boolean>) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) params.set(key, String(value));
    const qs = params.toString();
    const response = await arrFetch(cfg, `/api/v3/${path}${qs ? `?${qs}` : ''}`, { method: 'DELETE' }, fetchImpl);
    await response.body?.cancel().catch(() => undefined);
  };

  async function queueRecords(): Promise<QueueRecord[]> {
    const records: QueueRecord[] = [];
    let total = Infinity;
    for (let page = 1; records.length < total && page <= MAX_QUEUE_PAGES; page += 1) {
      const body = parseShape(queuePageSchema, await get('queue', { page, pageSize: QUEUE_PAGE_SIZE }));
      total = body.totalRecords;
      if (body.records.length === 0) break;
      for (const item of body.records) records.push(parseShape(queueRecordSchema, item));
    }
    return records;
  }

  const idOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);
  const titleIds = (raw: unknown) => (isRecord(raw) ? { tmdbId: idOrNull(raw.tmdbId), tvdbId: idOrNull(raw.tvdbId) } : { tmdbId: null, tvdbId: null });

  /** The title itself, then the queue, which also lists downloads that carry no id yet. */
  async function titleState(path: 'movie' | 'series', owner: 'movieId' | 'seriesId', id: number, hasNoFile: (raw: Json) => boolean): Promise<TitleState | null> {
    const raw = await orGone(get(`${path}/${id}`));
    if (raw === null) return null;
    if (!isRecord(raw)) throw unexpectedResponse();
    const downloaded = !hasNoFile(raw) || (await queueRecords()).some((r) => r[owner] === id);
    return { ...titleIds(raw), downloaded };
  }

  const shared: Omit<ArrConnector, 'listUnits' | 'getUnit' | 'listEpisodeIds' | 'stopMonitoring' | 'importDownloadIds' | 'removeFromLibrary' | 'titleState'> = {
    service: hooks.service,

    async getSystemStatus() {
      const body = await get('system/status');
      const version = isRecord(body) ? body.version : undefined;
      return { version: typeof version === 'string' && version ? version : null };
    },

    async search(ref) {
      const releases = mapReleases(await get('release', hooks.releaseQuery(ref), SEARCH_TIMEOUT_MS));
      if (releases.length === 0) return releases;
      // The interactive search does not honour the tags of an indexer: an indexer with tags only serves the titles that share one.
      // Unreadable tags fail the search: a release from an indexer the user forbade for this title must not be proposed.
      const [rawIndexers, rawOwner] = await Promise.all([get('indexer'), get(hooks.ownerPath(ref))]);
      const indexerTags = new Map<number, number[]>();
      for (const i of parseShape(z.array(indexerSchema), rawIndexers)) indexerTags.set(i.id, i.tags ?? []);
      const titleTags = new Set(parseShape(ownerSchema, rawOwner).tags ?? []);
      return releases.filter((r) => {
        const tags = indexerTags.get(r.indexerId);
        return tags !== undefined && (tags.length === 0 || tags.some((t) => titleTags.has(t)));
      });
    },

    async grab(release) {
      const response = await arrFetch(
        cfg,
        '/api/v3/release',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guid: release.guid, indexerId: release.indexerId }), timeoutMs: GRAB_TIMEOUT_MS },
        fetchImpl,
      );
      await response.body?.cancel().catch(() => undefined);
    },

    async queue() {
      const records = await queueRecords();
      // One entry per download: a season pack has one record per episode.
      const groups = new Map<string, QueueRecord[]>();
      for (const r of records) {
        if (!r.downloadId) continue;
        const group = groups.get(r.downloadId);
        if (group) group.push(r);
        else groups.set(r.downloadId, [r]);
      }
      return [...groups].map(
        ([downloadId, group]): QueueEntry => ({
          downloadId,
          ...queueState(group[0]!),
          messages: [...new Set(group.flatMap(flattenMessages))],
          refKey: hooks.queueRefKey(group),
          // Every record of a download describes the same download: the first one says its size.
          sizeBytes: group[0]!.size ?? null,
          sizeLeftBytes: group[0]!.sizeleft ?? null,
        }),
      );
    },

    async inspectDownload(downloadId) {
      const raw = await get('manualimport', { downloadId });
      if (!Array.isArray(raw)) throw unexpectedResponse();
      return raw.map((item): ReceivedFile => {
        const parsed = parseShape(manualItemSchema, item);
        return {
          raw: item,
          name: parsed.name,
          sizeBytes: parsed.size,
          score: parsed.customFormatScore ?? 0,
          customFormats: (parsed.customFormats ?? []).map((f) => f.name),
          rejections: parsed.rejections ?? [],
          refKey: hooks.manualRefKey(item as Json),
          episodeIds: hooks.manualEpisodeIds(item as Json),
        };
      });
    },

    async forceImport(downloadId, files) {
      if (files.length === 0) throw new ArrError('http', 'No file to import');
      const body = {
        name: 'ManualImport',
        importMode: 'auto',
        files: files.map((f) => {
          if (!isRecord(f.raw)) throw unexpectedResponse();
          return hooks.importFile(f.raw, downloadId);
        }),
      };
      const created = parseShape(commandSchema, await post('command', body));
      return { commandId: created.id };
    },

    async commandStatus(commandId) {
      const c = parseShape(commandStatusSchema, await get(`command/${commandId}`));
      return { status: c.status, result: c.result ?? null };
    },
  };

  /** Queues one command of the service. */
  const command = async (body: Json) => parseShape(commandSchema, await post('command', body));

  return { get, put, del, command, orGone, profiles, profile, shared, titleState, titleIds };
}
