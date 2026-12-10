// What a replacement costs on its tracker: the download the tracker counts against the ratio. Pure: no network, no database.

import type { RatioStanding } from './ratio-impact.js';

export type TrackerPrivacy = 'public' | 'semiPrivate' | 'private' | 'unknown';

/** A tracker as the user describes it. */
export interface TrackerRule {
  name: string;
  privacy: TrackerPrivacy;
  /** Switched off: Allegarr says nothing of what it costs. */
  enabled: boolean;
  /** Everything on the tracker is freeleech now (the switch, within its dates when there are some). */
  fullFreeleech: boolean;
  /** The ratio as the user typed it; null when none. */
  standing?: RatioStanding | null;
}

export interface DownloadCost {
  /** The download is not counted: the release is flagged freeleech, or its tracker is in freeleech for everything. */
  freeleech: boolean;
  /** Bytes the tracker counts as downloaded; 0 when nothing is counted; null when Allegarr cannot tell. */
  costBytes: number | null;
}

/**
 * Whether the freeleech of a whole tracker is on at `now`: the switch is on, and `now` is within its dates when there are
 * some. The start is included, the end is not. A date that cannot be read counts as absent.
 */
export function freeleechActive(window: { fullFreeleech: boolean; freeleechFrom: string | null; freeleechUntil: string | null }, now: Date): boolean {
  if (!window.fullFreeleech) return false;
  const at = now.getTime();
  const from = window.freeleechFrom ? Date.parse(window.freeleechFrom) : NaN;
  const until = window.freeleechUntil ? Date.parse(window.freeleechUntil) : NaN;
  return !(Number.isFinite(from) && at < from) && !(Number.isFinite(until) && at >= until);
}

/** Radarr and Sonarr name an indexer synced by Prowlarr "Name (Prowlarr)". Two names with the same key are one tracker. */
export const trackerKey = (name: string): string => name.trim().replace(/\s*\(prowlarr\)$/i, '').trim().toLowerCase();

/** The tracker an indexer name stands for: the whole name, case and the Prowlarr suffix aside. */
export function trackerOf<T extends Pick<TrackerRule, 'name'>>(indexer: string, trackers: readonly T[]): T | undefined {
  const wanted = trackerKey(indexer);
  return wanted ? trackers.find((t) => trackerKey(t.name) === wanted) : undefined;
}

export function downloadCost(choice: { sizeBytes: number; freeleech: boolean; protocol: string | null; indexer: string }, trackers: readonly TrackerRule[]): DownloadCost {
  if (choice.protocol === 'usenet') return { freeleech: false, costBytes: 0 };
  // The flag comes from the indexer itself: it holds whatever the user said of the tracker.
  if (choice.freeleech) return { freeleech: true, costBytes: 0 };
  const tracker = trackerOf(choice.indexer, trackers);
  if (choice.protocol !== 'torrent' || !tracker || !tracker.enabled) return { freeleech: false, costBytes: null };
  if (tracker.fullFreeleech) return { freeleech: true, costBytes: 0 };
  if (tracker.privacy === 'public') return { freeleech: false, costBytes: 0 };
  if (tracker.privacy === 'unknown') return { freeleech: false, costBytes: null };
  return { freeleech: false, costBytes: choice.sizeBytes };
}
