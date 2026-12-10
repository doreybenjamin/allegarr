import { ArrError, isHttpRefusal } from '../arr/http.js';
import type { ArrConnector, Release, Service, UnitRef } from '../arr/types.js';
import { audit } from '../auth/audit.js';
import { replaceCandidates, selectForUnit, wantsQualityHunt } from '../library/store-candidates.js';
import { getSettings } from '../settings.js';
import { hasExcludedTerm } from '../selection/excluded-terms.js';
import { isExcludedIndexer } from '../selection/excluded-indexers.js';
import { isIgnorableRejection } from '../selection/rejections.js';
import { downloadCost } from '../selection/download-cost.js';
import { addDownloadToRatio, trackerRules } from '../trackers/store.js';
import { currentFileFields, ReplacementFollower, stopFields, type ReplacerDeps } from './follow.js';
import { canonicalIds, parseIds, ReplacementError, sameFile, SERVICE_NAME, type Row, type StoredRelease } from './model.js';
import { isLibraryRemoveRunning } from '../library/remove-lock.js';
import { hasActiveReplacement } from './queries.js';
import { confirmationReason, LIBRARY_FILE_CHANGED, planImport } from './received-files.js';
import { refreshAfterFileChange, removeTitle } from './title-updates.js';

export { ACTIVE_STATE_SQL, ReplacementError, type ReplacementErrorCode, type ReplacementState } from './model.js';
export { hasActiveReplacement, isReplacementRunning, listReplacements, underReplacementSql, type ReplacementResult } from './queries.js';
export type { ReceivedFileSummary, ReplacementView } from '../../shared/types.js';

/** A re-search this recent is used again for the confirmation of a lower score, instead of a second search. */

interface CandidateRow {
  id: number;
  title_key: string;
  guid: string;
  title: string;
  size_bytes: number;
  lower_score: number;
}

interface TitleRow {
  key: string;
  service: Service;
  ref: string;
  title: string;
  size_bytes: number | null;
  file_ids: string | null;
}

/**
 * Replaces a title by a lighter release, one click at a time. It never deletes anything: Radarr and Sonarr remove the old
 * file themselves at import, and only a forced import can make them do so. The state lives in the database, so `tick`
 * picks up after a restart.
 */export class Replacer extends ReplacementFollower {
  /** The last re-search of each title, kept in memory only: release guids may hold passkeys. */

  constructor(deps: ReplacerDeps) {
    super(deps);
    // A process stopped during `start`. Without the snapshot of the queue, no grab was sent. With it, one may have been.
    const stale = deps.db.prepare("SELECT id, title_key, indexer, known_download_ids FROM replacements WHERE state = 'starting'").all() as Pick<Row, 'id' | 'title_key' | 'indexer' | 'known_download_ids'>[];
    for (const row of stale) {
      if (row.known_download_ids === null) deps.db.prepare('DELETE FROM replacements WHERE id = ?').run(row.id);
      else this.markGrabbed(row.id, row.title_key, row.indexer ?? '');
    }
  }

  /** All the checks come before the grab. The line is claimed first: simultaneous clicks make a single call. */
  async start(
    candidateId: number,
    opts: { confirmLowerScore: boolean; stopMonitoring?: boolean; removeOldTorrent?: boolean; removeOldFiles?: boolean; expected?: { releaseTitle: string; sizeBytes: number } },
  ): Promise<{ replacementId: number }> {
    const { db } = this.deps;
    const candidate = db.prepare('SELECT id, title_key, guid, title, size_bytes, lower_score FROM candidates WHERE id = ?').get(candidateId) as CandidateRow | undefined;
    if (!candidate) throw new ReplacementError('NOT_FOUND', 'This release is no longer offered.');
    // The click names the release the page showed: a choice that is no longer that release is never started.
    if (opts.expected && (opts.expected.releaseTitle !== candidate.title || opts.expected.sizeBytes !== candidate.size_bytes)) {
      throw new ReplacementError('RELEASE_GONE', "This title’s choices changed since they were shown: check the updated list before replacing.");
    }
    if (candidate.lower_score === 1 && !opts.confirmLowerScore) throw this.confirmRequired();

    const title = db.prepare('SELECT key, service, ref, title, size_bytes, file_ids FROM titles WHERE key = ?').get(candidate.title_key) as TitleRow;
    const connector = this.connector(title.service);
    if (!connector) throw new ReplacementError('NO_CONNECTOR', `${SERVICE_NAME[title.service]} is not configured.`);

    const id = this.claim(title);
    let grabSent = false;
    try {
      const ref = JSON.parse(title.ref) as UnitRef;
      const fresh = await connector.getUnit(ref);
      if (!fresh) {
        removeTitle(db, title.key, ref);
        throw new ReplacementError('NOT_FOUND', "This title is no longer in the library.");
      }
      if (!sameFile(title.size_bytes, parseIds(title.file_ids), fresh)) {
        refreshAfterFileChange(db, title.key, fresh);
        throw new ReplacementError('FILE_CHANGED', 'The current file changed: gain was recalculated.');
      }

      const releases = await this.search(ref, connector);
      const release = releases.find((r) => r.guid === candidate.guid);
      // Still the release shown (same size), still refused for nothing but "not an upgrade", still seeded, and not excluded
      // by a term or an indexer added to the settings since the scan.
      const settings = getSettings(db);
      const stillValid =
        release &&
        release.sizeBytes === candidate.size_bytes &&
        release.rejections.every(isIgnorableRejection) &&
        (release.protocol !== 'torrent' || (release.seeders ?? 0) > 0) &&
        !hasExcludedTerm(release.title, settings.excludedTerms) &&
        !isExcludedIndexer(release.indexer, settings.excludedIndexers);
      if (!stillValid) {
        // The fresh results are a whole search: they give the title its new choices.
        const at = this.deps.now().toISOString();
        db.transaction(() => replaceCandidates(db, title.key, selectForUnit(releases, fresh, settings, wantsQualityHunt(db, title.key)), at))();
        throw new ReplacementError('RELEASE_GONE', "This release is no longer available: this title’s choices were updated.");
      }

      const currentScore = fresh.scoreMin ?? 0;
      if (release.score < currentScore && !opts.confirmLowerScore) {
        db.prepare('UPDATE candidates SET score = ?, score_delta = ?, lower_score = 1 WHERE id = ?').run(release.score, release.score - currentScore, candidate.id);
        throw this.confirmRequired();
      }

      // The old torrent leaves qBittorrent at the end only for a freeleech release, as checked now, and only when the click asked.
      const removeOld = !!opts.removeOldTorrent && downloadCost(release, trackerRules(db, this.deps.now())).freeleech && release.protocol === 'torrent';
      let oldDownloadIds: string[] = [];
      if (removeOld) {
        try {
          oldDownloadIds = await connector.importDownloadIds(ref, fresh.fileIds);
        } catch {
          // The history did not answer: the replacement goes on, and the old torrent stays, which the line will say.
        }
      }

      // What is already in the queue for this title cannot be the download about to start.
      const known = (await connector.queue()).filter((e) => e.refKey === title.key).map((e) => e.downloadId);
      const stored: StoredRelease = {
        releaseTitle: release.title,
        sizeBytes: release.sizeBytes,
        qualityName: release.qualityName,
        upgradeAllowed: fresh.profile.upgradeAllowed,
        cutoffFormatScore: fresh.profile.cutoffFormatScore,
        heavier: release.sizeBytes > fresh.sizeBytes,
      };
      db.prepare(
        `UPDATE replacements SET candidate = ?, indexer = ?, old_size_bytes = ?, old_file_ids = ?, known_download_ids = ?, announced_score = ?, min_score = ?, stop_monitoring = ?,
           remove_old_torrent = ?, remove_old_files = ?, old_download_ids = ? WHERE id = ?`,
      ).run(
        JSON.stringify(stored), release.indexer, fresh.sizeBytes, JSON.stringify(fresh.fileIds), JSON.stringify(known), release.score, fresh.profile.minFormatScore, opts.stopMonitoring ? 1 : 0,
        removeOld ? 1 : 0, removeOld && opts.removeOldFiles ? 1 : 0, removeOld ? JSON.stringify(oldDownloadIds) : null, id,
      );

      grabSent = true;
      try {
        await connector.grab({ guid: release.guid, indexerId: release.indexerId });
      } catch (e) {
        // Anything but a refusal may have reached the service: a second click must not grab again, the queue will tell.
        if (isHttpRefusal(e)) throw e;
      }
      this.markGrabbed(id, title.key, release.indexer);
      // The download is under way: what the tracker counts for it goes into the ratio the user keeps there.
      const cost = downloadCost(release, trackerRules(db, this.deps.now())).costBytes;
      if (cost) addDownloadToRatio(db, release.indexer, cost, this.deps.now());
      return { replacementId: id };
    } catch (e) {
      if (grabSent) {
        const detail = e instanceof ArrError ? e.message : 'unexpected error';
        this.move(id, 'starting', 'failed', { error: `${SERVICE_NAME[title.service]} refused the download (${detail}). The old file was not touched.` });
      } else {
        db.prepare('DELETE FROM replacements WHERE id = ?').run(id);
      }
      throw e;
    }
  }

  /** The user chose to import what was received. Files that are not those of the title are never imported. */
  async forceAfterConfirmation(replacementId: number): Promise<void> {
    const row = this.waitingForUser(replacementId);
    const connector = this.connector(row.service);
    if (!connector) throw new ReplacementError('NO_CONNECTOR', `${SERVICE_NAME[row.service]} is not configured.`);

    this.busy.add(row.id);
    try {
      const plan = planImport(row, await connector.inspectDownload(row.download_id!));
      const unit = await connector.getUnit(JSON.parse(row.ref) as UnitRef);
      const libraryFileIds = unit?.fileIds ?? [];
      const libraryChanged = canonicalIds(libraryFileIds) !== canonicalIds(parseIds(row.old_file_ids));
      const summary = JSON.stringify(plan.summary);
      if (plan.blocked || libraryChanged || summary !== row.received_files) {
        const reason = plan.blocked ?? (libraryChanged ? LIBRARY_FILE_CHANGED : confirmationReason(row, plan, libraryFileIds)) ?? 'Received files changed: check them before confirming.';
        this.move(row.id, 'needs_confirmation', 'needs_confirmation', { error: reason, ...stopFields(plan), ...currentFileFields(row, unit) });
        if (plan.blocked) throw new ReplacementError('CANNOT_FORCE', reason);
        throw this.confirmRequired();
      }
      await this.force(row, connector, plan, true);
    } finally {
      this.busy.delete(row.id);
    }
  }

  /** The old file stays. So do the download and its queue entry: nothing is asked of the service. */
  abandon(replacementId: number): void {
    const row = this.waitingForUser(replacementId);
    const { db } = this.deps;
    db.transaction(() => {
      this.move(row.id, 'needs_confirmation', 'abandoned', {
        error: `Replacement abandoned: the old file stays in place. The download remains in the client and in the queue of ${SERVICE_NAME[row.service]}, remove it yourself if needed.`,
      });
      audit(db, 'replacement_abandoned', { titleKey: row.title_key }, this.deps.now());
    })();
  }

  /** Through the search gate, as any search. Always a fresh one: the release is checked again just before every download. */
  private search(ref: UnitRef, connector: ArrConnector): Promise<Release[]> {
    return this.deps.gate.run(() => connector.search(ref));
  }

  private confirmRequired(): ReplacementError {
    return new ReplacementError('CONFIRM_REQUIRED', 'This action requires confirmation.');
  }

  private waitingForUser(id: number): Row {
    const row = this.deps.db.prepare('SELECT * FROM replacements WHERE id = ?').get(id) as Row | undefined;
    if (!row) throw new ReplacementError('NOT_FOUND', 'Replacement not found.');
    if (row.state !== 'needs_confirmation' || this.busy.has(id)) throw new ReplacementError('INVALID_STATE', "This replacement is no longer waiting for a response.");
    return row;
  }

  private claim(title: TitleRow): number {
    const { db } = this.deps;
    const at = this.deps.now().toISOString();
    const taken = () => new ReplacementError('ALREADY_RUNNING', 'A replacement is already running for this title.');
    try {
      return db.transaction(() => {
        if (hasActiveReplacement(db, title.key) || isLibraryRemoveRunning(title.key, title.ref)) throw taken();
        const inserted = db
          .prepare(
            `INSERT INTO replacements (title_key, service, ref, title, candidate, state, old_size_bytes, old_file_ids, created_at, updated_at)
             VALUES (?, ?, ?, ?, '{}', 'starting', ?, ?, ?, ?)`,
          )
          .run(title.key, title.service, title.ref, title.title, title.size_bytes, title.file_ids ?? '[]', at, at);
        return Number(inserted.lastInsertRowid);
      })();
    } catch (e) {
      if (e instanceof Error && 'code' in e && e.code === 'SQLITE_CONSTRAINT_UNIQUE') throw taken();
      throw e;
    }
  }

  /** The grab went out, or may have: from here the line follows the queue. */
  private markGrabbed(id: number, titleKey: string, indexer: string): void {
    const { db } = this.deps;
    const now = this.deps.now();
    db.transaction(() => {
      if (this.move(id, 'starting', 'downloading', { grabbed_at: now.toISOString() })) audit(db, 'replacement_started', { titleKey, indexer }, now);
    })();
  }

}
