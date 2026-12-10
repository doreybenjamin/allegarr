import type { ConnectorProvider } from '../../../src/server/arr/types.js';
import type { Db } from '../../../src/server/db/index.js';
import { createApp, type AppDeps } from '../../../src/server/http/app.js';
import { isReplacementRunning, Replacer } from '../../../src/server/replacer/replacer.js';
import { SonderRunner } from '../../../src/server/sonder/runner.js';
import { Scanner } from '../../../src/server/scanner/scanner.js';
import { SearchGate } from '../../../src/server/scanner/search-gate.js';
import { dbWithAccount, KEY, PASSWORD, T0 } from '../auth/helpers.js';

export const ORIGIN = 'https://allegarr.example.com';
export const IP = '203.0.113.9';
export const TIME_ZONE = 'Europe/Paris';
export { KEY, PASSWORD, T0 };

/** The dependencies createApp requires, wired to the real scanner and replacer over the given connectors (none by default). */
export function requiredDeps(db: Db, connectors: ConnectorProvider = () => []) {
  // The clock stands still here: waiting for the pause between searches is skipped.
  const gate = new SearchGate({ db, now: () => T0, sleep: async () => undefined });
  return {
    scanner: new Scanner({ db, connectors, now: () => T0, timeZone: TIME_ZONE, gate }),
    replacer: new Replacer({ db, connectors, now: () => T0, gate }),
    sonder: new SonderRunner({ db, connectors, now: () => T0, gate }),
    timeZone: TIME_ZONE,
    isReplacementRunning: (service: 'radarr' | 'sonarr') => isReplacementRunning(db, service),
  };
}

export async function makeApp(over: Partial<AppDeps> & { connectors?: ConnectorProvider } = {}, db?: Db) {
  const database = db ?? (await dbWithAccount());
  const { connectors, ...rest } = over;
  const app = createApp({
    db: database,
    encryptionKey: KEY,
    publicOrigin: ORIGIN,
    trustedProxies: [],
    now: () => T0,
    getRemoteAddress: () => IP,
    ...requiredDeps(database, connectors),
    ...rest,
  });
  return { app, db: database };
}
export type TestApp = Awaited<ReturnType<typeof makeApp>>['app'];

/** A response whose JSON body is loosely typed: tests assert on its shape. */
export type Res = Omit<Response, 'json'> & { json: () => Promise<any> };

/** Sends a request with the right Origin and, if given, a JSON body and a session cookie. */
export function call(app: TestApp, method: string, path: string, opts: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}): Promise<Res> {
  const headers: Record<string, string> = { Origin: ORIGIN, ...opts.headers };
  if (opts.cookie) headers.Cookie = opts.cookie;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  return Promise.resolve(app.request(path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }));
}

/** The `name=value` part of the Set-Cookie header, ready to send back. */
export const cookieOf = (res: Response): string => (res.headers.get('set-cookie') ?? '').split(';')[0]!;

export async function loginCookie(app: TestApp, headers: Record<string, string> = {}): Promise<string> {
  const res = await call(app, 'POST', '/api/auth/login', { body: { username: 'admin', password: PASSWORD }, headers });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  return cookieOf(res);
}
