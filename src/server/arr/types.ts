export type Service = 'radarr' | 'sonarr';

export type UnitRef =
  | { kind: 'movie'; movieId: number }
  | { kind: 'season'; seriesId: number; seasonNumber: number }
  | { kind: 'episode'; seriesId: number; seasonNumber: number; episodeId: number };

export interface Release {
  guid: string;
  indexerId: number;
  indexer: string;
  title: string;
  sizeBytes: number;
  score: number;
  qualityName: string;
  /** Vertical resolution from quality.quality.resolution; 0 when Radarr or Sonarr does not know it. */
  resolution: number;
  languages: string[];
  protocol: 'torrent' | 'usenet';
  seeders: number | null;
  ageHours: number;
  rejections: string[];
  fullSeason: boolean;
  /** The indexer flags the release as freeleech: its download is not counted by the tracker. */
  freeleech: boolean;
}

export interface Candidate extends Release {
  /** Negative when the release is heavier than the current file. */
  gainBytes: number;
  /** Kept for its quality, not for the gain: it may be heavier than the current file (films, weight window). */
  qualityUpgrade: boolean;
  /** Film on max quality with nothing inside the weight window: one of the releases closest to it, shown for the user to see. */
  outOfRange: boolean;
  scoreDelta: number;
  lowerScore: boolean;
  redownloadRisk: boolean;
}

/** The weight a film of one resolution may have, per hour of runtime. */
export interface WeightWindow {
  minBytesPerHour: number;
  maxBytesPerHour: number;
}

export interface SelectionInput {
  /** Films only. null or 0 when unknown: the weight window then does not apply. */
  runtimeMinutes?: number | null;
  /**
   * Films only, by vertical resolution. A release of such a resolution must weigh inside the window, and may then be heavier
   * than the current file when that raises the resolution or the current file is under the window. null: off.
   */
  movieWeightWindow?: Partial<Record<number, WeightWindow>> | null;
  currentSizeBytes: number;
  currentScoreMin: number;
  /** 0 when unknown. */
  currentResolution: number;
  minGainBytes: number;
  packsOnly: boolean;
  allowLowerResolution: boolean;
  /** Releases whose name holds one of these as whole words are never proposed. */
  excludedTerms: string[];
  /** Releases of these indexers (whole name, case aside) are never proposed. */
  excludedIndexers?: string[];
  /** How far under the current score a release may be and still be proposed; 0 is strict. */
  maxScoreDrop: number;
  unitKind: UnitRef['kind'];
  profile: { upgradeAllowed: boolean; cutoffFormatScore: number };
}

export interface LibraryProfile {
  upgradeAllowed: boolean;
  cutoffFormatScore: number;
  minFormatScore: number;
}

export interface LibraryUnit {
  /** Stable identity: `radarr:movie:<id>`, `sonarr:season:<seriesId>:<n>` or `sonarr:episode:<episodeId>`. */
  key: string;
  service: Service;
  ref: UnitRef;
  title: string;
  sizeBytes: number;
  fileIds: number[];
  qualityName: string;
  /** 0 when unknown. */
  resolution: number;
  /** null until the files are loaded (see `getUnit`): the library lists do not carry the score. */
  scoreMin: number | null;
  scoreMax: number | null;
  runtimeMinutes: number | null;
  /** Files present. */
  episodeCount: number;
  profile: LibraryProfile;
  /** From the listing when present; used to match Tautulli, Plex and Trakt. */
  tmdbId?: number | null;
  imdbId?: string | null;
  tvdbId?: number | null;
}

export type QueueState = 'downloading' | 'importPending' | 'importBlocked' | 'importing' | 'failed' | 'other';

export interface QueueEntry {
  downloadId: string;
  state: QueueState;
  /** For display, cut short. */
  message: string | null;
  /** Every status message of the download, uncut: decisions read these. */
  messages: string[];
  /** null when the title cannot be decided; null never matches anything. */
  refKey: string | null;
  /** Size of the download and what is left of it, when the service says. */
  sizeBytes: number | null;
  sizeLeftBytes: number | null;
}

export interface ReceivedFile {
  /** The manual import item as returned by the service, sent back as is by `forceImport`. */
  /** Holds paths: never log it or return it through the API. */
  raw: unknown;
  name: string;
  sizeBytes: number;
  score: number;
  customFormats: string[];
  rejections: string[];
  /** null when the title cannot be decided; null never matches anything. */
  refKey: string | null;
  /** Sonarr: the episodes the file holds. Radarr: always empty. */
  episodeIds: number[];
}

export interface TitleState {
  tmdbId: number | null;
  tvdbId: number | null;
  downloaded: boolean;
}

/**
 * No method deletes a file as part of a replacement: Radarr and Sonarr replace the old file themselves at import.
 * The writes besides the download are `stopMonitoring`, which only ever sets `monitored` to false, and `followSeries`, on a
 * click in Completion, one series: monitoring on for what is not over, and a search of the episodes already out.
 * `removeFromLibrary` is the one DELETE, and only on a click, one title: from Library (files off unless asked), or
 * from Completion for a title with nothing downloaded (files never).
 */
export interface ArrConnector {
  service: Service;
  getSystemStatus(): Promise<{ version: string | null }>;
  /** Titles with at least one file. Scores are null here: call `getUnit` before selecting. */
  listUnits(): Promise<LibraryUnit[]>;
  /** Fresh unit with the real file scores; null when it is gone or has no file. */
  getUnit(ref: UnitRef): Promise<LibraryUnit | null>;
  /** Sonarr only: the episodes of a season that have a file, for the episode by episode search. */
  listEpisodeIds(ref: UnitRef): Promise<{ id: number; episodeNumber: number }[]>;
  search(ref: UnitRef): Promise<Release[]>;
  grab(release: Pick<Release, 'guid' | 'indexerId'>): Promise<void>;
  queue(): Promise<QueueEntry[]>;
  inspectDownload(downloadId: string): Promise<ReceivedFile[]>;
  forceImport(downloadId: string, files: ReceivedFile[]): Promise<{ commandId: number }>;
  commandStatus(commandId: number): Promise<{ status: string; result: string | null }>;
  /**
   * Sets the title to not monitored, so that the service does not upgrade it later. A film: the film. A season or an
   * episode: the episodes of it that have a file, never the series, so that new episodes stay monitored.
   */
  stopMonitoring(ref: UnitRef): Promise<void>;
  /** Sonarr only, read only: the seasons of a series that are not over (an episode still to air, or nothing announced yet). */
  airingSeasons?(seriesId: number, now: Date): Promise<number[]>;
  /**
   * Sonarr only: monitors the series, its seasons that are not over and the ones to come, then searches their episodes already
   * out and missing. The other seasons keep their setting. Null, with nothing written, when the series has ended.
   */
  followSeries?(series: { seriesId: number; tvdbId: number | null }, now: Date): Promise<{ seasons: number[]; searched: number } | null>;
  /**
   * The downloads (torrent hashes for a torrent) whose import brought in these files, read from the history of the title.
   * Read only. Empty when the history does not say.
   */
  importDownloadIds(ref: UnitRef, fileIds: number[]): Promise<string[]>;
  /**
   * Read only: the ids of one film or series and whether anything of it is downloaded (a file, or an entry in the queue).
   * Null when it is gone. A file state the service does not say counts as downloaded.
   */
  titleState(ref: { kind: 'movie'; movieId: number } | { kind: 'series'; seriesId: number }): Promise<TitleState | null>;
  /**
   * Removes one film (Radarr) or one whole series (Sonarr). Relies on the service to DELETE. Returns false when the
   * title is already gone. Files and the import exclusion stay unless asked.
   */
  removeFromLibrary(
    ref: { kind: 'movie'; movieId: number } | { kind: 'series'; seriesId: number },
    options: { deleteFiles: boolean; addImportExclusion: boolean },
    /** Called before DELETE with the ids of the title just re-read: an id of the service can come to name another title. Throw to abort. */
    beforeDelete?: (current: { tmdbId: number | null; tvdbId: number | null }) => void,
  ): Promise<boolean>;
}

export type ConnectorProvider = () => ArrConnector[];
