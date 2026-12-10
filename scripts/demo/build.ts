// Builds the demo database in a folder of its own: connections to the stand-ins, then a real library read and a real scan of
// them by Allegarr's own code, then the invented past of `story.ts`.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { activeConnectors, testInstance, upsertInstance } from '../../src/server/arr/instances.js';
import { audit } from '../../src/server/auth/audit.js';
import { createAccount } from '../../src/server/auth/setup.js';
import { DB_FILENAME, openDb, type Db } from '../../src/server/db/index.js';
import { ensureEncryptionKey } from '../../src/server/encryption-key.js';
import { testIntegration, upsertIntegration } from '../../src/server/integrations/store.js';
import { Scanner } from '../../src/server/scanner/scanner.js';
import { SearchGate } from '../../src/server/scanner/search-gate.js';
import { updateSettings } from '../../src/server/settings.js';
import { readCompletion } from '../../src/server/sonder/completion.js';
import { SonderRunner } from '../../src/server/sonder/runner.js';
import { GB, INDEXERS, MOVIES } from './catalog.js';
import { DEMO_NETWORKS } from './networks.js';
import { DEMO_API_KEY, DEMO_QBIT, type ServiceName } from './services.js';
import { DOWNLOADING, HISTORY } from './story.js';

/** Says that a folder was made by the demo: only such a folder is ever emptied. */
export const DEMO_MARKER = '.allegarr-demo';
const DAY = 86_400_000;
const bytes = (gb: number) => Math.round(gb * GB);

/** An empty folder for the demo. A previous demo is emptied; anything else is left alone and refused. */
export function prepareDemoDir(dir: string): void {
  if (existsSync(dir) && readdirSync(dir).length > 0) {
    if (!existsSync(join(dir, DEMO_MARKER))) throw new Error(`${dir} is not empty and is not a demo folder: nothing was touched.`);
    rmSync(dir, { recursive: true, force: true });
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, DEMO_MARKER), 'Fictional data, rebuilt by `pnpm demo`.\n');
}

async function connect(db: Db, key: Buffer, urls: Record<ServiceName, string>, now: Date): Promise<void> {
  for (const service of ['radarr', 'sonarr'] as const) {
    upsertInstance(db, key, { service, baseUrl: urls[service], apiKey: DEMO_API_KEY, enabled: true }, { now });
    await testInstance(db, key, service, undefined, { now });
  }
  const integrations = [
    { service: 'qbittorrent', baseUrl: urls.qbittorrent, username: DEMO_QBIT.username, secret: DEMO_QBIT.password },
    { service: 'prowlarr', baseUrl: urls.prowlarr, secret: DEMO_API_KEY },
    { service: 'tautulli', baseUrl: urls.tautulli, secret: DEMO_API_KEY },
    { service: 'plex', baseUrl: urls.plex, secret: DEMO_API_KEY },
    { service: 'tmdb', baseUrl: urls.tmdb, secret: DEMO_API_KEY },
  ] as const;
  for (const integration of integrations) {
    upsertIntegration(db, key, integration, { now });
    await testIntegration(db, key, integration.service, undefined, { now });
  }
}

function addTrackers(db: Db, now: Date): void {
  const insert = db.prepare(
    'INSERT INTO trackers (name, privacy, enabled, full_freeleech, ratio, downloaded_bytes, min_ratio, ratio_updated_at, updated_at) VALUES (?, ?, 1, 0, ?, ?, 1, ?, ?)',
  );
  const at = now.toISOString();
  const ratios: Record<string, [number, number]> = { Atelier: [2.4, 900], Harbor: [1.6, 600], North: [1.2, 300] };
  for (const indexer of INDEXERS) {
    const ratio = ratios[indexer.name];
    insert.run(indexer.name, indexer.privacy, ratio?.[0] ?? null, ratio ? bytes(ratio[1]) : null, ratio ? at : null, at);
  }
}

/** Reads the library and scans it as the nights before would have: three batches, the search pause jumped over by a clock of its own. */
async function scan(db: Db, key: Buffer, now: Date): Promise<void> {
  let clock = now.getTime();
  const time = () => new Date(clock);
  const gate = new SearchGate({ db, now: time });
  const scanner = new Scanner({ db, connectors: activeConnectors(db, key), now: time, timeZone: 'UTC', gate });
  updateSettings(db, { batchSize: 12, windowStartHour: 2, windowEndHour: 6 });
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (let night = 3; night >= 1; night -= 1) {
    clock = today - night * DAY + 2 * 3_600_000;
    for (let search = 0; search < 14; search += 1) {
      await scanner.tick();
      clock += 60_000;
    }
  }
  updateSettings(db, { batchSize: 50 });
  db.prepare('UPDATE scan_state SET last_sync_at = ? WHERE id = 1').run(now.toISOString());
}

function addPast(db: Db, now: Date): void {
  const insert = db.prepare(
    `INSERT INTO replacements (title_key, service, ref, title, candidate, state, old_size_bytes, new_size_bytes, gain_bytes, indexer, error, announced_score, real_score, min_score,
       received_files, service_message, download_id, known_download_ids, old_file_ids, progress, grabbed_at, created_at, updated_at)
     VALUES (@key, 'radarr', @ref, @title, @candidate, @state, @old, @new, @gain, @indexer, @error, @announced, @real, @min, @files, @message, @download, '[]', @fileIds, @progress, @at, @at, @at)`,
  );
  const line = (movieId: number, state: string, at: Date, over: Record<string, string | number | null>) => {
    const m = MOVIES.find((x) => x.id === movieId)!;
    const releaseTitle = `${m.title.replace(/[^A-Za-z0-9]+/g, '.')}.${m.year}.MULTi.2160p.WEB-DL.x265-SAMPLE`;
    insert.run({
      key: `radarr:movie:${movieId}`,
      ref: JSON.stringify({ kind: 'movie', movieId }),
      title: `${m.title} (${m.year})`,
      candidate: JSON.stringify({ releaseTitle, sizeBytes: bytes(Number(over.size ?? m.size)), qualityName: m.quality, upgradeAllowed: true, cutoffFormatScore: 150 }),
      state,
      old: bytes(m.size),
      new: null,
      gain: null,
      indexer: 'Atelier',
      error: null,
      announced: m.score,
      real: null,
      min: null,
      files: null,
      message: null,
      download: null,
      fileIds: JSON.stringify([movieId]),
      progress: null,
      at: at.toISOString(),
      ...Object.fromEntries(Object.entries(over).filter(([name]) => name !== 'size')),
    });
    return releaseTitle;
  };

  for (const past of [...HISTORY].reverse()) {
    const at = new Date(now.getTime() - past.daysAgo * DAY);
    const m = MOVIES.find((x) => x.id === past.movieId)!;
    const titleKey = `radarr:movie:${m.id}`;
    const done = past.state === 'replaced';
    line(past.movieId, past.state, at, {
      indexer: past.indexer,
      old: bytes(past.oldSize),
      new: done ? bytes(m.size) : null,
      gain: done ? bytes(past.oldSize) - bytes(m.size) : null,
      error:
        past.state === 'failed'
          ? 'The download disappeared from the queue.'
          : past.state === 'abandoned'
            ? 'Replacement abandoned: the old file stays in place. The download remains in the client and in the queue of Radarr, remove it yourself if needed.'
            : null,
    });
    audit(db, 'replacement_started', { titleKey, indexer: past.indexer }, at);
    if (done) audit(db, 'replacement_done', { titleKey, oldSizeBytes: bytes(past.oldSize), newSizeBytes: bytes(m.size) }, at);
    else audit(db, past.state === 'failed' ? 'replacement_failed' : 'replacement_abandoned', { titleKey }, at);
  }

  const started = new Date(now.getTime() - 20 * 60_000);
  for (const d of DOWNLOADING) {
    const waiting = d.state === 'needs_confirmation';
    const m = MOVIES.find((x) => x.id === d.movieId)!;
    line(d.movieId, d.state, started, {
      size: d.size,
      indexer: d.indexer,
      download: d.downloadId,
      progress: waiting ? null : d.progress,
      announced: m.score,
      real: waiting ? m.score - 50 : null,
      min: waiting ? 0 : null,
      error: waiting ? `The actual score of the received file (${m.score - 50}) is lower than the announced score (${m.score}).` : null,
      files: waiting ? JSON.stringify([{ name: `${d.releaseTitle}.mkv`, sizeBytes: bytes(d.size), score: m.score - 50 }]) : null,
      message: waiting ? 'Not a Custom Format upgrade for existing movie file(s).' : null,
    });
    audit(db, 'replacement_started', { titleKey: `radarr:movie:${d.movieId}`, indexer: d.indexer }, started);
  }
}

/**
 * Follows the demo's networks and lets Completion price what Radarr and Sonarr hold with no file, one search at a time as
 * the server would, an hour before now.
 */
async function complete(db: Db, key: Buffer, now: Date): Promise<void> {
  updateSettings(db, { completionNetworks: DEMO_NETWORKS.map((n) => n.id) });
  await readCompletion(db, key);
  let clock = now.getTime() - 3_600_000;
  const time = () => new Date(clock);
  const runner = new SonderRunner({ db, connectors: activeConnectors(db, key), now: time, gate: new SearchGate({ db, now: time }) });
  for (let search = 0; search < 20; search += 1) {
    await runner.tick();
    clock += 60_000;
  }
}

/** A complete demo in `dir`: the database, its key and the sign-in the caller shows. The stand-ins must be listening. */
export async function buildDemo(dir: string, urls: Record<ServiceName, string>, now: Date): Promise<{ username: string; password: string }> {
  prepareDemoDir(dir);
  const key = ensureEncryptionKey(dir, null);
  const db = openDb(join(dir, DB_FILENAME));
  try {
    const username = 'demo';
    const password = randomBytes(12).toString('base64url');
    await createAccount(db, { username, password, now });
    await connect(db, key, urls, now);
    addTrackers(db, now);
    await scan(db, key, now);
    addPast(db, now);
    await complete(db, key, now);
    return { username, password };
  } finally {
    db.close();
  }
}
