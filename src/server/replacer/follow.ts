import { ArrError, isHttpRefusal } from '../arr/http.js';
import type { ArrConnector, ConnectorProvider, LibraryUnit, QueueEntry, Service, UnitRef } from '../arr/types.js';
import { audit } from '../auth/audit.js';
import type { Db } from '../db/index.js';
import type { SearchGate } from '../scanner/search-gate.js';
import { isAlreadyImportedNotice, isNotAnUpgradeImportRefusal } from '../selection/rejections.js';
import { allowsHeavier, announcedSize, fileChanged, SERVICE_NAME, withinGap, type ReplacementState, type Row } from './model.js';
import { alreadyImportedReason, confirmationReason, displayText, importedTotal, lowestScore, planImport, type ImportPlan } from './received-files.js';
import { downloadsUnderReplacement } from './queries.js';
import { storeNewFile } from './title-updates.js';
import { inCleanupCategories } from '../cleanup/eligible.js';
import { torrentHash, type QbitClient } from '../qbit/client.js';
import { getSettings } from '../settings.js';

// The follow-up of the replacement lines, from the grab to the end: queue, blocked import, forced import, time limits.

const NOT_IN_QUEUE_LIMIT_MS = 15 * 60_000;
const DOWNLOAD_LIMIT_MS = 7 * 86_400_000;
const FORCED_IMPORT_LIMIT_MS = 6 * 3_600_000;
const MONITORING_LIMIT_MS = 24 * 3_600_000;

export interface ReplacerDeps {
  db: Db;
  connectors: ConnectorProvider;
  now: () => Date;
  gate: SearchGate;
  /** The saved qBittorrent, read at each call; null when it is not connected. Only the old torrent of a replacement uses it. */
  qbit?: () => QbitClient | null;
}

/** Share already received, from 0 to 1, or null when the service does not say. */
function downloadProgress(entry: QueueEntry): number | null {
  if (entry.sizeBytes === null || entry.sizeLeftBytes === null || entry.sizeBytes <= 0) return null;
  return Math.min(1, Math.max(0, 1 - entry.sizeLeftBytes / entry.sizeBytes));
}

const OTHER_FILE = 'The title’s file changed without this release.';

/** The follow-up of every running line. The user actions live in the Replacer, which extends it. */
/** Time since a stored date. A missing or unreadable date counts as long ago: every limit is then reached, never skipped forever. */
const msSince = (now: number, iso: string | null | undefined): number => {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(at) ? now - at : Number.POSITIVE_INFINITY;
};

export class ReplacementFollower {
  /** Lines with calls in flight: no second call, and no user action, until those answer. */
  protected readonly busy = new Set<number>();
  private ticking = false;

  constructor(protected readonly deps: ReplacerDeps) {}

  /** Follows every running line. A failure stays on its line, and a service that does not answer changes nothing. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const { db } = this.deps;
      const followed = "state IN ('downloading', 'importing', 'forcing_import')";
      const ids = db.prepare(`SELECT id FROM replacements WHERE ${followed} ORDER BY id`).all() as { id: number }[];
      const queues = new Map<Service, Promise<QueueEntry[]>>();
      const report = (e: unknown) => {
        if (!(e instanceof ArrError)) console.error(`Replacement tracking failed: ${e instanceof Error ? e.constructor.name : typeof e}`);
      };
      for (const { id } of ids) {
        if (this.busy.has(id)) continue;
        // Read here, not with the list: the calls of the previous lines take time, and the user can act meanwhile.
        const row = db.prepare(`SELECT * FROM replacements WHERE id = ? AND ${followed}`).get(id) as Row | undefined;
        if (!row) continue;
        this.busy.add(id);
        try {
          await this.follow(row, queues);
        } catch (e) {
          report(e);
        }
        try {
          this.enforceTimeLimit(id);
        } catch (e) {
          report(e);
        } finally {
          this.busy.delete(id);
        }
      }
      await this.stopMonitoring(report);
      await this.removeOldTorrents(report);
    } finally {
      this.ticking = false;
    }
  }

  /**
   * The titles whose replacement is over and whose click asked for it stop being monitored, so that the service does not
   * download a heavier version later. Never before the end, never for a failed or abandoned line. A refusal is final and
   * journaled; a service that does not answer is tried again on later passes, for a day.
   */
  private async stopMonitoring(report: (e: unknown) => void): Promise<void> {
    const { db } = this.deps;
    const rows = db.prepare("SELECT * FROM replacements WHERE state = 'replaced' AND stop_monitoring = 1 AND monitoring_result IS NULL ORDER BY id").all() as Row[];
    for (const row of rows) {
      const connector = this.connector(row.service);
      if (!connector) continue;
      if (msSince(this.deps.now().getTime(), row.updated_at) > MONITORING_LIMIT_MS) {
        this.recordMonitoring(row, 'failed');
        continue;
      }
      try {
        await connector.stopMonitoring(JSON.parse(row.ref) as UnitRef);
        this.recordMonitoring(row, 'stopped');
      } catch (e) {
        if (isHttpRefusal(e)) this.recordMonitoring(row, 'failed');
        else report(e);
      }
    }
  }

  /**
   * The old torrent of a freeleech replacement leaves qBittorrent, as its click asked: only once replaced, only the downloads
   * the history named for the old file, never the new download, and only in the cleanup categories. Its files go only when the
   * click asked too. A refusal is final; a qBittorrent that does not answer is tried again on later passes, for a day.
   */
  private async removeOldTorrents(report: (e: unknown) => void): Promise<void> {
    const { db } = this.deps;
    const rows = db.prepare("SELECT * FROM replacements WHERE state = 'replaced' AND remove_old_torrent = 1 AND old_torrent_result IS NULL ORDER BY id").all() as Row[];
    for (const row of rows) {
      const expired = msSince(this.deps.now().getTime(), row.updated_at) > MONITORING_LIMIT_MS;
      const qbit = this.deps.qbit?.() ?? null;
      if (!qbit) {
        if (expired) this.recordOldTorrent(row, 'failed', 0);
        continue;
      }
      const newDownload = row.download_id ? torrentHash(row.download_id) : null;
      const hashes = [...new Set((JSON.parse(row.old_download_ids ?? '[]') as string[]).flatMap((id) => torrentHash(id) ?? []))].filter((h) => h !== newDownload);
      const { cleanupCategories } = getSettings(db);
      try {
        let removed = 0;
        for (const hash of hashes) {
          const torrent = await qbit.getTorrent(hash);
          if (!torrent || !inCleanupCategories(torrent.category, cleanupCategories) || downloadsUnderReplacement(db).has(torrent.hash)) continue;
          await qbit.removeTorrent(torrent.hash, { deleteFiles: row.remove_old_files === 1 });
          removed += 1;
        }
        this.recordOldTorrent(row, removed > 0 ? 'removed' : 'not_found', removed);
      } catch (e) {
        if (isHttpRefusal(e) || expired) this.recordOldTorrent(row, 'failed', 0);
        else report(e);
      }
    }
  }

  private recordOldTorrent(row: Row, result: 'removed' | 'not_found' | 'failed', count: number): void {
    const { db } = this.deps;
    db.transaction(() => {
      const done = db.prepare('UPDATE replacements SET old_torrent_result = ? WHERE id = ? AND old_torrent_result IS NULL').run(result, row.id).changes > 0;
      if (!done) return;
      if (result === 'removed') audit(db, 'old_torrent_removed', { titleKey: row.title_key, count, deleteFiles: row.remove_old_files }, this.deps.now());
      else audit(db, 'old_torrent_not_removed', { titleKey: row.title_key, reason: result }, this.deps.now());
    })();
  }

  private recordMonitoring(row: Row, result: 'stopped' | 'failed'): void {
    const { db } = this.deps;
    db.transaction(() => {
      const done = db.prepare('UPDATE replacements SET monitoring_result = ? WHERE id = ? AND monitoring_result IS NULL').run(result, row.id).changes > 0;
      if (done) audit(db, result === 'stopped' ? 'monitoring_stopped' : 'monitoring_stop_failed', { titleKey: row.title_key }, this.deps.now());
    })();
  }


  protected connector(service: Service): ArrConnector | undefined {
    return this.deps.connectors().find((c) => c.service === service);
  }

  /** Moves a line, only if it is still in the expected state, and says if it did. Column names come from this file only. */
  protected move(id: number, from: ReplacementState, to: ReplacementState, fields: Record<string, string | number | null> = {}): boolean {
    const names = Object.keys(fields);
    const set = names.map((n) => `${n} = ?, `).join('');
    const { db } = this.deps;
    const moved = db.prepare(`UPDATE replacements SET ${set}state = ?, updated_at = ? WHERE id = ? AND state = ?`).run(...names.map((n) => fields[n]!), to, this.deps.now().toISOString(), id, from).changes > 0;
    // The title only: why it failed is the service's own text, kept on the line of the replacement.
    if (moved && to === 'failed') {
      const row = db.prepare('SELECT title_key FROM replacements WHERE id = ?').get(id) as { title_key: string };
      audit(db, 'replacement_failed', { titleKey: row.title_key }, this.deps.now());
    }
    return moved;
  }

  private async follow(row: Row, queues: Map<Service, Promise<QueueEntry[]>>): Promise<void> {
    const connector = this.connector(row.service);
    if (!connector) return;
    if (row.state === 'forcing_import') return this.followForcedImport(row, connector);

    let queue = queues.get(row.service);
    if (!queue) {
      queue = connector.queue();
      queues.set(row.service, queue);
    }
    const entries = await queue;

    if (row.download_id === null) {
      const known = JSON.parse(row.known_download_ids) as string[];
      const fresh = entries.filter((e) => e.refKey === row.title_key && !known.includes(e.downloadId));
      const entry = fresh[0];
      if (entry) {
        const ambiguous = fresh.length > 1 ? 1 : 0;
        this.move(row.id, row.state, row.state, { download_id: entry.downloadId, ambiguous_download: ambiguous });
        return this.followEntry({ ...row, download_id: entry.downloadId, ambiguous_download: ambiguous }, connector, entry);
      }
      if (msSince(this.deps.now().getTime(), row.grabbed_at) > NOT_IN_QUEUE_LIMIT_MS) await this.neverAppeared(row, connector);
      return;
    }

    const entry = entries.find((e) => e.downloadId === row.download_id);
    if (entry) {
      if (row.missing_since !== null) this.move(row.id, row.state, row.state, { missing_since: null });
      return this.followEntry(row, connector, entry);
    }
    return this.missing(row, connector);
  }

  private async followEntry(row: Row, connector: ArrConnector, entry: QueueEntry): Promise<void> {
    const name = SERVICE_NAME[row.service];
    const progress = downloadProgress(entry);
    if (entry.state === 'downloading' && progress !== row.progress) this.move(row.id, row.state, row.state, { progress });
    if (entry.state === 'failed') {
      const text = entry.message ? displayText([entry.message]) : null;
      this.move(row.id, row.state, 'failed', { error: `The download failed${text ? ` : ${text}` : '.'}`, service_message: text });
    } else if (entry.state === 'importing') {
      this.move(row.id, row.state, 'importing');
    } else if (entry.state === 'importBlocked') {
      const text = displayText(entry.messages);
      const known = (m: string) => isNotAnUpgradeImportRefusal(m) || isAlreadyImportedNotice(m);
      if (entry.messages.length === 0 || !entry.messages.every(known)) {
        // The sentence is ours; the words of the service stay apart, shown as its own in the detail.
        this.move(row.id, row.state, 'failed', {
          error: `${name} refused to import the downloaded file for a reason Allegarr does not recognize: nothing was forced. The old file is still in place and the download remains in the client.`,
          service_message: text || null,
        });
        return;
      }
      const plan = planImport(row, await connector.inspectDownload(row.download_id!));
      const unit = await connector.getUnit(JSON.parse(row.ref) as UnitRef);
      // An import the service says was already done is never forced on the click of the start alone: the user decides.
      const reason = confirmationReason(row, plan, unit?.fileIds ?? []) ?? (entry.messages.some(isAlreadyImportedNotice) ? alreadyImportedReason(row.service) : null);
      if (reason) {
        this.move(row.id, row.state, 'needs_confirmation', { error: reason, service_message: text, ...stopFields(plan), ...currentFileFields(row, unit) });
      } else {
        this.move(row.id, row.state, row.state, { service_message: text });
        await this.force(row, connector, plan, false);
      }
    }
  }

  /**
   * From here on the service removes the old file. The intent is written before the request, so nothing can send it twice:
   * only a clear no undoes it. After anything else the import may be running, and only the file of the title will tell.
   * An HTTP refusal goes to the user and is never sent again on its own. A refused connection is tried again on later ticks,
   * journaled once: such a retry is written to the journal only if it was not refused too.
   */
  protected async force(row: Row, connector: ArrConnector, plan: ImportPlan, confirmed: boolean): Promise<void> {
    const { db } = this.deps;
    const now = this.deps.now();
    const files = plan.importable;
    const realScore = lowestScore(files)!;
    const forcedDetails = { titleKey: row.title_key, confirmed: confirmed ? 1 : 0, announcedScore: row.announced_score, realScore };
    const silentRetry = !confirmed && row.force_refused === 1;
    const moved = db.transaction(() => {
      const done = this.move(row.id, row.state, 'forcing_import', {
        command_id: null,
        forcing_at: now.toISOString(),
        real_score: realScore,
        received_files: JSON.stringify(plan.summary),
        force_blocked: 0,
        error: null,
      });
      if (done && !silentRetry) audit(db, 'forced_import', forcedDetails, now);
      return done;
    })();
    if (!moved) return;

    try {
      const { commandId } = await connector.forceImport(row.download_id!, files);
      this.move(row.id, 'forcing_import', 'forcing_import', { command_id: commandId });
    } catch (e) {
      const httpRefusal = isHttpRefusal(e);
      if (httpRefusal || (e instanceof ArrError && e.connectionRefused)) {
        db.transaction(() => {
          if (httpRefusal) {
            this.move(row.id, 'forcing_import', 'needs_confirmation', {
              forcing_at: null,
              force_refused: 0,
              error: `${SERVICE_NAME[row.service]} refused the forced import (${(e as ArrError).message}). Nothing was imported: you decide.`,
            });
          } else {
            this.move(row.id, 'forcing_import', row.state, { forcing_at: null, error: row.error, force_refused: confirmed ? row.force_refused : 1 });
          }
          if (!silentRetry) audit(db, 'forced_import_refused', { titleKey: row.title_key, reason: httpRefusal ? 'http' : 'connection' }, this.deps.now());
        })();
        throw e;
      }
      if (!(e instanceof ArrError)) console.error(`Forced import failed: ${e instanceof Error ? e.constructor.name : typeof e}`);
    }
    if (silentRetry) audit(db, 'forced_import', forcedDetails, this.deps.now());
  }

  /** No file during the import is normal (7 minutes in docs/probe-results.md): the title is only read once the command is over. */
  private async followForcedImport(row: Row, connector: ArrConnector): Promise<void> {
    // Only the file of the title can tell. If it never changes, the time limit ends the wait.
    const byFile = async () => {
      const unit = await connector.getUnit(JSON.parse(row.ref) as UnitRef);
      if (unit && fileChanged(row, unit)) this.finish(row, unit);
    };
    // The request may or may not have gone through, and it is never sent again.
    if (row.command_id === null) return byFile();
    let command: { status: string; result: string | null };
    try {
      command = await connector.commandStatus(row.command_id);
    } catch (e) {
      // A restart of the service forgets its commands: the import may have happened all the same.
      if (e instanceof ArrError && e.kind === 'http' && e.status === 404) return byFile();
      throw e;
    }
    if (command.status === 'queued' || command.status === 'started') return;
    // A command can succeed without importing: only the file on the title proves it.
    if (command.status === 'completed' && command.result === 'successful') return byFile();
    this.move(row.id, 'forcing_import', 'failed', { error: importFailedReason(row) });
  }

  /** A queue can read empty for a moment, for instance after a restart of the service: only a lasting absence counts. */
  private async missing(row: Row, connector: ArrConnector): Promise<void> {
    const now = this.deps.now();
    const since = row.missing_since ?? now.toISOString();
    if (row.missing_since === null) this.move(row.id, row.state, row.state, { missing_since: since });
    const unit = await connector.getUnit(JSON.parse(row.ref) as UnitRef);
    if (unit && fileChanged(row, unit)) return this.finish(row, unit);
    // Without a file, the service may be importing: 7 minutes in docs/probe-results.md, longer on a slow disk.
    if (msSince(now.getTime(), since) <= (unit ? NOT_IN_QUEUE_LIMIT_MS : FORCED_IMPORT_LIMIT_MS)) return;
    this.move(row.id, row.state, 'failed', {
      error: unit ? 'The download disappeared from the queue.' : `The download disappeared from the queue and the title no longer has a file: check the title in ${SERVICE_NAME[row.service]}.`,
    });
  }

  private async neverAppeared(row: Row, connector: ArrConnector): Promise<void> {
    const unit = await connector.getUnit(JSON.parse(row.ref) as UnitRef);
    if (unit && fileChanged(row, unit)) return this.finish(row, unit);
    const name = SERVICE_NAME[row.service];
    this.move(row.id, row.state, 'failed', {
      error: unit
        ? `The download never appeared in the queue of ${name}. The old file was not touched.`
        : `The download never appeared in the queue of ${name} and the title no longer has a file: check the title in ${name}.`,
    });
  }

  /**
   * A change of file is this replacement only if it looks like it: Radarr or Sonarr may upgrade the title on their own
   * meanwhile. After a force, the new file must weigh what was sent, within 10 %. Otherwise it must be lighter than the old
   * one (unless the release was announced no lighter: a film kept for its quality) and within 10 % of the size announced.
   */
  private finish(row: Row, unit: LibraryUnit): void {
    const { db } = this.deps;
    const now = this.deps.now();
    const sent = row.state === 'forcing_import' ? importedTotal(row) : null;
    const ours =
      row.state === 'forcing_import' ? sent !== null && withinGap(unit.sizeBytes, sent) : (allowsHeavier(row) || unit.sizeBytes < row.old_size_bytes) && withinGap(unit.sizeBytes, announcedSize(row));
    if (!ours) {
      this.move(row.id, row.state, 'failed', { new_size_bytes: unit.sizeBytes, error: `${OTHER_FILE} Check the title in ${SERVICE_NAME[row.service]}.` });
      return;
    }
    db.transaction(() => {
      if (!this.move(row.id, row.state, 'replaced', { new_size_bytes: unit.sizeBytes, gain_bytes: row.old_size_bytes - unit.sizeBytes, error: null })) return;
      storeNewFile(db, row.title_key, unit);
      audit(db, 'replacement_done', { titleKey: row.title_key, oldSizeBytes: row.old_size_bytes, newSizeBytes: unit.sizeBytes }, now);
    })();
  }

  /** After the follow-up, so a finished replacement wins, and whatever the service answered. A line waiting for the user has no limit. */
  private enforceTimeLimit(id: number): void {
    const row = this.deps.db.prepare('SELECT * FROM replacements WHERE id = ?').get(id) as Row;
    const now = this.deps.now().getTime();
    if (row.state === 'forcing_import') {
      if (msSince(now, row.forcing_at) > FORCED_IMPORT_LIMIT_MS) this.move(id, row.state, 'failed', { error: importFailedReason(row) });
    } else if (row.state === 'downloading' || row.state === 'importing') {
      if (msSince(now, row.grabbed_at) > DOWNLOAD_LIMIT_MS) {
        this.move(id, row.state, 'failed', { error: `The download has been running for more than 7 days: Allegarr stopped tracking it. It remains in the queue of ${SERVICE_NAME[row.service]}.` });
      }
    }
  }

}

/** From a stop on, the file to compare with is the one the title holds now: the later import is judged against it. */
export function currentFileFields(row: Row, unit: LibraryUnit | null) {
  return { old_file_ids: JSON.stringify(unit?.fileIds ?? []), old_size_bytes: unit?.sizeBytes ?? row.old_size_bytes };
}

/** What a stop for the user stores about the received files. */
export function stopFields(plan: ImportPlan) {
  return { real_score: lowestScore(plan.importable), received_files: JSON.stringify(plan.summary), force_blocked: plan.blocked ? 1 : 0 };
}

function importFailedReason(row: Row): string {
  return `Forced import did not succeed. Check the title in ${SERVICE_NAME[row.service]}: the old file may already be gone. The downloaded file remains in the client.`;
}
