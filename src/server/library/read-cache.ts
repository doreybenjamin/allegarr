import { createHash } from 'node:crypto';

/** List reads of Tautulli and Plex are reused for a few minutes so the page can filter without talking to them again. */
export const LIBRARY_READ_TTL_MS = 5 * 60 * 1000;
/** External ids for a Plex rating key barely change; keep them longer than the history snapshot. */
export const MEDIA_ID_TTL_MS = 60 * 60 * 1000;
/** How long the last good read of a list may stand in for a failed one. */
export const LIBRARY_STALE_MS = 6 * 60 * 60 * 1000;

type Bucket = {
  values: Map<string, { value: unknown; expires: number; keepUntil: number }>;
  inflight: Map<string, Promise<unknown>>;
};

const buckets = new WeakMap<object, Bucket>();
/** Production uses global fetch, which is not always passed in: one shared bucket. */
const defaultScope: object = {};

export const cacheScope = (fetchImpl?: typeof fetch): object => fetchImpl ?? defaultScope;

export const secretFingerprint = (secret: string): string => createHash('sha256').update(secret).digest('hex').slice(0, 12);

function bucketOf(scope: object): Bucket {
  let bucket = buckets.get(scope);
  if (!bucket) {
    bucket = { values: new Map(), inflight: new Map() };
    buckets.set(scope, bucket);
  }
  return bucket;
}

/** How many stored entries this scope holds, including expired ones. Used by tests. */
export const cachedCount = (scope: object): number => bucketOf(scope).values.size;

/** Makes a stored value stale now. It still answers if the next read fails, but the next read is tried first. */
export function expireRead(scope: object, key: string): void {
  const entry = bucketOf(scope).values.get(key);
  if (entry) entry.expires = 0;
}

function pruneExpired(bucket: Bucket, now: number): void {
  for (const [key, entry] of bucket.values) {
    if (entry.keepUntil <= now) bucket.values.delete(key);
  }
}

/**
 * Same in-flight load is shared; a failure is not stored. Expired hits are dropped, not kept beside the next write.
 * With `staleMs`, the last good value stays that much longer and answers when a fresh read fails: a slow or
 * unreachable service then shows the previous list instead of an error. A fresh read is still tried first.
 */
export async function cachedRead<T>(
  scope: object,
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
  now: () => number = Date.now,
  staleMs = 0,
): Promise<T> {
  const bucket = bucketOf(scope);
  const at = now();
  pruneExpired(bucket, at);
  const hit = bucket.values.get(key);
  if (hit && hit.expires > at) return hit.value as T;
  const fallback = hit as { value: unknown } | undefined;
  const pending = bucket.inflight.get(key);
  if (pending) return pending as Promise<T>;
  const work = load().then(
    (value) => {
      const written = now();
      bucket.values.set(key, { value, expires: written + ttlMs, keepUntil: written + ttlMs + staleMs });
      bucket.inflight.delete(key);
      return value;
    },
    (error: unknown) => {
      bucket.inflight.delete(key);
      if (fallback) return fallback.value as T;
      throw error;
    },
  );
  bucket.inflight.set(key, work);
  return work;
}

export async function mapPool<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return [];
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      out[index] = await fn(items[index]!, index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return out;
}
