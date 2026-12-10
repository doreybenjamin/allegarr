import type { QbitTorrent } from '../qbit/client.js';

// Which torrents may be proposed for removal from qBittorrent. Pure: no network, no database. Nothing here removes anything.

export interface CleanupRules {
  seedMinDays: number;
  /** Whole category names, case aside. Empty: nothing is ever proposed. */
  categories: readonly string[];
}

const DAY_SECONDS = 86_400;

/** A torrent of the chosen categories may be cleaned: other torrents of qBittorrent are never Allegarr's business. */
export const inCleanupCategories = (category: string, categories: readonly string[]): boolean => {
  const wanted = category.trim().toLowerCase();
  return wanted !== '' && categories.some((c) => c.trim().toLowerCase() === wanted);
};

/** Finished, of a chosen category, and seeded at least `seedMinDays`. The longest seeded first. */
export function readyToClean(torrents: readonly QbitTorrent[], rules: CleanupRules): QbitTorrent[] {
  const min = rules.seedMinDays * DAY_SECONDS;
  return torrents
    .filter((t) => t.complete && t.seedingSeconds >= min && inCleanupCategories(t.category, rules.categories))
    .sort((a, b) => b.seedingSeconds - a.seedingSeconds || a.hash.localeCompare(b.hash));
}
