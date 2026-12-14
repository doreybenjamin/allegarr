import { audit } from '../auth/audit.js';
import { ArrError } from '../arr/http.js';
import type { ArrConnector, Release, UnitRef } from '../arr/types.js';
import type { Db } from '../db/index.js';
import { getSettings } from '../settings.js';
import type { SearchGate } from '../scanner/search-gate.js';
import { SonderError } from './errors.js';
import { selectProspect } from './prospect.js';

type Searcher = Pick<ArrConnector, 'service' | 'search' | 'grab' | 'airingSeasons' | 'followSeries'>;

/** How long a season seen on air is left alone before Completion looks whether it is over. */
const AIRING_RECHECK_MS = 24 * 60 * 60 * 1000;

interface UnitRow {
  unitId: number;
  itemId: number;
  seasonNumber: number | null;
  service: 'radarr' | 'sonarr';
  arrId: number;
  title: string;
  kind: 'movie' | 'series';
  profileId: number;
}

const SERVICE_NAME = { radarr: 'Radarr', sonarr: 'Sonarr' } as const;

const releaseOf = (raw: string): Release | null => {
  try {
    const release = JSON.parse(raw) as Release;
    if (!release || typeof release.title !== 'string' || typeof release.sizeBytes !== 'number' || typeof release.guid !== 'string') return null;
    return release;
  } catch {
    return null;
  }
};

/**
 * Prices the titles Sonder added, one indexer search at a time, through the same gate as the library scan.
 * A grab is one stored choice, rechecked just before it is sent. Nothing here deletes a file.
 */
export class SonderRunner {
  constructor(private readonly deps: { db: Db; connectors: () => Searcher[]; gate: SearchGate; now: () => Date }) {}

  /** One pending season or film, or nothing when the gate is busy or the pause is not over. */
  async tick(): Promise<void> {
    this.requeueAired();
    const unit = this.next();
    if (!unit) return;
    const connector = this.deps.connectors().find((c) => c.service === unit.service);
    if (!connector) {
      this.fail(unit, `${SERVICE_NAME[unit.service]} is not configured.`);
      return;
    }
    const ref = this.ref(unit);
    // Null: the season is on air.
    let ran: { value: Release[] | null } | null;
    try {
      ran = await this.deps.gate.tryRun(async () => {
        this.deps.db.prepare(`UPDATE sonder_items SET status = 'scanning', updated_at = ? WHERE id = ? AND status IN ('added', 'scanning')`).run(this.deps.now().toISOString(), unit.itemId);
        if (ref.kind === 'season' && (await connector.airingSeasons?.(ref.seriesId, this.deps.now()))?.includes(ref.seasonNumber)) return null;
        return connector.search(ref);
      });
    } catch (e) {
      this.fail(unit, e instanceof ArrError ? e.message : 'Search failed.');
      return;
    }
    if (!ran) return;
    if (ran.value === null) {
      this.leaveToSonarr(unit);
      return;
    }
    const settings = getSettings(this.deps.db);
    const choices = selectProspect(ran.value, {
      unitKind: ref.kind === 'movie' ? 'movie' : 'season',
      packsOnly: settings.seasonPacksOnly,
      excludedTerms: settings.excludedTerms,
      excludedIndexers: settings.excludedIndexers,
    });
    this.store(unit, choices);
  }

  /** Sends one release the screen named. The search runs again first; a changed release is refused. */
  async grab(choiceId: number, expected: { releaseTitle: string; sizeBytes: number }): Promise<void> {
    const row = this.deps.db
      .prepare(
        `SELECT c.id, c.release_json, c.grabbed_at, u.id AS unitId, u.season_number AS seasonNumber, u.status AS unitStatus,
                i.id AS itemId, i.service, i.arr_id AS arrId, i.title, i.kind
         FROM sonder_choices c JOIN sonder_units u ON u.id = c.unit_id JOIN sonder_items i ON i.id = u.item_id
         WHERE c.id = ?`,
      )
      .get(choiceId) as (UnitRow & { id: number; release_json: string; grabbed_at: string | null; unitStatus: string }) | undefined;
    if (!row) throw new SonderError('NOT_FOUND', 'This choice no longer exists.');
    const stored = releaseOf(row.release_json);
    if (!stored || stored.title !== expected.releaseTitle || stored.sizeBytes !== expected.sizeBytes) {
      throw new SonderError('RELEASE_GONE', 'This release is no longer the one that was shown.');
    }
    const claimed = this.deps.db.prepare(`UPDATE sonder_choices SET grabbed_at = ? WHERE id = ? AND grabbed_at IS NULL`).run(this.deps.now().toISOString(), choiceId);
    if (claimed.changes === 0) throw new SonderError('ALREADY_GRABBED', 'This download is already started.');
    const releaseClaim = () => this.deps.db.prepare(`UPDATE sonder_choices SET grabbed_at = NULL WHERE id = ?`).run(choiceId);
    const connector = this.deps.connectors().find((c) => c.service === row.service);
    if (!connector) {
      releaseClaim();
      throw new SonderError('NO_CONNECTOR', `${SERVICE_NAME[row.service]} is not configured.`);
    }
    let releases: Release[];
    try {
      releases = await this.deps.gate.run(() => connector.search(this.ref(row)));
    } catch (e) {
      releaseClaim();
      throw e instanceof ArrError ? e : new SonderError('ADD_FAILED', 'Search failed.');
    }
    const settings = getSettings(this.deps.db);
    // Two indexers can list the same name with the same size: only the one that was shown will do.
    const same = releases.filter((r) => r.guid === stored.guid && r.indexerId === stored.indexerId);
    const fresh = selectProspect(same, {
      unitKind: row.kind === 'movie' ? 'movie' : 'season',
      packsOnly: settings.seasonPacksOnly,
      excludedTerms: settings.excludedTerms,
      excludedIndexers: settings.excludedIndexers,
    }).find((r) => r.title === expected.releaseTitle && r.sizeBytes === expected.sizeBytes);
    if (!fresh) {
      releaseClaim();
      throw new SonderError('RELEASE_GONE', 'This release is no longer available.');
    }
    try {
      await connector.grab(fresh);
    } catch (e) {
      if (e instanceof ArrError && (e.connectionRefused || e.kind === 'timeout')) releaseClaim();
      throw e;
    }
    audit(this.deps.db, 'sonder_grab', { title: row.title, releaseTitle: fresh.title, sizeBytes: fresh.sizeBytes, service: row.service }, this.deps.now());
    if (row.kind === 'series' && connector.followSeries) await this.followAfterGrab(row.itemId);
  }

  /** A season of a series on air was just downloaded: Sonarr must not miss the episodes to come. */
  private async followAfterGrab(itemId: number): Promise<void> {
    try {
      await this.follow(itemId);
    } catch (e) {
      if (e instanceof SonderError && (e.code === 'ALREADY_FOLLOWED' || e.code === 'NOT_ONGOING')) return;
      if (!(e instanceof SonderError) && !(e instanceof ArrError)) throw e;
      throw new SonderError('FOLLOW_FAILED', 'The download started, but series monitoring could not be enabled in Sonarr. Use Follow in Sonarr.');
    }
  }

  /** On a click, one series: Sonarr monitors what is not over and searches the episodes already out. */
  async follow(itemId: number): Promise<void> {
    const db = this.deps.db;
    const item = db.prepare(`SELECT title, service, arr_id AS arrId, tvdb_id AS tvdbId, followed_at AS followedAt FROM sonder_items WHERE id = ? AND kind = 'series'`).get(itemId) as
      | { title: string; service: 'sonarr'; arrId: number; tvdbId: number | null; followedAt: string | null }
      | undefined;
    if (!item) throw new SonderError('NOT_FOUND', 'This title no longer exists.');
    const connector = this.deps.connectors().find((c) => c.service === item.service);
    if (!connector?.followSeries) throw new SonderError('NO_CONNECTOR', 'Sonarr is not configured.');
    const now = this.deps.now();
    // Claimed first: a second click must not send the searches twice.
    const claimed = db.prepare('UPDATE sonder_items SET followed_at = ? WHERE id = ? AND followed_at IS NULL').run(now.toISOString(), itemId);
    if (claimed.changes === 0) throw new SonderError('ALREADY_FOLLOWED', 'This series is already monitored in Sonarr.');
    const release = () => db.prepare('UPDATE sonder_items SET followed_at = NULL WHERE id = ?').run(itemId);
    let followed: Awaited<ReturnType<NonNullable<Searcher['followSeries']>>>;
    try {
      followed = await connector.followSeries({ seriesId: item.arrId, tvdbId: item.tvdbId }, now);
    } catch (e) {
      release();
      throw e;
    }
    if (!followed) {
      release();
      throw new SonderError('NOT_ONGOING', 'This series has ended: Sonarr has no episodes to wait for.');
    }
    audit(db, 'sonder_followed', { title: item.title, seasons: followed.seasons.join(', '), searched: followed.searched }, now);
  }

  /** Seasons seen on air a day ago, of series not followed, are looked at again: they may be over, with a pack to price. */
  private requeueAired(): void {
    const db = this.deps.db;
    const due = new Date(this.deps.now().getTime() - AIRING_RECHECK_MS).toISOString();
    const stale = `status = 'none' AND airing_at <= ? AND item_id IN (SELECT id FROM sonder_items WHERE followed_at IS NULL)`;
    db.transaction(() => {
      db.prepare(`UPDATE sonder_items SET status = 'added' WHERE id IN (SELECT item_id FROM sonder_units WHERE ${stale})`).run(due);
      db.prepare(`UPDATE sonder_units SET status = 'pending', size_bytes = NULL WHERE ${stale}`).run(due);
    })();
  }

  /** A season on air is not priced: no pack covers it yet, and its episodes are Sonarr's to take. */
  private leaveToSonarr(unit: UnitRow): void {
    const db = this.deps.db;
    db.transaction(() => {
      if (this.stale(unit)) return;
      db.prepare('DELETE FROM sonder_choices WHERE unit_id = ? AND grabbed_at IS NULL').run(unit.unitId);
      db.prepare(`UPDATE sonder_units SET status = 'none', size_bytes = 0, error = NULL, airing_at = ? WHERE id = ?`).run(this.deps.now().toISOString(), unit.unitId);
      this.finishItem(unit.itemId);
    })();
  }

  /** Puts the seasons of one title that failed, or found no release, back in the queue. The search itself runs later, through the gate like the others. */
  retry(itemId: number): void {
    const db = this.deps.db;
    if (!db.prepare('SELECT 1 FROM sonder_items WHERE id = ?').get(itemId)) throw new SonderError('NOT_FOUND', 'This title no longer exists.');
    db.transaction(() => {
      const reset = db.prepare(`UPDATE sonder_units SET status = 'pending', error = NULL, size_bytes = NULL WHERE item_id = ? AND status IN ('error', 'none')`).run(itemId);
      if (reset.changes === 0) throw new SonderError('NOT_RETRYABLE', 'Nothing to retry for this title.');
      db.prepare(`UPDATE sonder_items SET status = 'added', error = NULL, updated_at = ? WHERE id = ?`).run(this.deps.now().toISOString(), itemId);
    })();
  }

  private next(): UnitRow | undefined {
    return this.deps.db
      .prepare(
        `SELECT u.id AS unitId, u.item_id AS itemId, u.season_number AS seasonNumber, i.service, i.arr_id AS arrId, i.title, i.kind, i.quality_profile_id AS profileId
         FROM sonder_units u JOIN sonder_items i ON i.id = u.item_id
         WHERE u.status = 'pending' ORDER BY u.id LIMIT 1`,
      )
      .get() as UnitRow | undefined;
  }

  private ref(unit: Pick<UnitRow, 'kind' | 'arrId' | 'seasonNumber'>): UnitRef {
    if (unit.kind === 'movie') return { kind: 'movie', movieId: unit.arrId };
    return { kind: 'season', seriesId: unit.arrId, seasonNumber: unit.seasonNumber ?? 0 };
  }

  /** A title removed, or moved to another profile, while its search ran: the answer is about something else now. */
  private stale(unit: UnitRow): boolean {
    return !this.deps.db
      .prepare('SELECT 1 FROM sonder_units u JOIN sonder_items i ON i.id = u.item_id WHERE u.id = ? AND i.id = ? AND i.quality_profile_id = ?')
      .get(unit.unitId, unit.itemId, unit.profileId);
  }

  private fail(unit: UnitRow, message: string): void {
    if (this.stale(unit)) return;
    this.deps.db.prepare(`UPDATE sonder_units SET status = 'error', error = ?, size_bytes = NULL, airing_at = NULL WHERE id = ?`).run(message, unit.unitId);
    this.finishItem(unit.itemId);
  }

  private store(unit: UnitRow, choices: Release[]): void {
    const db = this.deps.db;
    db.transaction(() => {
      if (this.stale(unit)) return;
      db.prepare('DELETE FROM sonder_choices WHERE unit_id = ?').run(unit.unitId);
      const insert = db.prepare(`INSERT INTO sonder_choices (unit_id, position, release_json) VALUES (?, ?, ?)`);
      choices.forEach((choice, index) => {
        const release: Release = {
          guid: choice.guid,
          indexerId: choice.indexerId,
          indexer: choice.indexer,
          title: choice.title,
          sizeBytes: choice.sizeBytes,
          score: choice.score,
          qualityName: choice.qualityName,
          resolution: choice.resolution,
          languages: choice.languages,
          protocol: choice.protocol,
          seeders: choice.seeders,
          ageHours: choice.ageHours,
          rejections: choice.rejections,
          fullSeason: choice.fullSeason,
          freeleech: choice.freeleech,
        };
        insert.run(unit.unitId, index, JSON.stringify(release));
      });
      const lightest = choices[0];
      db.prepare(`UPDATE sonder_units SET status = ?, size_bytes = ?, error = NULL, airing_at = NULL WHERE id = ?`).run(lightest ? 'estimated' : 'none', lightest ? lightest.sizeBytes : 0, unit.unitId);
      this.finishItem(unit.itemId);
    })();
  }

  /** When every season of a title has been searched, the title leaves the queue and the journal notes the cost. */
  private finishItem(itemId: number): void {
    const db = this.deps.db;
    const units = db.prepare(`SELECT status, error, size_bytes FROM sonder_units WHERE item_id = ?`).all(itemId) as { status: string; error: string | null; size_bytes: number | null }[];
    if (units.some((u) => u.status === 'pending')) return;
    const failure = units.find((u) => u.status === 'error');
    const size = units.reduce((sum, u) => sum + (u.size_bytes ?? 0), 0);
    const now = this.deps.now();
    db.prepare(`UPDATE sonder_items SET status = ?, error = ?, updated_at = ? WHERE id = ?`).run(failure ? 'error' : 'estimated', failure?.error ?? null, now.toISOString(), itemId);
    const title = (db.prepare('SELECT title FROM sonder_items WHERE id = ?').get(itemId) as { title: string }).title;
    audit(db, 'sonder_estimated', { title, sizeBytes: size, result: failure ? 'error' : 'ok' }, now);
  }
}
