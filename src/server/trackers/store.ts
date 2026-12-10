import { audit } from '../auth/audit.js';
import type { Db } from '../db/index.js';
import { freeleechActive, trackerKey, type TrackerPrivacy, type TrackerRule } from '../selection/download-cost.js';
import { BYTES_PER_GB } from '../settings.js';
import type { ProwlarrIndexerView, TrackerView } from '../../shared/types.js';

// The trackers as the user describes them. Prowlarr only proposes names: once a tracker is listed, what the user set on
// it (its name, its privacy, whether it is in freeleech, whether Allegarr looks at it) is never overwritten.

export type TrackerErrorCode = 'NOT_FOUND' | 'NAME_REQUIRED' | 'NAME_TAKEN' | 'INVALID_DATES' | 'INVALID_RATIO';

export class TrackerError extends Error {
  constructor(
    readonly code: TrackerErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'TrackerError';
  }
}

interface Row {
  id: number;
  name: string;
  privacy: TrackerPrivacy;
  enabled: number;
  full_freeleech: number;
  freeleech_from: string | null;
  freeleech_until: string | null;
  ratio: number | null;
  downloaded_bytes: number | null;
  min_ratio: number;
  ratio_updated_at: string | null;
}

const COLUMNS = 'id, name, privacy, enabled, full_freeleech, freeleech_from, freeleech_until, ratio, downloaded_bytes, min_ratio, ratio_updated_at';

const toView = (row: Row, now: Date): TrackerView => {
  const window = { fullFreeleech: row.full_freeleech === 1, freeleechFrom: row.freeleech_from, freeleechUntil: row.freeleech_until };
  return {
    id: row.id,
    name: row.name,
    privacy: row.privacy,
    enabled: row.enabled === 1,
    ...window,
    freeleechActive: freeleechActive(window, now),
    ratio: row.ratio,
    downloadedGb: row.downloaded_bytes === null ? null : row.downloaded_bytes / BYTES_PER_GB,
    minRatio: row.min_ratio,
    ratioEnteredAt: row.ratio_updated_at,
  };
};

const getRow = (db: Db, id: number) => db.prepare(`SELECT ${COLUMNS} FROM trackers WHERE id = ?`).get(id) as Row | undefined;
/** The tracker a name stands for, compared the way an indexer is matched to it: case and the Prowlarr suffix aside. */
const byName = (db: Db, name: string) =>
  (db.prepare(`SELECT ${COLUMNS} FROM trackers`).all() as Row[]).find((r) => trackerKey(r.name) === trackerKey(name));

function cleanName(raw: string): string {
  const name = raw.trim();
  if (!name) throw new TrackerError('NAME_REQUIRED', 'Tracker name is required.');
  return name;
}

const taken = () => new TrackerError('NAME_TAKEN', 'A tracker already has this name.');

export function listTrackers(db: Db, now: Date = new Date()): TrackerView[] {
  return (db.prepare(`SELECT ${COLUMNS} FROM trackers ORDER BY name COLLATE NOCASE`).all() as Row[]).map((r) => toView(r, now));
}

/** The same list, as the pure cost function reads it: the freeleech of a tracker is the one in force at `now`. */
export const trackerRules = (db: Db, now: Date = new Date()): TrackerRule[] =>
  listTrackers(db, now).map((t) => ({
    name: t.name,
    privacy: t.privacy,
    enabled: t.enabled,
    fullFreeleech: t.freeleechActive,
    standing:
      t.ratio !== null && t.downloadedGb !== null && t.ratioEnteredAt !== null
        ? { ratio: t.ratio, downloadedBytes: t.downloadedGb * BYTES_PER_GB, minRatio: t.minRatio, enteredAt: t.ratioEnteredAt }
        : null,
  }));

/** An ISO date, normalized to UTC; null for none. Anything else is refused. */
function cleanDate(raw: string | null): string | null {
  if (raw === null || raw.trim() === '') return null;
  const at = Date.parse(raw);
  if (!Number.isFinite(at)) throw new TrackerError('INVALID_DATES', 'Unreadable freeleech date.');
  return new Date(at).toISOString();
}

export function addTracker(db: Db, input: { name: string; privacy: TrackerPrivacy }, now: Date): TrackerView {
  const name = cleanName(input.name);
  if (byName(db, name)) throw taken();
  return db.transaction(() => {
    const { lastInsertRowid } = db.prepare('INSERT INTO trackers (name, privacy, updated_at) VALUES (?, ?, ?)').run(name, input.privacy, now.toISOString());
    audit(db, 'tracker_added', { name }, now);
    return toView(getRow(db, Number(lastInsertRowid))!, now);
  })();
}

/** One tracker, and only the fields given. */
export function updateTracker(
  db: Db,
  id: number,
  patch: {
    name?: string | undefined;
    privacy?: TrackerPrivacy | undefined;
    enabled?: boolean | undefined;
    fullFreeleech?: boolean | undefined;
    /** ISO dates; null removes the bound. */
    freeleechFrom?: string | null | undefined;
    freeleechUntil?: string | null | undefined;
    /** The ratio typed by the user and the volume downloaded there (GB): both or neither; null clears them. */
    ratio?: number | null | undefined;
    downloadedGb?: number | null | undefined;
    minRatio?: number | undefined;
  },
  now: Date,
): TrackerView {
  const row = getRow(db, id);
  if (!row) throw new TrackerError('NOT_FOUND', 'Tracker not found.');
  const name = patch.name === undefined ? row.name : cleanName(patch.name);
  const other = byName(db, name);
  if (other && other.id !== id) throw taken();
  const next = {
    name,
    privacy: patch.privacy ?? row.privacy,
    enabled: patch.enabled === undefined ? row.enabled : patch.enabled ? 1 : 0,
    full_freeleech: patch.fullFreeleech === undefined ? row.full_freeleech : patch.fullFreeleech ? 1 : 0,
    freeleech_from: patch.freeleechFrom === undefined ? row.freeleech_from : cleanDate(patch.freeleechFrom),
    freeleech_until: patch.freeleechUntil === undefined ? row.freeleech_until : cleanDate(patch.freeleechUntil),
  };
  if (next.freeleech_from && next.freeleech_until && next.freeleech_until <= next.freeleech_from) {
    throw new TrackerError('INVALID_DATES', 'Freeleech end must be after its start.');
  }
  // The ratio and the volume go together: one without the other says nothing. A new entry takes today's date.
  const ratio = patch.ratio === undefined ? row.ratio : patch.ratio;
  const downloaded = patch.downloadedGb === undefined ? row.downloaded_bytes : patch.downloadedGb === null ? null : Math.round(patch.downloadedGb * BYTES_PER_GB);
  if ((ratio === null) !== (downloaded === null)) {
    throw new TrackerError('INVALID_RATIO', 'Ratio and downloaded volume go together: enter both, or neither.');
  }
  const entryChanged = ratio !== row.ratio || downloaded !== row.downloaded_bytes;
  const nextEntry = { ratio, downloaded_bytes: downloaded, min_ratio: patch.minRatio ?? row.min_ratio, ratio_updated_at: ratio === null ? null : entryChanged ? now.toISOString() : row.ratio_updated_at };
  const changed = [
    next.name !== row.name && 'name',
    next.privacy !== row.privacy && 'privacy',
    next.enabled !== row.enabled && 'enabled',
    next.full_freeleech !== row.full_freeleech && 'fullFreeleech',
    next.freeleech_from !== row.freeleech_from && 'freeleechFrom',
    next.freeleech_until !== row.freeleech_until && 'freeleechUntil',
    entryChanged && 'ratio',
    nextEntry.min_ratio !== row.min_ratio && 'minRatio',
  ].filter((f): f is string => typeof f === 'string');
  if (changed.length === 0) return toView(row, now);
  return db.transaction(() => {
    db.prepare(
      'UPDATE trackers SET name = ?, privacy = ?, enabled = ?, full_freeleech = ?, freeleech_from = ?, freeleech_until = ?, ratio = ?, downloaded_bytes = ?, min_ratio = ?, ratio_updated_at = ?, updated_at = ? WHERE id = ?',
    ).run(
      next.name, next.privacy, next.enabled, next.full_freeleech, next.freeleech_from, next.freeleech_until,
      nextEntry.ratio, nextEntry.downloaded_bytes, nextEntry.min_ratio, nextEntry.ratio_updated_at, now.toISOString(), id,
    );
    audit(db, 'tracker_updated', { name: next.name, fields: changed.join(',') }, now);
    return toView(getRow(db, id)!, now);
  })();
}

/**
 * A download of `costBytes` has started on `indexer`: the volume downloaded there grows by it and the ratio follows, the
 * uploaded total (ratio × downloaded) staying as typed. The date of the entry is kept: it is still the user's last word,
 * so the result turns "to check" in time. Nothing happens without an entry; the user corrects it by hand in the settings.
 */
export function addDownloadToRatio(db: Db, indexer: string, costBytes: number, now: Date): void {
  const row = byName(db, indexer);
  if (!row || row.ratio === null || row.downloaded_bytes === null || costBytes <= 0) return;
  const downloaded = row.downloaded_bytes + Math.round(costBytes);
  const ratio = (row.ratio * row.downloaded_bytes) / downloaded;
  db.transaction(() => {
    db.prepare('UPDATE trackers SET ratio = ?, downloaded_bytes = ?, updated_at = ? WHERE id = ?').run(ratio, downloaded, now.toISOString(), row.id);
    audit(db, 'tracker_ratio_adjusted', { name: row.name, addedBytes: Math.round(costBytes) }, now);
  })();
}

export const TRACKER_NAME_MAX = 100;

/** Adds the torrent indexers Prowlarr lists that are not known yet, by name. Nothing already there is touched or removed. */
export function syncTrackers(db: Db, indexers: readonly ProwlarrIndexerView[], now: Date): { added: number } {
  return db.transaction(() => {
    let added = 0;
    const insert = db.prepare('INSERT INTO trackers (name, privacy, updated_at) VALUES (?, ?, ?)');
    for (const indexer of indexers) {
      const name = indexer.name.trim();
      // Same limit as a name typed by hand: a longer one from Prowlarr is left out rather than cut.
      if (indexer.protocol !== 'torrent' || !name || name.length > TRACKER_NAME_MAX || byName(db, name)) continue;
      insert.run(name, indexer.privacy, now.toISOString());
      added += 1;
    }
    audit(db, 'trackers_synced', { added }, now);
    return { added };
  })();
}
