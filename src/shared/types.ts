// Shapes of the JSON the API sends. The UI imports from here; the server annotates its responses with them.

export type Service = 'radarr' | 'sonarr';

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    /** The request field at fault, for validation errors. */
    field?: string;
    retryAfterSeconds?: number;
  };
}

export interface SetupStatusResponse {
  needsSetup: boolean;
}

export interface OkResponse {
  ok: true;
}

export interface MeResponse {
  username: string;
  totpEnabled: boolean;
  sessionId: number;
}

export interface SessionView {
  id: number;
  createdAt: string;
  lastSeenAt: string;
  ip: string | null;
  userAgent: string | null;
  current: boolean;
}

export interface SessionsResponse {
  sessions: SessionView[];
}

/** Returned once, when enrollment starts. */
export interface TotpEnrollmentResponse {
  uri: string;
  secret: string;
  recoveryCodes: string[];
}

export interface SettingsView {
  minGainGb: number;
  batchSize: number;
  windowStartHour: number;
  windowEndHour: number;
  searchPauseSeconds: number;
  rescanAfterDays: number;
  maxConsecutiveErrors: number;
  seasonPacksOnly: boolean;
  allowLowerResolution: boolean;
  excludedTerms: string[];
  excludedIndexers: string[];
  maxScoreDrop: number;
  movieByWeight: boolean;
  movie2160MinGbPerHour: number;
  movie2160MaxGbPerHour: number;
  movie1080MinGbPerHour: number;
  movie1080MaxGbPerHour: number;
  seedMinDays: number;
  cleanupCategories: string[];
  cleanupAuto: boolean;
  cleanupAutoDeleteFiles: boolean;
  /** Percent of a play that counts as watched in Tautulli when watched_status is absent. */
  libraryWatchPercent: number;
  /** Personal rating (Plex 0–10, Trakt 1–10) at or below which a title is proposed. */
  libraryRatingMax: number;
  /** Tautulli user ids that count as watched. Empty: every retained account. */
  libraryWatchUserIds: number[];
  /** Ids of the networks Completion follows. */
  completionNetworks: string[];
  /** Completion counts the copy a torrent keeps while it seeds, next to the one in the library. */
  completionSeedCopy: boolean;
  /** Language asked of TMDB for catalogue titles. */
  tmdbLanguage: string;
  completionRegion: string;
}

export interface AuditEntry {
  id: number;
  at: string;
  event: string;
  details: Record<string, string | number>;
}

export interface AuditResponse {
  events: AuditEntry[];
  /** All the events of the filter, not only the page. */
  total: number;
}

/** A connection as shown to the UI: the key is never part of it. */
export interface ConnectionView {
  service: Service;
  baseUrl: string;
  /** Where the browser reaches the service, for links; null: at `baseUrl`. */
  publicUrl: string | null;
  enabled: boolean;
  hasApiKey: true;
  /** The address and the key come from the environment: the form is read-only. */
  definedByEnv?: true;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
  version: string | null;
}

export interface ConnectionTestResponse {
  ok: boolean;
  version: string | null;
  error: string | null;
}

/** The services Allegarr reads beside Radarr and Sonarr. */
export type IntegrationService = 'qbittorrent' | 'prowlarr' | 'tautulli' | 'plex' | 'trakt' | 'tmdb';

/** An integration as shown to the UI: the password or key is never part of it. */
export interface IntegrationView {
  service: IntegrationService;
  baseUrl: string;
  /** qBittorrent user name, or the Trakt client id; null for a service that signs in with a key. */
  username: string | null;
  enabled: boolean;
  hasSecret: true;
  /** The address and the secret come from the environment: the form is read-only. */
  definedByEnv?: true;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
  version: string | null;
}

/** Free space on the default save path of qBittorrent, as qBittorrent reports it. */
export interface DiskSpaceResponse {
  status: 'unconfigured' | 'disabled' | 'ok' | 'error';
  freeBytes: number | null;
  /** Why it could not be read, in French. */
  error: string | null;
}

/** An indexer as Prowlarr lists it. The name is untrusted text. */
export interface ProwlarrIndexerView {
  id: number;
  name: string;
  enabled: boolean;
  protocol: 'torrent' | 'usenet' | 'unknown';
  privacy: 'public' | 'semiPrivate' | 'private' | 'unknown';
}

export interface ProwlarrIndexersResponse {
  status: 'unconfigured' | 'disabled' | 'ok' | 'error';
  indexers: ProwlarrIndexerView[];
  error: string | null;
}

/** A torrent that seeded long enough to be removed from qBittorrent. The name is untrusted text. */
export interface CleanupTorrentView {
  hash: string;
  name: string;
  category: string;
  sizeBytes: number;
  seedingDays: number;
  ratio: number | null;
  /** The host of the tracker only, never its announce URL. */
  trackerHost: string | null;
}

/** A film or a whole series proposed for removal from Radarr or Sonarr. The title is untrusted text. */
export interface LibraryCleanupTitleView {
  id: string;
  service: Service;
  kind: 'movie' | 'series';
  title: string;
  sizeBytes: number;
  watchers: string[];
  plexRating: number | null;
  traktRating: number | null;
}

export interface LibraryCleanupSourceView {
  status: 'unconfigured' | 'disabled' | 'ok' | 'error';
  error: string | null;
}

export interface LibraryCleanupUserView {
  id: number;
  name: string;
}

export interface LibraryCleanupResponse {
  tab: 'watched' | 'rated';
  watchPercent: number;
  ratingMax: number;
  users: LibraryCleanupUserView[];
  /** Empty: every retained account counts. Names are untrusted text. */
  selectedUserIds: number[];
  neededWatchers: number;
  unmatched: number;
  tautulli: LibraryCleanupSourceView;
  plex: LibraryCleanupSourceView;
  trakt: LibraryCleanupSourceView;
  titles: LibraryCleanupTitleView[];
}

export interface TraktStatusResponse {
  configured: boolean;
  connected: boolean;
  pending: { userCode: string; verificationUrl: string; expiresAt: string; interval: number } | null;
}

export interface CleanupResponse {
  status: 'unconfigured' | 'disabled' | 'ok' | 'error';
  seedMinDays: number;
  categories: string[];
  /** The background job removes the torrents ready to clean by itself. */
  auto: boolean;
  autoDeleteFiles: boolean;
  torrents: CleanupTorrentView[];
  error: string | null;
}

/** The ratio of a tracker before and after a download, as computed from what the user typed. */
export interface RatioImpactView {
  before: number;
  after: number;
  minRatio: number;
  level: 'below' | 'tight' | 'comfortable';
  /** The entry is old: the result is to be checked. */
  stale: boolean;
}

/** A tracker as the user describes it: what Allegarr needs to say what a download costs there. */
export interface TrackerView {
  id: number;
  /** Matched to the indexer of a choice, case and the "(Prowlarr)" suffix aside. Untrusted text when it came from Prowlarr. */
  name: string;
  privacy: 'public' | 'semiPrivate' | 'private' | 'unknown';
  /** Switched off: Allegarr says nothing of what a download costs there. */
  enabled: boolean;
  /** The switch of the freeleech for everything on the tracker. */
  fullFreeleech: boolean;
  /** When that freeleech starts (included) and ends (excluded), ISO in UTC; null for no bound. */
  freeleechFrom: string | null;
  freeleechUntil: string | null;
  /** The switch is on and now is within its dates: downloads there count nothing. */
  freeleechActive: boolean;
  /** The ratio as the user typed it, with the volume downloaded there (GB) and the day of the entry; null when none. Never read from the tracker. */
  ratio: number | null;
  downloadedGb: number | null;
  /** The ratio the user wants to stay above. */
  minRatio: number;
  ratioEnteredAt: string | null;
}

export interface TrackersSyncResponse {
  added: number;
  trackers: TrackerView[];
}

/** Progress of the library scan, as shown in the banner. */
export interface ScanProgress {
  scanned: number;
  total: number;
  percent: number;
  /** A batch is open (running or paused): "Stop the scan" has something to end. */
  stoppable: boolean;
  lastBatch: {
    key: string;
    processed: number;
    planned: number;
    found: number;
    errors: number;
    finishedAt: string | null;
  } | null;
  state:
    /** A batch is open, the night's or a manual one (`manual`): the next search is due at `nextSearchAt`. `service`: the one
     *  service a manual batch scans; null for the night, which scans both. */
    | { kind: 'scanning'; nextSearchAt: string; processed: number; planned: number; manual: boolean; service: Service | null }
    | { kind: 'waiting'; nextWindowAt: string }
    | { kind: 'running'; title: string }
    | { kind: 'paused'; reason: 'manual' | 'errors'; detail: string | null };
}

export interface LibraryTotals {
  bytes: number;
  count: number;
}

/** How a service answers, from the calls Allegarr makes anyway. Never an address or a key. */
export interface ServiceHealth {
  service: Service;
  status: 'unconfigured' | 'disabled' | 'unknown' | 'reachable' | 'unreachable';
  version: string | null;
  /** Last answer of the service; null if none was seen since it was connected. */
  lastOkAt: string | null;
}

export interface OverviewResponse {
  library: { films: LibraryTotals; series: LibraryTotals };
  /** Space already recovered since the start: the old size minus the new one, of the replacements that succeeded. */
  gained: { bytes: number; count: number };
  services: ServiceHealth[];
  /** Best choice of each title only, from the current size. */
  recoverableBytes: number;
  /** Titles with at least one choice, as listed by the candidates screen. */
  candidatesCount: number;
  activeReplacements: number;
  /** A newer version of the Docker image is published; null when up to date, or when nothing checks. */
  newerVersion: string | null;
}

export interface CandidateChoiceView {
  id: number;
  indexer: string;
  releaseTitle: string;
  sizeBytes: number;
  /** Current size minus the size of the release: negative for a film kept for its quality that weighs more. */
  gainBytes: number;
  /** Kept for its quality, not for its gain. */
  qualityUpgrade: boolean;
  /** Film on max quality with nothing in the weight window: one of the closest releases, shown to see. */
  outOfRange: boolean;
  /** Weight per hour of film, when the runtime is known. */
  gbPerHour: number | null;
  /** Score announced by the service for this release. */
  score: number | null;
  scoreDelta: number | null;
  lowerScore: boolean;
  redownloadRisk: boolean;
  qualityName: string | null;
  languages: string[];
  seeders: number | null;
  ageHours: number | null;
  /** The download is not counted by the tracker: the release is flagged freeleech, or its tracker is in freeleech for everything. */
  freeleech: boolean;
  /** What the tracker counts as downloaded: the size of the release, 0 when nothing is counted, null when Allegarr cannot tell. */
  downloadCostBytes: number | null;
  /** What the download does to the ratio the user entered on the tracker; null without a counted cost or without an entry. */
  ratioImpact: RatioImpactView | null;
  /** Advice: of the choices of the title, the one that frees the most space for what it counts on the tracker, when it is not the first. */
  tradeoff: boolean;
  scannedAt: string;
}

export interface CandidateTitleView {
  key: string;
  title: string;
  service: Service;
  sizeBytes: number;
  currentScore: { min: number | null; max: number | null };
  qualityName: string | null;
  lastScannedAt: string | null;
  /** Films only: the user asked for a good quality, not for the lightest release. */
  qualityHunt: boolean;
  choices: CandidateChoiceView[];
  /**
   * Only under a tracker filter: the title has a choice on another tracker that frees more space than any shown, with the space it
   * would free. Null when the choice shown is the best of the title, and always null without the filter.
   */
  betterElsewhere: { indexer: string; gainBytes: number } | null;
}

/** The ratio the user entered for a tracker, for the filter on it. */
export interface IndexerRatioView {
  indexer: string;
  ratio: number;
  minRatio: number;
  /** The entry is old: the figure is to be checked. */
  stale: boolean;
}

export interface CandidatesResponse {
  titles: CandidateTitleView[];
  total: number;
  /** The indexers (trackers) that have a stored choice, for the filter. */
  indexers: string[];
  /** The ratio entered for the tracker the list is filtered on; null without a filter, or without an entry. */
  indexerRatio: IndexerRatioView | null;
}

export interface ReplacementStartedResponse {
  replacementId: number;
}

export interface ReceivedFileSummary {
  name: string;
  sizeBytes: number;
  score: number;
  /** Why this file will not be imported, in French; null for a file that would be. */
  excludedReason: string | null;
}

export interface ReplacementView {
  id: number;
  titleKey: string;
  title: string;
  service: Service;
  /** What to show: a forced import is an import, and a start in progress is a download about to begin. */
  state: 'downloading' | 'importing' | 'needs_confirmation' | 'replaced' | 'abandoned' | 'failed';
  /** Share of the download received, from 0 to 1, while downloading and when the service says; null otherwise. */
  progress: number | null;
  releaseTitle: string | null;
  indexer: string | null;
  oldSizeBytes: number | null;
  newSizeBytes: number | null;
  gainBytes: number | null;
  announcedScore: number | null;
  realScore: number | null;
  minScore: number | null;
  receivedFiles: ReceivedFileSummary[];
  /** Waiting for the user, and the received files allow an import: the force can be offered. */
  canForce: boolean;
  /** Radarr or Sonarr may download a heavier version afterwards. */
  redownloadRisk: boolean;
  /**
   * Replaced titles only: the user asked for the title to stop being monitored, and what came of it: waiting (the service did
   * not answer yet), done, or refused. null when not asked, and for any line that is not a finished replacement.
   */
  monitoring: 'pending' | 'stopped' | 'failed' | null;
  /**
   * Replaced titles only: the click asked for the old torrent to leave qBittorrent (a freeleech replacement), and what came of
   * it: waiting, removed, not found in qBittorrent, or refused. null when not asked.
   */
  oldTorrent: 'pending' | 'removed' | 'not_found' | 'failed' | null;
  /** Why it stopped, in French. */
  reason: string | null;
  /** Text of the service, not translated. Untrusted: show it as text. */
  serviceMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One batch of the scan, the night's or a manual one. */
export interface ScanBatchView {
  id: number;
  kind: 'night' | 'manual';
  /** The one service a manual batch scanned; null for the night, which scans both. */
  service: Service | null;
  startedAt: string;
  finishedAt: string | null;
  planned: number;
  processed: number;
  /** Titles with at least one proposal. */
  found: number;
  errors: number;
}

export interface ScanBatchesResponse {
  batches: ScanBatchView[];
  total: number;
}

/** What the scan did with one title. */
export interface ScanEntryView {
  id: number;
  title: string;
  service: Service;
  at: string;
  result: 'found' | 'none' | 'error' | 'gone';
  /** Proposals found, for `found`. */
  candidates: number;
  /** For `error`: the reason, in French, already sanitized. Text, never HTML. */
  message: string | null;
}

export interface ScanBatchDetailResponse {
  batch: ScanBatchView;
  /** Only the last 30 batches keep their lines: an older batch has none. */
  entries: ScanEntryView[];
}

export interface SonderNetworkView {
  id: string;
  name: string;
}

export interface SonderFolderView {
  id: number;
  name: string;
}

export interface SonderRootView {
  path: string;
}

/** Profiles and root folders of one Arr service. Null when that service is not connected. */
export interface SonderServiceOptions {
  profiles: SonderFolderView[];
  rootFolders: SonderRootView[];
  /** The tags the service already has. */
  tags: SonderTagView[];
}

export interface SonderTagView {
  id: number;
  label: string;
}

/** The tags a title added by Completion carries in Radarr or Sonarr, and the ones the service offers. */
export interface SonderItemTags {
  available: SonderTagView[];
  current: number[];
}

/** What one confirmation did: the titles added, and those left out with the reason. */
export interface SonderAddResult {
  added: SonderAddedView[];
  skipped: SonderSkippedView[];
}

export interface SonderAddedView {
  kind: 'movie' | 'series';
  tmdbId: number;
  title: string;
}

export interface SonderSkippedView extends SonderAddedView {
  reason: string;
}

export interface SonderChoiceView {
  id: number;
  /** Null for a film. */
  seasonNumber: number | null;
  /** Untrusted release name. Text, never HTML. */
  title: string;
  sizeBytes: number;
  indexer: string;
  qualityName: string;
  seeders: number | null;
  fullSeason: boolean;
  grabbed: boolean;
  /** The download is not counted by the tracker. */
  freeleech: boolean;
  /** What the tracker counts as downloaded: the size, 0 when nothing is counted, null when unknown. */
  downloadCostBytes: number | null;
  /** What the download does to the ratio the user entered on the tracker; null without a counted cost or without an entry. */
  ratioImpact: RatioImpactView | null;
}

export interface SonderItemView {
  id: number;
  networkId: string;
  kind: 'movie' | 'series';
  title: string;
  year: number | null;
  status: 'added' | 'scanning' | 'estimated' | 'error';
  /** Sum of the lightest release of each season already priced. Null while nothing is priced yet. */
  sizeBytes: number | null;
  error: string | null;
  /** What the catalogue said when the title was added. */
  poster: string | null;
  popularity: number;
  rating: number;
  votes: number;
  /** The id Radarr or Sonarr gave it. */
  arrId: number;
  qualityProfileId: number;
  /** The library has a file of it. */
  held: boolean;
  choices: SonderChoiceView[];
  /** The seasons not over when last looked at: not priced, Sonarr's to take. */
  airingSeasons: number[];
  /** Monitoring was turned on in Sonarr from Completion. */
  followed: boolean;
}

export interface SonderState {
  tmdb: 'ok' | 'unconfigured' | 'disabled';
  networks: SonderNetworkView[];
  totalBytes: number;
  estimatedTitles: number;
  pendingTitles: number;
  items: SonderItemView[];
}

/** One kind of title of a network, against what the library holds. */
export interface CompletionFigures {
  /** Titles TMDB lists for the network. */
  total: number;
  /** In the library with a file. */
  held: number;
  /** In Radarr or Sonarr (added by Allegarr or not) but without a file yet. */
  queued: number;
  /** What the held titles weigh. */
  heldBytes: number;
}

export interface CompletionNetworkView {
  id: string;
  name: string;
  /** Logo file name on TMDB's image host, read through the server. Null: the screen shows the initial. */
  logo: string | null;
  /** Why this network could not be read; the figures are then zero. */
  error: string | null;
  movies: CompletionFigures;
  series: CompletionFigures;
  /** The lightest releases found for the titles added without a file, summed. */
  estimatedBytes: number;
  estimatedTitles: number;
  /** Searched, but no version found, or the search failed: not in the estimate. */
  unpricedTitles: number;
  /** Nothing to price because what is missing is on air, left to Sonarr. */
  airingTitles: number;
  pendingTitles: number;
  /** What the torrents of those releases keep on disk while they seed: the same size again, for `seedDays`. 0 when not counted. */
  seedBytes: number;
  seedDays: number;
  /** The titles counted as held, except those Completion follows for this network: they have their own row. */
  library: CompletionLibraryTitle[];
}

/** A title of a network that has files in the library. A title of two networks is in both. */
export interface CompletionLibraryTitle {
  kind: 'movie' | 'series';
  tmdbId: number;
  arrId: number;
  title: string;
  year: number | null;
  poster: string | null;
  popularity: number;
  rating: number;
  votes: number;
  /** The profile its service lists for it. Null: the service did not say. */
  profileId: number | null;
}

/** The networks Completion follows and how complete each is. */
export interface CompletionResponse {
  tmdb: 'ok' | 'unconfigured' | 'disabled';
  networks: CompletionNetworkView[];
}

/** Profiles and root folders, read once: the estimate poll does not call Radarr or Sonarr again for them. */
export interface SonderOptions {
  radarr: SonderServiceOptions | null;
  sonarr: SonderServiceOptions | null;
  radarrError: string | null;
  sonarrError: string | null;
}

export interface SonderCatalogTitle {
  tmdbId: number;
  title: string;
  year: number | null;
  /** Radarr or Sonarr holds it. */
  inLibrary: boolean;
  /** The id the service gave it, when known: for the link to its page. */
  arrId?: number;
  /** Allegarr follows it: it is in the added titles. */
  tracked: boolean;
  /** TMDB file name of the cover (`/abc.jpg`), shown through `/api/sonder/poster`. */
  poster: string | null;
  popularity: number;
  /** TMDB average vote out of 10, one decimal; 0 when nobody voted. */
  rating: number;
  votes: number;
}

export interface SonderCatalog {
  networkId: string;
  truncated: boolean;
  movies: SonderCatalogTitle[];
  series: SonderCatalogTitle[];
}
