import { ArrError } from '../arr/http.js';
import type { ArrConnector, ConnectorProvider, Service, UnitRef } from '../arr/types.js';
import { audit } from '../auth/audit.js';
import type { Db } from '../db/index.js';
import { selectForUnit, wantsQualityHunt } from '../library/store-candidates.js';
import { syncLibrary } from '../library/sync.js';
import { isReplacementRunning } from '../replacer/queries.js';
import { hasActiveReplacement } from '../replacer/replacer.js';
import { getSettings, type Settings } from '../settings.js';
import { currentBatch, MANUAL_PREFIX, nightBatchRunning, openManualBatch, type BatchRow } from './batches.js';
import { logScan, pruneScanLog } from './scan-log.js';
import type { SearchGate } from './search-gate.js';
import { nextTitle, removeScannedTitle, storeScan, type TitleRow } from './title-store.js';
import { isInWindow } from './window.js';

export type ScannerErrorCode = 'NOT_RUNNING' | 'TOO_SOON' | 'NOT_FOUND' | 'NO_CONNECTOR' | 'REPLACEMENT_RUNNING' | 'GONE_UNCONFIRMED' | 'MANUAL_RUNNING' | 'PAUSED' | 'NIGHT_RUNNING';

export class ScannerError extends Error {
  constructor(
    readonly code: ScannerErrorCode,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ScannerError';
  }
}

interface Context {
  now: Date;
  settings: Settings;
  /** null for a rescan: it belongs to no batch. */
  batchKey: string | null;
  /** Services whose listing succeeded in this batch: only for them does a gone title leave the library. */
  listed: Service[];
}

type Outcome =
  | { kind: 'ok'; found: number; episodeLookupFailed: boolean }
  | { kind: 'gone' }
  | { kind: 'unconfirmed' }
  | { kind: 'error'; error: Error; message: string };

const SERVICE_NAME: Record<Service, string> = { radarr: 'Radarr', sonarr: 'Sonarr' };
const SYNC_EVERY_MS = 86_400_000;
const UNCONFIRMED = 'Title not found, absence not confirmed';
const EPISODES_UNREAD = 'The episode list could not be read';

/**
 * Scans the library a few titles per night, or now in a manual batch: one search per `tick`, under the batch quota. The
 * scan only searches. It never grabs, downloads or deletes anything. One lock keeps the scan, a rescan and a library sync
 * from running together; the search gate keeps any two searches apart.
 */
export class Scanner {
  private held = false;
  private waiters: Array<() => void> = [];

  constructor(private readonly deps: { db: Db; connectors: ConnectorProvider; now: () => Date; timeZone: string; gate: SearchGate }) {
    // A title left running by a stopped process is not running any more.
    deps.db.prepare('UPDATE scan_state SET running_title_key = NULL WHERE id = 1').run();
  }

  /** At most one search per call. Does nothing without an active connector, without an open batch, or while paused. */
  async tick(): Promise<void> {
    if (this.held) return;
    await this.locked(() => this.step());
  }

  /** Searches one title again now, whatever the window and the quota: it waits for its turn at the search gate. */
  async rescan(key: string): Promise<void> {
    await this.locked(async () => {
      const { db } = this.deps;
      const row = db.prepare('SELECT key, service, ref FROM titles WHERE key = ?').get(key) as TitleRow | undefined;
      if (!row) throw new ScannerError('NOT_FOUND', 'Title not found');
      if (hasActiveReplacement(db, key)) throw new ScannerError('REPLACEMENT_RUNNING', 'A replacement is running for this title');
      const connector = this.deps.connectors().find((c) => c.service === row.service);
      if (!connector) throw new ScannerError('NO_CONNECTOR', `${SERVICE_NAME[row.service]} is not configured`);
      const name = (db.prepare('SELECT title FROM titles WHERE key = ?').get(key) as { title: string }).title;
      audit(db, 'title_rescanned', { titleKey: key, title: name }, this.deps.now());

      const outcome = await this.deps.gate.run(() => this.scanUnit(row, connector, { now: this.deps.now(), settings: getSettings(db), batchKey: null, listed: [] }));
      if (outcome.kind === 'error') throw outcome.error;
      if (outcome.kind === 'unconfirmed') {
        // The service no longer knows the title: a fresh listing of that service alone confirms it, with the same guards as the daily sync.
        await syncLibrary(db, [connector]);
        if (db.prepare('SELECT 1 FROM titles WHERE key = ?').get(key)) {
          throw new ScannerError('GONE_UNCONFIRMED', `${SERVICE_NAME[row.service]} no longer finds this title, but its library does not confirm it is gone. It will leave the list on the next read if that confirms it.`);
        }
      }
    });
  }

  /**
   * "Scanner": opens a manual batch of the batch size on one service, or on every connected one when none is named, outside the window too. It follows
   * the rules of the night (pause between searches, pause on errors) and never takes from the night's quota. Refused while one runs, while the
   * scan is paused, and while the night batch runs.
   */
  startManual(service?: Service): { key: string } {
    const { db, timeZone } = this.deps;
    const connectors = this.deps.connectors();
    if (service === undefined ? connectors.length === 0 : !connectors.some((c) => c.service === service)) {
      throw new ScannerError('NO_CONNECTOR', service === undefined ? "No connection is configured." : `${SERVICE_NAME[service]} is not configured.`);
    }
    const now = this.deps.now();
    const settings = getSettings(db);
    return db.transaction(() => {
      if (this.isPaused()) throw new ScannerError('PAUSED', 'The scan is paused: resume it before starting a manual scan.');
      if (openManualBatch(db)) throw new ScannerError('MANUAL_RUNNING', 'A manual scan is already running.');
      if (nightBatchRunning(db, now, settings, timeZone)) throw new ScannerError('NIGHT_RUNNING', 'The overnight scan is running: the manual scan will wait until it finishes.');
      const key = `${MANUAL_PREFIX}${now.toISOString()}`;
      db.prepare('INSERT INTO scan_batches (key, planned, started_at, service) VALUES (?, ?, ?, ?)').run(key, settings.batchSize, now.toISOString(), service ?? null);
      pruneScanLog(db);
      audit(db, 'scan_manual_started', { planned: settings.batchSize, service: service ?? 'all' }, now);
      return { key };
    })();
  }

  /**
   * "Reset scan": forgets the titles, their choices, the batches and the log, so that the scan starts again from the first title and reads the
   * library anew. Nothing is searched, grabbed or deleted in Radarr and Sonarr; the replacements, the settings and the connections stay. It waits for a
   * search in flight, and is refused while a replacement runs, which needs its title. A pause caused by errors ends with them; a pause the user chose stays.
   */
  async reset(): Promise<void> {
    await this.locked(async () => {
      const { db } = this.deps;
      if (isReplacementRunning(db, 'radarr') || isReplacementRunning(db, 'sonarr')) {
        throw new ScannerError('REPLACEMENT_RUNNING', 'A replacement is running: the scan cannot be reset right now.');
      }
      db.transaction(() => {
        db.prepare('DELETE FROM candidates').run();
        db.prepare('DELETE FROM titles').run();
        db.prepare('DELETE FROM scan_log').run();
        db.prepare('DELETE FROM scan_batches').run();
        db.prepare("UPDATE scan_state SET paused_reason = NULL, paused_detail = NULL WHERE paused_reason = 'errors'").run();
        db.prepare('UPDATE scan_state SET running_title_key = NULL, last_sync_at = NULL WHERE id = 1').run();
        audit(db, 'scan_reset', {}, this.deps.now());
      })();
    });
  }

  /** Reads the library from Radarr and Sonarr, never the indexers. Waits for a scan search in flight: never alongside one. */
  async syncLibraryNow(): Promise<void> {
    await this.locked(async () => {
      await syncLibrary(this.deps.db, this.deps.connectors());
      this.deps.db.prepare('UPDATE scan_state SET last_sync_at = ? WHERE id = 1').run(this.deps.now().toISOString());
      audit(this.deps.db, 'library_synced', {}, this.deps.now());
    });
  }

  /** Once a day. Skips its turn while the scanner is busy: the next tick tries again. */
  async syncIfDue(): Promise<void> {
    if (this.held) return;
    const last = (this.deps.db.prepare('SELECT last_sync_at FROM scan_state WHERE id = 1').get() as { last_sync_at: string | null }).last_sync_at;
    if (last && this.deps.now().getTime() - Date.parse(last) < SYNC_EVERY_MS) return;
    await this.syncLibraryNow();
  }

  pause(): void {
    const { db } = this.deps;
    db.transaction(() => {
      db.prepare("UPDATE scan_state SET paused_reason = 'manual', paused_detail = NULL WHERE id = 1").run();
      audit(db, 'scan_paused', {}, this.deps.now());
    })();
  }

  /** The errors that led to a pause are behind: the count starts again. */
  resume(): void {
    const { db } = this.deps;
    db.transaction(() => {
      db.prepare('UPDATE scan_state SET paused_reason = NULL, paused_detail = NULL WHERE id = 1').run();
      db.prepare('UPDATE scan_batches SET consecutive_errors = 0 WHERE finished_at IS NULL').run();
      audit(db, 'scan_resumed', {}, this.deps.now());
    })();
  }

  /**
   * "Stop the scan": ends the batch in progress, the night's or the manual one, for good. A pause only suspends it. A search already
   * in flight finishes and is counted; nothing else is searched. The night batch is not taken up again before the next night.
   * A pause caused by errors ends with the batch; a pause the user chose stays.
   */
  stop(): void {
    const { db, timeZone } = this.deps;
    const now = this.deps.now();
    const settings = getSettings(db);
    db.transaction(() => {
      const current = currentBatch(db, now, settings, timeZone);
      if (!current) throw new ScannerError('NOT_RUNNING', "No scan is running.");
      // The night batch is created by its first tick: stopping before it leaves a batch that is already finished.
      const batch = current.batch ?? this.startNightBatch(current.key, settings, now);
      this.finishBatch(current.key, now, true);
      db.prepare("UPDATE scan_state SET paused_reason = NULL, paused_detail = NULL WHERE paused_reason = 'errors'").run();
      audit(db, 'scan_stopped', { batch: current.night ? 'night' : 'manual', processed: batch.processed, planned: batch.planned }, now);
    })();
  }

  private async locked<T>(work: () => Promise<T>): Promise<T> {
    while (this.held) await new Promise<void>((resolve) => this.waiters.push(resolve));
    this.held = true;
    try {
      return await work();
    } finally {
      this.held = false;
      this.waiters.shift()?.();
    }
  }

  private async step(): Promise<void> {
    const { db, timeZone } = this.deps;
    const connectors = this.deps.connectors();
    if (connectors.length === 0) return;

    let now = this.deps.now();
    const settings = getSettings(db);
    // A change of window is a safety limit: it applies at once.
    const current = currentBatch(db, now, settings, timeZone);
    if (!current) return;
    const { key, night } = current;
    let batch = current.batch;
    const paused = (db.prepare('SELECT paused_reason FROM scan_state WHERE id = 1').get() as { paused_reason: string | null }).paused_reason;
    if (paused === 'manual' || (paused && batch)) return;

    if (!batch) batch = this.startNightBatch(key, settings, now);
    if (batch.listed_services === null) {
      batch.listed_services = await this.listForBatch(key, settings, connectors);
      if (this.isPaused()) return;
      // The sync can be slow: the clock and the window are read again before searching.
      now = this.deps.now();
      if (night && !isInWindow(now, settings.windowStartHour, settings.windowEndHour, timeZone)) return;
    }
    // A service whose listing failed in this batch is left alone until the next one: its answers cannot be trusted. A
    // manual batch scans only the service it was started for.
    const listed = JSON.parse(batch.listed_services) as Service[];
    const usable = connectors.filter((c) => listed.includes(c.service) && (batch.service === null || c.service === batch.service));

    if (batch.finished_at) return;
    if (batch.processed >= batch.planned) return this.finishBatch(key, now);
    if (this.deps.gate.secondsToWait(now) > 0) return;

    const next = usable.length > 0 ? nextTitle(db, key, usable.map((c) => c.service), settings, now) : undefined;
    if (!next) return this.finishBatch(key, now);

    const connector = usable.find((c) => c.service === next.service)!;
    // Read before the search: a title that left the library is gone from the table afterwards.
    const name = (db.prepare('SELECT title FROM titles WHERE key = ?').get(next.key) as { title: string } | undefined)?.title ?? next.key;
    // Another search may be running, a rescan or the one before a grab: this tick skips its turn.
    const ran = await this.deps.gate.tryRun(() => this.scanUnit(next, connector, { now, settings, batchKey: key, listed }));
    if (!ran) return;
    // The counters and the line of the log change together.
    db.transaction(() => this.record(key, next, name, ran.value, now, settings))();
  }

  /** What a processed title does to its batch: the counters, the pause after too many errors, and its line in the log. */
  private record(key: string, row: TitleRow, name: string, outcome: Outcome, now: Date, settings: Settings): void {
    const { db } = this.deps;
    const line = { batchKey: key, titleKey: row.key, title: name, service: row.service, at: now.toISOString() };
    if (outcome.kind === 'ok') {
      db.prepare('UPDATE scan_batches SET processed = processed + 1, found = found + ?, consecutive_errors = CASE WHEN ? THEN consecutive_errors ELSE 0 END WHERE key = ?').run(outcome.found > 0 ? 1 : 0, outcome.episodeLookupFailed ? 1 : 0, key);
      if (outcome.episodeLookupFailed) {
        // The batch counts an error: its detail tells the same.
        this.recordError(key, getSettings(db), EPISODES_UNREAD);
        logScan(db, { ...line, kind: 'error', message: EPISODES_UNREAD });
      } else {
        logScan(db, { ...line, kind: outcome.found > 0 ? 'found' : 'none', candidates: outcome.found });
      }
    } else if (outcome.kind === 'error') {
      this.recordError(key, settings, outcome.message, true);
      logScan(db, { ...line, kind: 'error', message: outcome.message });
    } else if (outcome.kind === 'unconfirmed') {
      this.recordError(key, settings, UNCONFIRMED, true);
      logScan(db, { ...line, kind: 'error', message: UNCONFIRMED });
    } else {
      logScan(db, { ...line, kind: 'gone' });
    }
  }

  /** Lists the library for a batch and keeps which services answered. A failed listing counts one error. */
  private async listForBatch(key: string, settings: Settings, connectors: ArrConnector[]): Promise<string> {
    const { db } = this.deps;
    const synced = await syncLibrary(db, connectors);
    for (const service of synced.failed) this.recordError(key, settings, `The list from ${SERVICE_NAME[service]} could not be read`);
    const listed = JSON.stringify(connectors.map((c) => c.service).filter((s) => !synced.failed.includes(s) && !synced.suspicious.includes(s)));
    db.prepare('UPDATE scan_batches SET listed_services = ? WHERE key = ?').run(listed, key);
    db.prepare('UPDATE scan_state SET last_sync_at = ? WHERE id = 1').run(this.deps.now().toISOString());
    return listed;
  }

  private startNightBatch(key: string, settings: Settings, now: Date): BatchRow {
    const { db } = this.deps;
    db.transaction(() => {
      // An earlier batch still open, a manual one included, was interrupted: the night takes over.
      db.prepare('UPDATE scan_batches SET finished_at = ? WHERE finished_at IS NULL').run(now.toISOString());
      db.prepare('INSERT INTO scan_batches (key, planned, started_at) VALUES (?, ?, ?)').run(key, settings.batchSize, now.toISOString());
      pruneScanLog(db);
      db.prepare("UPDATE scan_state SET paused_reason = NULL, paused_detail = NULL WHERE paused_reason = 'errors'").run();
      audit(db, 'scan_night_started', { planned: settings.batchSize }, now);
    })();
    return { key, planned: settings.batchSize, processed: 0, finished_at: null, listed_services: null, service: null };
  }

  /** `quiet`: the caller journals the end itself (a stop). */
  private finishBatch(key: string, now: Date, quiet = false): void {
    const { db } = this.deps;
    const done = db.prepare('UPDATE scan_batches SET finished_at = ? WHERE key = ? AND finished_at IS NULL').run(now.toISOString(), key).changes > 0;
    if (!done || quiet) return;
    const b = db.prepare('SELECT processed, planned, found, errors FROM scan_batches WHERE key = ?').get(key) as { processed: number; planned: number; found: number; errors: number };
    audit(db, 'scan_batch_finished', { batch: key.startsWith(MANUAL_PREFIX) ? 'manual' : 'night', ...b }, now);
  }

  private isPaused(): boolean {
    return (this.deps.db.prepare('SELECT paused_reason FROM scan_state WHERE id = 1').get() as { paused_reason: string | null }).paused_reason !== null;
  }

  /** Counts an error in the batch and pauses once too many follow each other. `searched`: a search was attempted and counts in the quota. */
  private recordError(key: string, settings: Settings, message: string, searched = false): void {
    const { db } = this.deps;
    db.prepare('UPDATE scan_batches SET errors = errors + 1, consecutive_errors = consecutive_errors + 1, processed = processed + ? WHERE key = ?').run(searched ? 1 : 0, key);
    const { consecutive_errors: consecutive } = db.prepare('SELECT consecutive_errors FROM scan_batches WHERE key = ?').get(key) as { consecutive_errors: number };
    if (consecutive >= settings.maxConsecutiveErrors) {
      // Never over a manual pause.
      const paused = db.prepare("UPDATE scan_state SET paused_reason = 'errors', paused_detail = ? WHERE paused_reason IS NULL").run(
        `${consecutive} consecutive errors. Last error: ${message}`,
      );
      if (paused.changes > 0) audit(db, 'scan_paused_errors', { errors: consecutive }, this.deps.now());
    }
  }

  /** One title: fresh unit, one search, selection, and the result stored. Runs inside the search gate. Any failure marks the title in error. */
  private async scanUnit(row: TitleRow, connector: ArrConnector, ctx: Context): Promise<Outcome> {
    const { db } = this.deps;
    db.prepare('UPDATE scan_state SET running_title_key = ? WHERE id = 1').run(row.key);
    try {
      const ref = JSON.parse(row.ref) as UnitRef;
      const fresh = await connector.getUnit(ref);
      if (!fresh) {
        // Only a listing of the service in this batch makes a gone believable. Without one, nothing is removed.
        if (!ctx.listed.includes(row.service)) {
          db.prepare("UPDATE titles SET scan_status = 'error', scan_error = ?, last_batch_key = COALESCE(?, last_batch_key) WHERE key = ?").run(UNCONFIRMED, ctx.batchKey, row.key);
          return { kind: 'unconfirmed' };
        }
        removeScannedTitle(db, row);
        return { kind: 'gone' };
      }
      const candidates = selectForUnit(await connector.search(ref), fresh, ctx.settings, wantsQualityHunt(db, row.key));

      // [] drops the episode rows of the season, null leaves them alone (the lookup failed).
      let episodes: { id: number; episodeNumber: number }[] | null = [];
      if (ref.kind === 'season' && !ctx.settings.seasonPacksOnly && candidates.length === 0) {
        try {
          episodes = await connector.listEpisodeIds(ref);
        } catch {
          episodes = null;
        }
      }
      if (!storeScan(db, row.key, fresh, candidates, episodes, ctx.now.toISOString(), ctx.batchKey)) return { kind: 'gone' };
      return { kind: 'ok', found: candidates.length, episodeLookupFailed: episodes === null };
    } catch (e) {
      // Whatever went wrong, the title is marked: it must not be picked again in this batch.
      if (!(e instanceof ArrError)) console.error(`Scan failed on a title: ${e instanceof Error ? e.constructor.name : typeof e}`);
      const message = e instanceof ArrError ? e.message : 'Unexpected error during scan';
      db.prepare("UPDATE titles SET scan_status = 'error', scan_error = ?, last_batch_key = COALESCE(?, last_batch_key) WHERE key = ?").run(message, ctx.batchKey, row.key);
      return { kind: 'error', error: e instanceof Error ? e : new Error(message), message };
    } finally {
      db.prepare('UPDATE scan_state SET running_title_key = NULL WHERE id = 1').run();
    }
  }
}
