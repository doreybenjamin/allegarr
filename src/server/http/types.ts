import type { Context } from 'hono';
import type { Db } from '../db/index.js';
import type { Service } from '../arr/types.js';
import type { Replacer } from '../replacer/replacer.js';
import type { Scanner } from '../scanner/scanner.js';
import type { SonderRunner } from '../sonder/runner.js';

export interface AppDeps {
  db: Db;
  encryptionKey: Buffer;
  /** The exact origin browsers use to reach the app, e.g. https://allegarr.example.com. */
  publicOrigin: string;
  /** IP addresses or CIDR ranges of the reverse proxies allowed to set X-Forwarded-For. */
  trustedProxies: string[];
  /** Directory of the web build to serve. Without it the app is API only. */
  webRoot?: string;
  now?: () => Date;
  fetchImpl?: typeof fetch;
  /** Required: a default of "nothing is running" would let a connection change under a replacement. */
  isReplacementRunning: (service: Service) => boolean;
  scanner: Pick<Scanner, 'rescan' | 'pause' | 'resume' | 'startManual' | 'reset' | 'stop'>;
  replacer: Pick<Replacer, 'start' | 'forceAfterConfirmation' | 'abandon'>;
  sonder: Pick<SonderRunner, 'grab' | 'retry' | 'follow'>;
  /** IANA time zone of the scan window. */
  timeZone: string;
  /** A connection was saved: the library is read again without waiting for the night. Must not throw. */
  onConnectionSaved?: () => void;
  /** The newer published version of the image, when the check found one. */
  newerVersion?: () => string | null;
  /** Registry token from the environment, when set. It overrides the database. */
  registryToken?: string | null;
  /** Socket peer address. Defaults to the Node server's connection info; tests inject their own. */
  getRemoteAddress?: (c: Context) => string | undefined;
}

export type AppEnv = { Variables: { sessionId: number } };
export type AppContext = Context<AppEnv>;

/** What the route modules need, resolved once by createApp. */
export interface HttpContext {
  db: Db;
  key: Buffer;
  now: () => Date;
  clientIp: (c: Context) => string;
  fetchImpl?: typeof fetch;
  isReplacementRunning: (service: Service) => boolean;
  scanner: AppDeps['scanner'];
  replacer: AppDeps['replacer'];
  sonder: AppDeps['sonder'];
  timeZone: string;
  onConnectionSaved: () => void;
  newerVersion: () => string | null;
  registryToken: string | null;
}
