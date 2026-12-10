import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { getAccount } from './auth/setup.js';
import { verifyDummy } from './auth/password.js';
import { bindLegacySecrets } from './auth/secret-upgrade.js';
import { loadConfig } from './config.js';
import { assertWritableDir } from './data-dir.js';
import { bindEnvCredentials } from './env-credentials.js';
import { ensureEncryptionKey } from './encryption-key.js';
import { readRegistryToken } from './secrets/registry.js';
import { DB_FILENAME, openDb } from './db/index.js';
import { activeConnectors } from './arr/instances.js';
import { qbitClientOf } from './integrations/qbit.js';
import { AutoCleaner } from './cleanup/auto.js';
import { createApp } from './http/app.js';
import { isReplacementRunning, Replacer } from './replacer/replacer.js';
import { SonderRunner } from './sonder/runner.js';
import { Scanner } from './scanner/scanner.js';
import { SearchGate } from './scanner/search-gate.js';
import { startTicks } from './ticks.js';
import { ImageUpdateCheck } from './updates/image-update.js';

const TICK_INTERVAL_MS = 15_000;
/** SIGTERM must not hang on a slow search: after this, the database closes and the job is left to end alone. */
const STOP_TIMEOUT_MS = 10_000;

export interface StartOptions {
  /** Overrides PORT; tests pass 0 to get a free port. */
  port?: number;
  /** Interface to bind. Defaults to every interface; tests bind loopback. */
  hostname?: string;
  /** Directory of the web build. Defaults to dist/web next to the built server. */
  webRoot?: string;
  /** Background jobs run at every tick. */
  jobs?: Array<() => Promise<void>>;
  tickIntervalMs?: number;
  /** Longest wait for a running job when closing. Defaults to 10 seconds. */
  stopTimeoutMs?: number;
  log?: (line: string) => void;
}

export interface RunningServer {
  port: number;
  close(): Promise<void>;
}

/** dist/web, whether this file runs from dist/server (built) or from src/server (dev). */
const defaultWebRoot = () => join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'web');
/** package.json, two levels up from src/server as from dist/server. The release build writes the tag in it. */
const appVersion = () => (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;

export async function startServer(env: NodeJS.ProcessEnv, opts: StartOptions = {}): Promise<RunningServer> {
  const log = opts.log ?? ((line: string) => console.log(line));
  const config = loadConfig(env);
  assertWritableDir(config.dataDir);
  const createdKey = config.encryptionKey === null;
  const encryptionKey = ensureEncryptionKey(config.dataDir, config.encryptionKey, config.encryptionKeyFile);
  if (createdKey) log(`Encryption key stored in ${config.encryptionKeyFile ? 'the key file' : 'the data directory'}. Keep that file: without it, saved secrets cannot be read.`);

  const db = openDb(join(config.dataDir, DB_FILENAME));
  bindEnvCredentials(db, config.envCredentials);

  try {
    if (!getAccount(db)?.password_hash) {
      log(`No account yet: create one on first visit at ${config.publicOrigin}.`);
    }

    // Removes the one-off cost of the first unknown-user login, which would reveal that no account matches.
    await verifyDummy('');

    // Secrets saved by an older version are bound to their row and address, once. Counts only: values never reach the log.
    const { unreadable } = bindLegacySecrets(db, encryptionKey);
    if (unreadable > 0) log(`${unreadable} secret(s) unreadable with the current encryption key: re-enter them in Settings.`);

    // Credentials are read at every call: a connection changed in the interface applies without a restart.
    const connectors = activeConnectors(db, encryptionKey);
    // One gate for every search on the indexers: the scan, a rescan and the re-search before a grab.
    const gate = new SearchGate({ db, now: () => new Date() });
    const scanner = new Scanner({ db, connectors, now: () => new Date(), timeZone: config.timeZone, gate });
    const sonder = new SonderRunner({ db, connectors, now: () => new Date(), gate });
    const qbit = () => {
      const found = qbitClientOf(db, encryptionKey);
      return 'client' in found ? found.client : null;
    };
    const replacer = new Replacer({ db, connectors, now: () => new Date(), gate, qbit });
    // Off until the user switches it on on the Cleanup page.
    const cleaner = new AutoCleaner({ db, qbit, now: () => new Date(), log });

    // Looks for a newer image only when a registry token is given.
    const updates = new ImageUpdateCheck({
      token: () => readRegistryToken(db, encryptionKey, config.registryToken),
      currentVersion: appVersion(),
      now: () => new Date(),
      log,
    });
    const checkForUpdate = () => updates.tick();

    // Late-bound: the ticks start once the server listens.
    let runNow: (job: () => Promise<void>) => void = () => undefined;
    const syncLibrary = () => scanner.syncLibraryNow();

    const app = createApp({
      db,
      encryptionKey,
      publicOrigin: config.publicOrigin,
      trustedProxies: config.trustedProxies,
      webRoot: opts.webRoot ?? defaultWebRoot(),
      isReplacementRunning: (service) => isReplacementRunning(db, service),
      scanner,
      replacer,
      sonder,
      timeZone: config.timeZone,
      onConnectionSaved: () => runNow(syncLibrary),
      newerVersion: () => updates.newer(),
      registryToken: config.registryToken,
    });

    const server = await new Promise<Server>((resolve, reject) => {
      const s = serve({ fetch: app.fetch, port: opts.port ?? config.port, hostname: opts.hostname ?? config.host }, () => resolve(s)) as Server;
      s.once('error', reject);
    });
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : (opts.port ?? config.port);

    // Two separate jobs: a scan search in flight never holds back the follow-up of a replacement.
    // The library sync reads Radarr and Sonarr only: at startup, when a connection is saved, and once a day.
    // The automatic cleanup of qBittorrent runs apart: it never waits for a search, and a search never waits for it.
    const jobs = opts.jobs ?? [() => scanner.tick(), () => replacer.tick(), () => scanner.syncIfDue(), () => cleaner.tick(), () => sonder.tick(), checkForUpdate];
    const ticks = startTicks(jobs, opts.tickIntervalMs ?? TICK_INTERVAL_MS, (line) => log(line));
    runNow = ticks.runNow;
    runNow(syncLibrary);
    if (!opts.jobs) runNow(checkForUpdate);
    let closing: Promise<void> | undefined;
    const close = () =>
      (closing ??= (async () => {
        const { timedOut } = await ticks.stop(opts.stopTimeoutMs ?? STOP_TIMEOUT_MS);
        if (timedOut) log("Shutdown: a background task did not finish in time; it was left behind.");
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeIdleConnections();
        });
        db.close();
      })());

    log(`Allegarr listening on port ${port}.`);
    return { port, close };
  } catch (e) {
    db.close();
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer(process.env).then(
    (server) => {
      const stop = () => {
        server.close().then(
          () => process.exit(0),
          () => process.exit(1),
        );
      };
      process.once('SIGTERM', stop);
      process.once('SIGINT', stop);
    },
    (e: unknown) => {
      console.error(e instanceof Error ? e.message : 'Startup failed');
      process.exit(1);
    },
  );
}
