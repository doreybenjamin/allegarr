import type { LibraryUnit, Service } from '../arr/types.js';

// The replacement line as stored, and what the replacer modules share about it.

export type ReplacementState = 'starting' | 'downloading' | 'importing' | 'needs_confirmation' | 'forcing_import' | 'replaced' | 'abandoned' | 'failed';

export type ReplacementErrorCode =
  | 'NOT_FOUND'
  | 'ALREADY_RUNNING'
  | 'CONFIRM_REQUIRED'
  | 'RELEASE_GONE'
  | 'FILE_CHANGED'
  | 'NO_CONNECTOR'
  /** The replacement is not, or no longer, waiting for this action. */
  | 'INVALID_STATE'
  /** The received files cannot be imported, whatever the user says. */
  | 'CANNOT_FORCE';

export class ReplacementError extends Error {
  constructor(
    readonly code: ReplacementErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ReplacementError';
  }
}

/** Condition on `state`. Must stay the same as the partial unique index on `replacements` (see the migrations). */
export const ACTIVE_STATE_SQL = "NOT IN ('replaced', 'failed', 'abandoned')";

export const SERVICE_NAME: Record<Service, string> = { radarr: 'Radarr', sonarr: 'Sonarr' };

/** Largest gap between a size and the one it should match, as a share of the expected one. */
export const MAX_SIZE_GAP = 0.1;

export interface Row {
  id: number;
  title_key: string;
  service: Service;
  ref: string;
  title: string;
  candidate: string;
  state: ReplacementState;
  old_size_bytes: number;
  old_file_ids: string;
  new_size_bytes: number | null;
  gain_bytes: number | null;
  indexer: string | null;
  download_id: string | null;
  known_download_ids: string;
  grabbed_at: string | null;
  forcing_at: string | null;
  command_id: number | null;
  announced_score: number;
  real_score: number | null;
  min_score: number;
  received_files: string | null;
  service_message: string | null;
  missing_since: string | null;
  ambiguous_download: number;
  force_refused: number;
  force_blocked: number;
  progress: number | null;
  stop_monitoring: number;
  monitoring_result: 'stopped' | 'failed' | null;
  remove_old_torrent: number;
  remove_old_files: number;
  old_download_ids: string | null;
  old_torrent_result: 'removed' | 'not_found' | 'failed' | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

/** What is kept of a release: never the guid, which can hold a passkey. */
export interface StoredRelease {
  releaseTitle: string;
  sizeBytes: number;
  qualityName: string;
  upgradeAllowed: boolean;
  cutoffFormatScore: number;
  /** The release was no lighter than the file it replaces: a film kept for its quality, not for its gain. */
  heavier?: boolean;
}

export const canonicalIds = (ids: number[]) => JSON.stringify([...ids].sort((a, b) => a - b));
export const parseIds = (json: string | null) => JSON.parse(json ?? '[]') as number[];
export const sameFile = (sizeBytes: number | null, fileIds: number[], unit: LibraryUnit) => sizeBytes === unit.sizeBytes && canonicalIds(fileIds) === canonicalIds(unit.fileIds);
export const fileChanged = (row: Row, unit: LibraryUnit) => !sameFile(row.old_size_bytes, parseIds(row.old_file_ids), unit);
export const announcedSize = (row: Row) => (JSON.parse(row.candidate) as StoredRelease).sizeBytes;
export const allowsHeavier = (row: Row) => (JSON.parse(row.candidate) as StoredRelease).heavier === true;
export const withinGap = (size: number, expected: number) => Math.abs(size - expected) <= expected * MAX_SIZE_GAP;
