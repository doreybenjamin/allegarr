// What happened before the demo opens: past replacements, the downloads under way, the torrents that seed, who watched what.
// Everything is invented and agrees with `catalog.ts`: a replaced film weighs in the library what its replacement received.

export const hashOf = (n: number): string => n.toString(16).padStart(40, '0');

/** Past replacements. `movieId` points at a film of the catalog, whose size is the new one when the state is `replaced`. */
export const HISTORY = [
  { movieId: 14, state: 'replaced', oldSize: 41.7, daysAgo: 2, indexer: 'Atelier' },
  { movieId: 15, state: 'replaced', oldSize: 38.2, daysAgo: 3, indexer: 'North' },
  { movieId: 17, state: 'replaced', oldSize: 63.5, daysAgo: 5, indexer: 'Harbor' },
  { movieId: 7, state: 'failed', oldSize: 29.5, daysAgo: 6, indexer: 'North' },
  { movieId: 18, state: 'replaced', oldSize: 27.9, daysAgo: 8, indexer: 'Lantern' },
  { movieId: 19, state: 'replaced', oldSize: 33.4, daysAgo: 11, indexer: 'Atelier' },
  { movieId: 20, state: 'replaced', oldSize: 56.0, daysAgo: 12, indexer: 'Harbor' },
  { movieId: 21, state: 'abandoned', oldSize: 36.2, daysAgo: 15, indexer: 'Atelier' },
  { movieId: 22, state: 'replaced', oldSize: 31.1, daysAgo: 19, indexer: 'North' },
  { movieId: 10, state: 'replaced', oldSize: 44.8, daysAgo: 24, indexer: 'Atelier' },
] as const;

export const DOWNLOADING = [
  { movieId: 11, state: 'downloading', progress: 0.64, size: 20.4, downloadId: hashOf(0xd011).toUpperCase(), releaseTitle: 'Northern.Passage.2019.MULTi.2160p.WEB-DL.x265-SAMPLE', indexer: 'Harbor' },
  { movieId: 13, state: 'needs_confirmation', progress: 1, size: 21.8, downloadId: hashOf(0xd013).toUpperCase(), releaseTitle: 'Charts.of.the.Open.Sea.2024.MULTi.2160p.WEB-DL.x265-SAMPLE', indexer: 'North' },
] as const;

export const COMPLETED_TORRENTS = [
  { id: 0xa001, name: 'The.Glass.Orchard.2022.MULTi.2160p.BluRay.x265-SAMPLE', size: 41.7, days: 94, ratio: 2.84, category: 'radarr', tracker: 'atelier' },
  { id: 0xa002, name: 'Midnight.at.Harrow.Pier.2015.MULTi.2160p.BluRay.x265-SAMPLE', size: 38.2, days: 61, ratio: 1.37, category: 'radarr', tracker: 'north' },
  { id: 0xa003, name: 'Copper.Valley.1998.MULTi.1080p.BluRay.x264-SAMPLE', size: 27.9, days: 47, ratio: 0.92, category: 'radarr', tracker: 'lantern' },
  { id: 0xa004, name: 'Orchard.Street.S01.MULTi.1080p.WEB-DL.x265-SAMPLE', size: 17.6, days: 33, ratio: 1.08, category: 'sonarr', tracker: 'harbor' },
  { id: 0xa005, name: 'Harbor.Lights.2023.MULTi.1080p.WEB-DL.x265-SAMPLE', size: 10.7, days: 6, ratio: 0.21, category: 'radarr', tracker: 'north' },
] as const;

export const WATCHERS = ['Alex', 'Robin', 'Sam', 'Casey'];

/** Almost everyone (three accounts of four, or all) has watched these. */
export const WATCHED: { movieId?: number; seriesId?: number; users: number[] }[] = [
  { movieId: 1, users: [1, 2, 3, 4] },
  { movieId: 4, users: [1, 2, 3] },
  { movieId: 6, users: [1, 2, 4] },
  { movieId: 8, users: [2, 3, 4] },
  { movieId: 12, users: [1, 2, 3, 4] },
  { movieId: 16, users: [1, 3, 4] },
  { movieId: 3, users: [1] },
  { seriesId: 1, users: [1, 2, 3, 4] },
  { seriesId: 3, users: [1, 2, 3] },
];
