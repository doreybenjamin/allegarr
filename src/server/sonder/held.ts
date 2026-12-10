import { LIBRARY_TIMEOUT_MS } from '../arr/core.js';
import { ArrError, arrJson } from '../arr/http.js';
import { InstanceError, readInstanceCredentials } from '../arr/instances.js';
import type { Service } from '../arr/types.js';
import type { Db } from '../db/index.js';
import { cachedRead, cacheScope, expireRead, LIBRARY_READ_TTL_MS, LIBRARY_STALE_MS, secretFingerprint } from '../library/read-cache.js';

/** A film or series Radarr or Sonarr holds with no file at all. */
export interface EmptyTitle {
  arrId: number;
  tmdbId: number | null;
  title: string;
}

/** A film or series as the list of its service gives it. */
export interface ServiceTitle extends EmptyTitle {
  /** Null when the service gave none. */
  profileId: number | null;
  /** No file at all. */
  empty: boolean;
}

export interface ServiceTitles {
  /** When the list was asked: it says nothing about a change made since. */
  readAt: string;
  titles: ServiceTitle[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const positive = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);

const hasNoFile = (service: Service, raw: Record<string, unknown>): boolean => {
  if (service === 'radarr') return raw.hasFile === false;
  return isRecord(raw.statistics) && raw.statistics.episodeFileCount === 0;
};

const cacheKeyOf = (service: Service, cfg: { url: string; apiKey: string }) => `arr:titles:${service}:${secretFingerprint(`${cfg.url}\0${cfg.apiKey}`)}`;

/** The list of the service changed: the next read asks it again. */
export function forgetEmptyTitles(db: Db, key: Buffer, service: Service, fetchImpl?: typeof fetch): void {
  const cfg = readInstanceCredentials(db, key, service);
  if (cfg) expireRead(cacheScope(fetchImpl), cacheKeyOf(service, cfg));
}

/**
 * The whole list of one service, kept a few minutes: what has no file, and the profile of each title. It never reaches the scan.
 * A service that does not answer adds nothing.
 */
export async function readServiceTitles(db: Db, key: Buffer, service: Service, fetchImpl?: typeof fetch, fresh = false): Promise<ServiceTitles> {
  const nothing: ServiceTitles = { readAt: new Date(0).toISOString(), titles: [] };
  try {
    const cfg = readInstanceCredentials(db, key, service);
    if (!cfg) return nothing;
    const scope = cacheScope(fetchImpl);
    const cacheKey = cacheKeyOf(service, cfg);
    if (fresh) expireRead(scope, cacheKey);
    return await cachedRead(
      scope,
      cacheKey,
      LIBRARY_READ_TTL_MS,
      async (): Promise<ServiceTitles> => {
        const readAt = new Date().toISOString();
        const raw = await arrJson(cfg, `/api/v3/${service === 'radarr' ? 'movie' : 'series'}`, { timeoutMs: LIBRARY_TIMEOUT_MS }, fetchImpl);
        if (!Array.isArray(raw)) return nothing;
        const titles = raw.flatMap((r): ServiceTitle[] => {
          if (!isRecord(r)) return [];
          const arrId = positive(r.id);
          if (!arrId || typeof r.title !== 'string' || !r.title.trim()) return [];
          return [{ arrId, tmdbId: positive(r.tmdbId), title: r.title.trim(), profileId: positive(r.qualityProfileId), empty: hasNoFile(service, r) }];
        });
        return { readAt, titles };
      },
      Date.now,
      LIBRARY_STALE_MS,
    );
  } catch (e) {
    if (e instanceof ArrError || e instanceof InstanceError) return nothing;
    throw e;
  }
}

/** The library read keeps only what has a file: Completion also needs the rest, or a series added by hand looks missing. */
export async function readEmptyTitles(db: Db, key: Buffer, service: Service, fetchImpl?: typeof fetch, fresh = false): Promise<EmptyTitle[]> {
  const { titles } = await readServiceTitles(db, key, service, fetchImpl, fresh);
  return titles.filter((t) => t.empty).map(({ arrId, tmdbId, title }) => ({ arrId, tmdbId, title }));
}
