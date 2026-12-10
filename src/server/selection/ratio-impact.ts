import { RATIO_STALE_DAYS } from '../../shared/ratio.js';

// What a replacement does to the ratio the user entered on a tracker. Pure: no network, no database.

/** The ratio of a tracker as the user typed it, with the day they typed it. Allegarr never reads it from the tracker. */
export interface RatioStanding {
  ratio: number;
  /** Bytes downloaded on the tracker in all. */
  downloadedBytes: number;
  /** The ratio the user wants to stay above. */
  minRatio: number;
  /** ISO date of the entry. */
  enteredAt: string;
}

export type RatioLevel = 'below' | 'tight' | 'comfortable';

export interface RatioImpact {
  before: number;
  after: number;
  minRatio: number;
  level: RatioLevel;
  /** The entry is old: the result is to be checked, not trusted. */
  stale: boolean;
}

/** Under this many times the minimum ratio, the margin is thin. */
export const TIGHT_FACTOR = 1.2;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The ratio after downloading `costBytes` more: the uploaded total (ratio × downloaded) stays, the downloaded one grows.
 * Null when nothing can be said: the cost is unknown, nothing is counted (the ratio does not move), or no ratio was entered.
 */
export function ratioImpact(costBytes: number | null, standing: RatioStanding | null, now: Date): RatioImpact | null {
  if (costBytes === null || costBytes <= 0 || !standing) return null;
  const after = (standing.ratio * standing.downloadedBytes) / (standing.downloadedBytes + costBytes);
  const level: RatioLevel = after < standing.minRatio ? 'below' : after < standing.minRatio * TIGHT_FACTOR ? 'tight' : 'comfortable';
  const entered = Date.parse(standing.enteredAt);
  // A date that cannot be read is an entry nobody can vouch for.
  const stale = !Number.isFinite(entered) || now.getTime() - entered > RATIO_STALE_DAYS * DAY_MS;
  return { before: standing.ratio, after, minRatio: standing.minRatio, level, stale };
}
