import { audit } from '../auth/audit.js';
import type { Db } from '../db/index.js';
import type { QbitClient } from '../qbit/client.js';
import { downloadsUnderReplacement } from '../replacer/queries.js';
import { getSettings } from '../settings.js';
import { readyToClean } from './eligible.js';

// The automatic cleanup of qBittorrent: off by default, switched on by the user on the Cleanup page. It removes the same
// torrents the page proposes (finished, of a chosen category, seeded long enough), one call per torrent, each checked again
// just before, never the download of a replacement under way, and journals every removal.

const PASS_INTERVAL_MS = 3_600_000;

export interface AutoCleanerDeps {
  db: Db;
  /** The saved qBittorrent, read at each pass; null when it is not connected. */
  qbit: () => QbitClient | null;
  now: () => Date;
  log?: (line: string) => void;
}

export class AutoCleaner {
  private lastPass = Number.NEGATIVE_INFINITY;

  constructor(private readonly deps: AutoCleanerDeps) {}

  async tick(): Promise<void> {
    const { db } = this.deps;
    const settings = getSettings(db);
    if (!settings.cleanupAuto) return;
    const now = this.deps.now().getTime();
    if (now - this.lastPass < PASS_INTERVAL_MS) return;
    const qbit = this.deps.qbit();
    if (!qbit) return;
    this.lastPass = now;

    const rules = { seedMinDays: settings.seedMinDays, categories: settings.cleanupCategories };
    try {
      const ready = readyToClean(await qbit.listTorrents(), rules);
      for (const candidate of ready) {
        // Read again at each torrent: a replacement may start, or the settings change, during the pass.
        const current = getSettings(db);
        if (!current.cleanupAuto) return;
        if (downloadsUnderReplacement(db).has(candidate.hash)) continue;
        const torrent = await qbit.getTorrent(candidate.hash);
        if (!torrent || readyToClean([torrent], { seedMinDays: current.seedMinDays, categories: current.cleanupCategories }).length === 0) continue;
        await qbit.removeTorrent(torrent.hash, { deleteFiles: current.cleanupAutoDeleteFiles });
        audit(db, 'torrent_auto_removed', { name: torrent.name, deleteFiles: current.cleanupAutoDeleteFiles ? 1 : 0 }, this.deps.now());
      }
    } catch (e) {
      // The next pass tries again. Messages may carry what qBittorrent said: the class only.
      (this.deps.log ?? console.error)(`Automatic cleanup stopped: ${e instanceof Error ? e.constructor.name : typeof e}`);
    }
  }
}
