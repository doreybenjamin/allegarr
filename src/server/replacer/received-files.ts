import type { ReceivedFile, UnitRef } from '../arr/types.js';
import { isAlreadyImportedNotice, isIgnorableImportRejection, isNotAnUpgradeImportRefusal } from '../selection/rejections.js';
import type { ReceivedFileSummary } from '../../shared/types.js';
import { allowsHeavier, announcedSize, canonicalIds, parseIds, SERVICE_NAME, withinGap, type Row } from './model.js';

// What a download holds, and what of it may be imported. A scene release brings its sample, sometimes extras: Radarr
// lists them with their own refusal (`Sample`), and importing them would put a sample in place of the film.

const MAX_TEXT_LENGTH = 500;

/**
 * Text of the services, for display and storage. Messages can name folders ("… eligible for import in /data/x y/z.mkv"):
 * in each message, everything after the start of a path goes, whatever characters it holds.
 */
export function displayText(messages: string[]): string {
  return messages
    .map((m) => m.replace(/(^|[\s'"(\[])(?:[A-Za-z]:[\\/]|\\\\|\/)[\s\S]*$/, '$1[chemin]'))
    .join(' ; ')
    .slice(0, MAX_TEXT_LENGTH);
}

export interface ImportPlan {
  /** The files that would be imported. Empty when `blocked` is set. */
  importable: ReceivedFile[];
  /** Every received file, with why it stays out. Never holds paths. */
  summary: ReceivedFileSummary[];
  /** Why nothing can be imported, whatever the user says; null when `importable` can be. */
  blocked: string | null;
}

const fileName = (f: ReceivedFile) => f.name.split(/[\\/]/).pop()!;

/**
 * Only a file whose refusals are all ignorable may be imported. A film imports exactly one file, a season or an episode at
 * most one file per episode. A file that could be imported but is not recognized as the title's stops everything: the
 * download may not be the one of the click.
 */
export function planImport(row: Pick<Row, 'service' | 'title_key' | 'ref'>, files: ReceivedFile[]): ImportPlan {
  const name = SERVICE_NAME[row.service];
  const kind = (JSON.parse(row.ref) as UnitRef).kind;
  const reasons = new Map<ReceivedFile, string>();
  for (const f of files) {
    const refused = f.rejections.filter((r) => !isIgnorableImportRejection(r));
    if (refused.length > 0) reasons.set(f, `Rejected by ${name} : ${displayText([...new Set(refused)])}`);
    else if (kind !== 'movie' && f.episodeIds.length === 0) reasons.set(f, "Rejected: no episode is recognized in it.");
  }
  const candidates = files.filter((f) => !reasons.has(f));
  const summary = files
    .map((f) => ({ name: fileName(f), sizeBytes: f.sizeBytes, score: f.score, excludedReason: reasons.get(f) ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.score - b.score || a.sizeBytes - b.sizeBytes);

  const blocked = (reason: string): ImportPlan => ({ importable: [], summary, blocked: reason });
  if (files.length === 0) return blocked(`${name} lists no file for this download: nothing can be imported.`);
  if (candidates.some((f) => f.refKey !== row.title_key)) return blocked("A received file is not recognized as belonging to this title: nothing will be imported.");
  if (candidates.length === 0) {
    return blocked(`No received file can be imported: ${displayText([...new Set(reasons.values())])}`);
  }
  if (kind === 'movie' && candidates.length > 1) {
    return blocked(`Several received files could be the movie (${candidates.length}): Allegarr will not choose one for you. Nothing will be imported.`);
  }
  const episodes = candidates.flatMap((f) => f.episodeIds);
  if (new Set(episodes).size !== episodes.length) {
    return blocked("Several received files carry the same episode: Allegarr will not choose one for you. Nothing will be imported.");
  }
  return { importable: candidates, summary, blocked: null };
}

/** Why the user decides when the service says a file of this download was already imported. */
export const alreadyImportedReason = (service: Row['service']): string =>
  `${SERVICE_NAME[service]} indicates a file from this download was already imported. Check in ${SERVICE_NAME[service]} which file the title has now: forcing import replaces the old file with the received ones.`;

export const lowestScore = (files: ReceivedFile[]) => (files.length === 0 ? null : Math.min(...files.map((f) => f.score)));

export const LIBRARY_FILE_CHANGED = "The title’s file is no longer the one from when the replacement started: check it before confirming.";

/**
 * Why the import needs the user. null: this is the download of the click and the files to import keep the promise of the
 * release, the click is enough. A queue entry says nothing of which release it comes from, so what would be imported is
 * compared with it. Excluded files count for nothing here.
 */
export function confirmationReason(row: Row, plan: ImportPlan, libraryFileIds: number[]): string | null {
  if (plan.blocked) return plan.blocked;
  const files = plan.importable;
  if (row.ambiguous_download === 1) return "Several new downloads appeared for this title: this one may not be the chosen release.";
  if (canonicalIds(libraryFileIds) !== canonicalIds(parseIds(row.old_file_ids))) return LIBRARY_FILE_CHANGED;
  const total = files.reduce((sum, f) => sum + f.sizeBytes, 0);
  if (total >= row.old_size_bytes && !allowsHeavier(row)) return "The received file is not lighter than the current file.";
  if (!withinGap(total, announcedSize(row))) return "The received size is too far from the announced size: this may not be the chosen release.";
  const others = files.flatMap((f) => f.rejections).filter((r) => !isNotAnUpgradeImportRefusal(r) && !isAlreadyImportedNotice(r));
  if (others.length > 0) return `${SERVICE_NAME[row.service]} reports another rejection on the received file: ${displayText([...new Set(others)])}`;
  const real = lowestScore(files)!;
  if (real < row.announced_score) return `The actual score of the received file (${real}) is lower than the announced score (${row.announced_score}).`;
  if (real < row.min_score) return `The actual score of the received file (${real}) is lower than the profile minimum (${row.min_score}).`;
  return null;
}

/** Total size of the files a force sent, read back from the stored summary. */
export function importedTotal(row: Row): number | null {
  const files = JSON.parse(row.received_files ?? '[]') as Partial<ReceivedFileSummary>[];
  const sent = files.filter((f) => !f.excludedReason);
  return sent.length === 0 ? null : sent.reduce((sum, f) => sum + (f.sizeBytes ?? 0), 0);
}
