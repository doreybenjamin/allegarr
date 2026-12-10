import type {
  CandidateChoiceView,
  CandidatesResponse,
  CandidateTitleView,
  ConnectionView,
  OverviewResponse,
  ReplacementView,
  ScanBatchesResponse,
  ScanBatchView,
  ScanEntryView,
  ScanProgress,
  SettingsView,
} from '../../../src/shared/types.js';

export const radarr: ConnectionView = {
  service: 'radarr',
  baseUrl: 'http://radarr:7878',
  publicUrl: null,
  enabled: true,
  hasApiKey: true,
  lastTestedAt: '2026-11-05T10:00:00.000Z',
  lastTestOk: true,
  lastTestError: null,
  version: '5.0.0',
};

export const sonarr: ConnectionView = {
  service: 'sonarr',
  baseUrl: 'http://sonarr:8989',
  publicUrl: null,
  enabled: false,
  hasApiKey: true,
  lastTestedAt: '2026-11-05T11:00:00.000Z',
  lastTestOk: false,
  lastTestError: 'Connection refused',
  version: null,
};

export const settings: SettingsView = {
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
  tmdbLanguage: 'en-US',
  completionRegion: 'FR',
};

export const me = { username: 'ben', totpEnabled: false, sessionId: 1 };

const GB = 1024 ** 3;

export const choice = (over: Partial<CandidateChoiceView> = {}): CandidateChoiceView => ({
  id: 11,
  indexer: 'TR4KER',
  releaseTitle: 'Les.Marees.de.Fer.2021.VOF.2160p.BluRay.x265-EXEMPLE',
  sizeBytes: 38 * GB,
  gainBytes: 33.5 * GB,
  qualityUpgrade: false,
  outOfRange: false,
  gbPerHour: null,
  score: 200,
  scoreDelta: 0,
  lowerScore: false,
  redownloadRisk: false,
  qualityName: 'Bluray-2160p',
  languages: ['Français', 'Anglais'],
  freeleech: false,
  downloadCostBytes: null,
  ratioImpact: null,
  tradeoff: false,
  seeders: 42,
  ageHours: 72,
  scannedAt: '2026-11-05T01:10:00.000Z',
  ...over,
});

export const candidateTitle = (over: Partial<CandidateTitleView> = {}): CandidateTitleView => ({
  key: 'radarr:1',
  title: 'Les Marées de fer (2021)',
  service: 'radarr',
  sizeBytes: 71.5 * GB,
  currentScore: { min: 200, max: 200 },
  qualityName: 'Remux-2160p',
  lastScannedAt: '2026-11-05T01:10:00.000Z',
  qualityHunt: false,
  choices: [choice()],
  betterElsewhere: null,
  ...over,
});

export const candidates = (...titles: CandidateTitleView[]): CandidatesResponse => ({ titles, total: titles.length, indexers: ['NORD', 'TR4KER', 'V3X'], indexerRatio: null });

export const replacement = (over: Partial<ReplacementView> = {}): ReplacementView => ({
  id: 5,
  titleKey: 'radarr:9',
  title: 'Le Dernier Phare (2023)',
  service: 'radarr',
  state: 'downloading',
  progress: null,
  releaseTitle: 'Le.Dernier.Phare.2023.2160p.WEB.x265-EXEMPLE',
  indexer: 'NORD',
  oldSizeBytes: 35 * GB,
  newSizeBytes: 15 * GB,
  gainBytes: 20 * GB,
  announcedScore: 150,
  realScore: null,
  minScore: null,
  receivedFiles: [],
  canForce: false,
  redownloadRisk: false,
  monitoring: null,
  oldTorrent: null,
  reason: null,
  serviceMessage: null,
  createdAt: '2026-11-06T20:00:00.000Z',
  updatedAt: '2026-11-06T20:05:00.000Z',
  ...over,
});

export const overview: OverviewResponse = {
  library: { films: { bytes: 11.2 * 1024 * GB, count: 812 }, series: { bytes: 7.4 * 1024 * GB, count: 96 } },
  gained: { bytes: 1.4 * 1024 * GB, count: 37 },
  services: [
    { service: 'radarr', status: 'reachable', version: '5.3.6', lastOkAt: '2026-11-07T01:30:00.000Z' },
    { service: 'sonarr', status: 'unreachable', version: '4.0.1', lastOkAt: '2026-11-06T01:30:00.000Z' },
  ],
  recoverableBytes: 412 * GB,
  candidatesCount: 41,
  activeReplacements: 0,
  newerVersion: null,
};

export const progress: ScanProgress = {
  scanned: 340,
  total: 1200,
  percent: 28,
  stoppable: false,
  lastBatch: null,
  state: { kind: 'waiting', nextWindowAt: '2026-11-07T01:00:00.000Z' },
};

export const batch = (over: Partial<ScanBatchView> = {}): ScanBatchView => ({
  id: 3,
  kind: 'night',
  service: null,
  startedAt: '2026-11-07T01:00:00.000Z',
  finishedAt: '2026-11-07T01:40:00.000Z',
  planned: 50,
  processed: 50,
  found: 6,
  errors: 0,
  ...over,
});

export const batches = (...list: ScanBatchView[]): ScanBatchesResponse => ({ batches: list, total: list.length });

export const entry = (over: Partial<ScanEntryView> = {}): ScanEntryView => ({
  id: 1,
  title: 'Ombres sur Lisbonne',
  service: 'radarr',
  at: '2026-11-07T01:05:00.000Z',
  result: 'found',
  candidates: 2,
  message: null,
  ...over,
});

export const BATCHES = 'GET /api/activity/batches?limit=5';
