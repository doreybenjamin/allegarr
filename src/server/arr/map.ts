import { z } from 'zod';
import { unexpectedResponse } from './http.js';
import type { Release } from './types.js';

// The one place where Radarr and Sonarr payloads become Allegarr types. A shape we do not understand
// is refused rather than guessed: an unknown rejection must never turn into "no rejection".

const num = z.union([z.number().finite(), z.string().regex(/^\d+(\.\d+)?$/).transform(Number)]);

const rejection = z.union([z.string(), z.object({ reason: z.string() }).transform((r) => r.reason)]);

/**
 * Radarr lists the flags by name (`G_Freeleech`); Sonarr packs them in a number whose first bit is Freeleech. Either
 * service may send the other form. Anything else, or nothing, is "not freeleech": a release is never called free by default.
 */
const FREELEECH_BIT = 1;
function isFreeleech(flags: unknown): boolean {
  if (typeof flags === 'number') return Number.isInteger(flags) && (flags & FREELEECH_BIT) === FREELEECH_BIT;
  return Array.isArray(flags) && flags.some((f) => f === 'G_Freeleech' || f === 'freeleech');
}

/** Stands for a refusal the service flags without saying why: it is not on the ignorable list, so it discards the release. */
export const UNEXPLAINED_REJECTION = 'Rejected by the service with no reason';

/** The service may flag a refusal without listing it: an unexplained refusal must never read as "no refusal". */
function rejectionsOf(x: { rejections?: string[] | null; rejected?: boolean | null; temporarilyRejected?: boolean | null; downloadAllowed?: boolean | null }): string[] {
  const listed = x.rejections ?? [];
  const flagged = (x.rejected === true || x.temporarilyRejected === true) && listed.length === 0;
  return flagged || x.downloadAllowed === false ? [...listed, UNEXPLAINED_REJECTION] : listed;
}

const releaseSchema = z
  .object({
    guid: z.string().min(1),
    indexerId: num,
    indexer: z.string().nullish(),
    title: z.string().nullish(),
    size: num,
    customFormatScore: num.nullish(),
    quality: z.object({ quality: z.object({ name: z.string().nullish(), resolution: num.nullish() }).nullish() }).nullish(),
    languages: z.array(z.object({ name: z.string() })).nullish(),
    protocol: z.enum(['torrent', 'usenet']),
    seeders: num.nullish(),
    ageHours: num.nullish(),
    rejections: z.array(rejection).nullish(),
    rejected: z.boolean().nullish(),
    temporarilyRejected: z.boolean().nullish(),
    downloadAllowed: z.boolean().nullish(),
    fullSeason: z.boolean().nullish(),
    indexerFlags: z.unknown().optional(),
  })
  .transform(
    (x): Release => ({
      guid: x.guid,
      indexerId: x.indexerId,
      indexer: x.indexer ?? '',
      title: x.title ?? '',
      sizeBytes: x.size,
      score: x.customFormatScore ?? 0,
      qualityName: x.quality?.quality?.name ?? '',
      resolution: x.quality?.quality?.resolution ?? 0,
      languages: (x.languages ?? []).map((l) => l.name),
      protocol: x.protocol,
      seeders: x.seeders ?? null,
      ageHours: x.ageHours ?? 0,
      rejections: rejectionsOf(x),
      fullSeason: x.fullSeason ?? false,
      freeleech: isFreeleech(x.indexerFlags),
    }),
  );

/** null when the release cannot be understood completely. */
export function mapRelease(raw: unknown): Release | null {
  const parsed = releaseSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Releases we cannot read are left out; a payload that is not a list is an error. */
export function mapReleases(raw: unknown): Release[] {
  if (!Array.isArray(raw)) throw unexpectedResponse();
  return raw.flatMap((item) => mapRelease(item) ?? []);
}

/** Parses with a zod schema; the error never carries the payload. */
export function parseShape<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw unexpectedResponse();
  return parsed.data;
}

