import type { Db } from './db/index.js';
import { DEFAULT_TMDB_LANGUAGE, isTmdbLanguage } from '../shared/tmdb-languages.js';
import { DEFAULT_TMDB_REGION, isTmdbRegion } from '../shared/tmdb-regions.js';
import { networkById } from './sonder/networks.js';
import { indexerId } from './selection/excluded-indexers.js';
import { termTokens } from './selection/excluded-terms.js';

export interface Settings {
  minGainGb: number;
  batchSize: number;
  windowStartHour: number;
  windowEndHour: number;
  searchPauseSeconds: number;
  rescanAfterDays: number;
  maxConsecutiveErrors: number;
  seasonPacksOnly: boolean;
  allowLowerResolution: boolean;
  /** Words that keep a release from being proposed, e.g. `AD` for audio description. */
  excludedTerms: string[];
  /** Indexers whose releases are never proposed, by their whole name as Radarr and Sonarr show it. */
  excludedIndexers: string[];
  /** A release scored this far under the current file, or less, may still be proposed. */
  maxScoreDrop: number;
  /**
   * Films only: propose releases by weight per hour of film instead of by gain. A 2160p or 1080p release must weigh inside
   * its window, and may be heavier than the current file when that buys quality.
   */
  movieByWeight: boolean;
  movie2160MinGbPerHour: number;
  movie2160MaxGbPerHour: number;
  movie1080MinGbPerHour: number;
  movie1080MaxGbPerHour: number;
  /** A finished torrent is proposed for removal from qBittorrent once it has seeded this many days. */
  seedMinDays: number;
  /** The qBittorrent categories Allegarr may propose to clean, whole names, case aside. Empty: nothing is proposed. */
  cleanupCategories: string[];
  /** Off by default. On, a background job removes the torrents ready to clean by itself, one at a time. */
  cleanupAuto: boolean;
  /** With the automatic cleanup only: the downloaded files go too. Off by default. */
  cleanupAutoDeleteFiles: boolean;
  libraryWatchPercent: number;
  libraryRatingMax: number;
  /** Tautulli user ids that count as “watched”. Empty: every retained account. */
  libraryWatchUserIds: number[];
  /** Ids of the networks Completion follows, in the order chosen. Empty: none. */
  completionNetworks: string[];
  /** Completion counts the copy a torrent keeps while it seeds, next to the one in the library. */
  completionSeedCopy: boolean;
  /** Language TMDB uses for catalogue titles. Does not rewrite titles already stored from Radarr, Sonarr or Plex. */
  tmdbLanguage: string;
  /** Country the Completion film catalogues are read for. Series are filed by network, with no country. */
  completionRegion: string;
}

const MAX_CATEGORIES = 20;
const MAX_CATEGORY_LENGTH = 100;
const MAX_WATCH_USERS = 100;
const MAX_NETWORKS = 20;

const MAX_TERMS = 50;
const MAX_TERM_LENGTH = 50;
const MAX_INDEXERS = 50;
const MAX_INDEXER_LENGTH = 100;

/** Radarr and Sonarr count sizes in binary gigabytes; so do the "Go" of the settings. */
export const BYTES_PER_GB = 1024 ** 3;

export class SettingsValidationError extends Error {
  constructor(
    readonly field: string,
    reason: string,
  ) {
    super(`Invalid setting ${field}: ${reason}`);
    this.name = 'SettingsValidationError';
  }
}

const DEFAULTS: Settings = {
  minGainGb: 3,
  batchSize: 50,
  windowStartHour: 2,
  windowEndHour: 6,
  searchPauseSeconds: 30,
  rescanAfterDays: 60,
  maxConsecutiveErrors: 5,
  seasonPacksOnly: true,
  allowLowerResolution: false,
  excludedTerms: [],
  excludedIndexers: [],
  maxScoreDrop: 50,
  movieByWeight: false,
  movie2160MinGbPerHour: 12,
  movie2160MaxGbPerHour: 20,
  movie1080MinGbPerHour: 4,
  movie1080MaxGbPerHour: 8,
  seedMinDays: 30,
  cleanupCategories: ['radarr', 'sonarr'],
  cleanupAuto: false,
  cleanupAutoDeleteFiles: false,
  libraryWatchPercent: 85,
  libraryRatingMax: 4,
  libraryWatchUserIds: [],
  completionNetworks: [],
  completionSeedCopy: true,
  tmdbLanguage: DEFAULT_TMDB_LANGUAGE,
  completionRegion: DEFAULT_TMDB_REGION,
};

// [min, max, integer only]
const RANGES: Partial<Record<keyof Settings, [number, number, boolean]>> = {
  minGainGb: [0.5, 500, false],
  batchSize: [1, 500, true],
  windowStartHour: [0, 23, true],
  windowEndHour: [0, 23, true],
  searchPauseSeconds: [5, 3600, true],
  rescanAfterDays: [1, 3650, true],
  maxConsecutiveErrors: [1, 100, true],
  maxScoreDrop: [0, 10000, true],
  movie2160MinGbPerHour: [0.5, 200, false],
  movie2160MaxGbPerHour: [0.5, 200, false],
  movie1080MinGbPerHour: [0.5, 200, false],
  movie1080MaxGbPerHour: [0.5, 200, false],
  seedMinDays: [1, 3650, true],
  libraryWatchPercent: [1, 100, true],
  libraryRatingMax: [1, 9, true],
};

/** Trims the terms and drops the ones already listed, case and punctuation aside. Anything that is not text is left for `validate` to refuse. */
function tidyTerms(terms: unknown[]): string[] {
  const seen = new Set<string>();
  const out: unknown[] = [];
  for (const term of terms) {
    const text = typeof term === 'string' ? term.trim() : term;
    const id = typeof text === 'string' ? termTokens(text).join(' ') || text : null;
    if (id !== null && seen.has(id)) continue;
    if (id !== null) seen.add(id);
    out.push(text);
  }
  return out as string[];
}

/** Drops duplicate ids, keeps first-seen order. Anything that is not a positive integer is left for `validate` to refuse. */
function tidyUserIds(ids: unknown[]): unknown[] {
  const seen = new Set<number>();
  const out: unknown[] = [];
  for (const id of ids) {
    if (typeof id === 'number' && Number.isInteger(id) && id > 0) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    out.push(id);
  }
  return out;
}

/** Trims the names and drops the ones already listed, case aside. Anything that is not text is left for `validate` to refuse. */
function tidyIndexers(names: unknown[]): string[] {
  const seen = new Set<string>();
  const out: unknown[] = [];
  for (const name of names) {
    const text = typeof name === 'string' ? name.trim() : name;
    if (typeof text === 'string') {
      const id = indexerId(text);
      if (seen.has(id)) continue;
      seen.add(id);
    }
    out.push(text);
  }
  return out as string[];
}

function validate(s: Settings): void {
  for (const [field, [min, max, integer]] of Object.entries(RANGES) as [keyof Settings, [number, number, boolean]][]) {
    const v = s[field];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) {
      throw new SettingsValidationError(field, `must be ${integer ? 'an integer' : 'a number'} between ${min} and ${max}`);
    }
  }
  for (const field of ['seasonPacksOnly', 'allowLowerResolution', 'movieByWeight', 'cleanupAuto', 'cleanupAutoDeleteFiles', 'completionSeedCopy'] as const) {
    if (typeof s[field] !== 'boolean') throw new SettingsValidationError(field, 'must be a boolean');
  }
  const terms = s.excludedTerms;
  if (
    !Array.isArray(terms) ||
    terms.length > MAX_TERMS ||
    !terms.every((t) => typeof t === 'string' && t.length <= MAX_TERM_LENGTH && termTokens(t).length > 0)
  ) {
    throw new SettingsValidationError(
      'excludedTerms',
      `must be a list of at most ${MAX_TERMS} terms of at most ${MAX_TERM_LENGTH} characters, each with a letter or a digit`,
    );
  }
  const indexers = s.excludedIndexers;
  if (!Array.isArray(indexers) || indexers.length > MAX_INDEXERS || !indexers.every((n) => typeof n === 'string' && n.trim() !== '' && n.length <= MAX_INDEXER_LENGTH)) {
    throw new SettingsValidationError('excludedIndexers', `must be a list of at most ${MAX_INDEXERS} names of at most ${MAX_INDEXER_LENGTH} characters`);
  }
  const categories = s.cleanupCategories;
  if (!Array.isArray(categories) || categories.length > MAX_CATEGORIES || !categories.every((n) => typeof n === 'string' && n.trim() !== '' && n.length <= MAX_CATEGORY_LENGTH)) {
    throw new SettingsValidationError('cleanupCategories', `must be a list of at most ${MAX_CATEGORIES} names of at most ${MAX_CATEGORY_LENGTH} characters`);
  }
  const watchIds = s.libraryWatchUserIds;
  if (
    !Array.isArray(watchIds) ||
    watchIds.length > MAX_WATCH_USERS ||
    !watchIds.every((id) => typeof id === 'number' && Number.isInteger(id) && id > 0 && Number.isSafeInteger(id))
  ) {
    throw new SettingsValidationError('libraryWatchUserIds', `must be a list of at most ${MAX_WATCH_USERS} positive integers`);
  }
  const followed = s.completionNetworks;
  if (!Array.isArray(followed) || followed.length > MAX_NETWORKS || !followed.every((id) => typeof id === 'string' && networkById(id))) {
    throw new SettingsValidationError('completionNetworks', 'must be a list of known network ids');
  }
  if (typeof s.tmdbLanguage !== 'string' || !isTmdbLanguage(s.tmdbLanguage)) {
    throw new SettingsValidationError('tmdbLanguage', 'must be a known TMDB language');
  }
  if (typeof s.completionRegion !== 'string' || !isTmdbRegion(s.completionRegion)) {
    throw new SettingsValidationError('completionRegion', 'must be a listed country');
  }
  for (const res of ['2160', '1080'] as const) {
    if (s[`movie${res}MinGbPerHour`] >= s[`movie${res}MaxGbPerHour`]) {
      throw new SettingsValidationError(`movie${res}MaxGbPerHour`, `must be greater than movie${res}MinGbPerHour`);
    }
  }
  if (s.windowStartHour === s.windowEndHour) {
    throw new SettingsValidationError('windowEndHour', 'must differ from windowStartHour');
  }
}

export function getSettings(db: Db): Settings {
  const merged: Record<string, unknown> = { ...DEFAULTS, excludedTerms: [], excludedIndexers: [], libraryWatchUserIds: [], completionNetworks: [] };
  for (const row of db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]) {
    if (row.key in DEFAULTS) merged[row.key] = JSON.parse(row.value);
  }
  return merged as unknown as Settings;
}

export function updateSettings(db: Db, input: Partial<Settings>): Settings {
  const patch = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as Partial<Settings>;
  for (const key of Object.keys(patch)) {
    if (!(key in DEFAULTS)) throw new SettingsValidationError(key, 'unknown setting');
  }
  if (Array.isArray(patch.excludedTerms)) patch.excludedTerms = tidyTerms(patch.excludedTerms);
  if (Array.isArray(patch.excludedIndexers)) patch.excludedIndexers = tidyIndexers(patch.excludedIndexers);
  if (Array.isArray(patch.cleanupCategories)) patch.cleanupCategories = tidyIndexers(patch.cleanupCategories);
  if (Array.isArray(patch.libraryWatchUserIds)) patch.libraryWatchUserIds = tidyUserIds(patch.libraryWatchUserIds) as number[];
  if (Array.isArray(patch.completionNetworks)) patch.completionNetworks = [...new Set(patch.completionNetworks)];
  return db.transaction(() => {
    const next = { ...getSettings(db), ...patch };
    validate(next);
    const upsert = db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    );
    for (const [key, value] of Object.entries(patch)) upsert.run(key, JSON.stringify(value));
    return next;
  })();
}
