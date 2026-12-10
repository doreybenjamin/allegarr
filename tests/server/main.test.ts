import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DB_FILENAME, openDb } from '../../src/server/db/index.js';
import { startServer } from '../../src/server/main.js';
import { Replacer } from '../../src/server/replacer/replacer.js';
import { Scanner } from '../../src/server/scanner/scanner.js';
import { legacyBlob } from './auth/helpers.js';

const served = vi.hoisted(() => ({ hostnames: [] as unknown[] }));
vi.mock('@hono/node-server', async (orig) => {
  const real = await orig<typeof import('@hono/node-server')>();
  return {
    ...real,
    serve: ((options: { hostname?: string }, cb?: never) => {
      served.hostnames.push(options.hostname);
      return real.serve(options as never, cb);
    }) as typeof real.serve,
  };
});

const KEY = Buffer.alloc(32, 7).toString('base64');
/** The image registry, so that no test asks the real one. */
const registry: typeof fetch = async (input) => Response.json(String(input).includes('/token') ? { token: 'bearer-example' } : { tags: [] });
const dirs: string[] = [];
const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of closers.splice(0)) await c();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'allegarr-main-'));
  dirs.push(d);
  return d;
};
const envFor = (dataDir: string) => ({
  ALLEGARR_ENCRYPTION_KEY: KEY,
  ALLEGARR_PUBLIC_ORIGIN: 'https://allegarr.example.com',
  DATA_DIR: dataDir,
  PORT: '8080',
});

async function start(dataDir = tempDir(), opts: Partial<NonNullable<Parameters<typeof startServer>[1]>> = {}) {
  const logs: string[] = [];
  const server = await startServer(envFor(dataDir), { hostname: '127.0.0.1', port: 0, webRoot: join(dataDir, 'no-web'), log: (l) => logs.push(l), updateFetch: registry, ...opts });
  closers.push(() => server.close());
  return { server, logs, url: `http://127.0.0.1:${server.port}` };
}

describe('startServer', () => {
  it('listens on HOST when no hostname option is given, and on 0.0.0.0 otherwise', async () => {
    served.hostnames.length = 0;
    const dir = tempDir();
    const a = await startServer({ ...envFor(dir), HOST: '127.0.0.1' }, { port: 0, webRoot: join(dir, 'no-web'), log: () => undefined, updateFetch: registry });
    closers.push(() => a.close());
    await a.close();
    const dir2 = tempDir();
    const b = await startServer({ ...envFor(dir2), HOST: '' }, { port: 0, webRoot: join(dir2, 'no-web'), log: () => undefined, updateFetch: registry });
    closers.push(() => b.close());
    await b.close();
    expect(served.hostnames).toEqual(['127.0.0.1', '0.0.0.0']);
  });

  it('starts, answers /health and closes cleanly', async () => {
    const { server, url } = await start();
    const res = await fetch(`${url}/health`);
    expect(await res.json()).toEqual({ status: 'ok' });
    await server.close();
    await expect(fetch(`${url}/health`)).rejects.toThrow();
  });

  it('creates the data directory recursively and the database inside it', async () => {
    const dir = join(tempDir(), 'a', 'b');
    const { server } = await start(dir);
    await server.close();
    expect(() => new Database(join(dir, DB_FILENAME), { fileMustExist: true }).close()).not.toThrow();
  });

  it('starts with no connection configured and calls no other host', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const { url } = await start();
    const res = await fetch(`${url}/health`);
    expect(res.status).toBe(200);
    for (const [input] of spy.mock.calls) expect(String(input).startsWith('http://127.0.0.1:')).toBe(true);
  });

  it('looks for a newer image at startup, without any credential', async () => {
    const updateFetch = vi.fn(registry);
    await start(tempDir(), { updateFetch });
    await vi.waitFor(() => expect(updateFetch).toHaveBeenCalledTimes(2));
    expect(new Headers(updateFetch.mock.calls[0]![1]?.headers).has('Authorization')).toBe(false);
  });

  describe('background wiring', () => {
    const ORIGIN = 'https://allegarr.example.com';
    const post = (url: string, path: string, body: unknown) =>
      fetch(`${url}${path}`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

    it('runs the scanner and the replacer at every tick by default', async () => {
      const scan = vi.spyOn(Scanner.prototype, 'tick').mockResolvedValue();
      const replace = vi.spyOn(Replacer.prototype, 'tick').mockResolvedValue();
      await start(tempDir(), { tickIntervalMs: 20 });
      await vi.waitFor(() => {
        expect(scan.mock.calls.length).toBeGreaterThanOrEqual(2);
        expect(replace.mock.calls.length).toBeGreaterThanOrEqual(2);
      });
    });

    it('reads the library at startup, without waiting for the first tick, and once a day after', async () => {
      const sync = vi.spyOn(Scanner.prototype, 'syncLibraryNow').mockResolvedValue();
      const due = vi.spyOn(Scanner.prototype, 'syncIfDue').mockResolvedValue();
      await start(tempDir(), { tickIntervalMs: 60_000 });
      await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
      expect(due).not.toHaveBeenCalled();
      sync.mockClear();
      const fast = await start(tempDir(), { tickIntervalMs: 20 });
      expect(fast).toBeDefined();
      await vi.waitFor(() => expect(due.mock.calls.length).toBeGreaterThanOrEqual(2));
    });

    it('does nothing and calls no outside host while no connection is configured', async () => {
      const dir = tempDir();
      const spy = vi.spyOn(globalThis, 'fetch');
      const { url } = await start(dir, { tickIntervalMs: 20 });
      await new Promise((r) => setTimeout(r, 150));
      expect((await fetch(`${url}/health`)).status).toBe(200);
      for (const [input] of spy.mock.calls) expect(String(input).startsWith('http://127.0.0.1:')).toBe(true);
      const db = new Database(join(dir, DB_FILENAME), { readonly: true });
      expect(db.prepare('SELECT COUNT(*) AS n FROM scan_batches').get()).toEqual({ n: 0 });
      expect(db.prepare('SELECT COUNT(*) AS n FROM replacements').get()).toEqual({ n: 0 });
      db.close();
    });

    it('serves the library routes behind the session', async () => {
      const { url } = await start(tempDir(), { jobs: [] });
      expect((await fetch(`${url}/api/overview`)).status).toBe(401);
      const setup = await post(url, '/api/setup', { username: 'admin', password: 'a long enough password' });
      const cookie = (setup.headers.get('set-cookie') ?? '').split(';')[0]!;
      const overview = await fetch(`${url}/api/overview`, { headers: { Cookie: cookie } });
      expect(overview.status).toBe(200);
      expect((await overview.json()).activeReplacements).toBe(0);
      const progress = await (await fetch(`${url}/api/progress`, { headers: { Cookie: cookie } })).json();
      expect(progress.state.kind).toBe('waiting');
    });

    it('refuses to change a connection while a replacement runs (isReplacementRunning is wired)', async () => {
      const dir = tempDir();
      const { url } = await start(dir, { jobs: [] });
      const setup = await post(url, '/api/setup', { username: 'admin', password: 'a long enough password' });
      const cookie = (setup.headers.get('set-cookie') ?? '').split(';')[0]!;
      const put = (body: unknown) =>
        fetch(`${url}/api/connections/radarr`, { method: 'PUT', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) });
      // Disabled, so that nothing could ever contact it.
      expect((await put({ baseUrl: 'http://radarr.invalid:7878', apiKey: 'k-one', enabled: false })).status).toBe(200);
      const db = new Database(join(dir, DB_FILENAME));
      db.prepare("INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES ('radarr:movie:1', 'radarr', '{}', 'downloading', 'x', 'x')").run();
      db.close();
      const res = await put({ baseUrl: 'http://radarr.invalid:7878', apiKey: 'k-two', enabled: false });
      expect(res.status).toBe(409);
      expect((await res.json()).error.code).toBe('REPLACEMENT_RUNNING');
    });

    it('stops waiting for a job after the limit, and a job that ends later does not crash on the closed database', async () => {
      const logs: string[] = [];
      let lateFailure: unknown = 'not run';
      // The job ends only when the test lets it, after the server has closed: if closing waited for it, the test would hang.
      let finishJob: () => void = () => undefined;
      const jobHeld = new Promise<void>((resolve) => {
        finishJob = resolve;
      });
      const slow = vi.spyOn(Scanner.prototype, 'tick').mockImplementation(async function (this: { deps: { db: Database.Database } }) {
        await jobHeld;
        try {
          this.deps.db.prepare('SELECT 1').get();
          lateFailure = null;
        } catch (e) {
          lateFailure = e;
          throw e;
        }
      });
      vi.spyOn(Replacer.prototype, 'tick').mockResolvedValue();
      const rejections: unknown[] = [];
      const onRejection = (e: unknown) => rejections.push(e);
      process.on('unhandledRejection', onRejection);
      try {
        const { server } = await start(tempDir(), { tickIntervalMs: 10, stopTimeoutMs: 50, log: (l) => logs.push(l) });
        await vi.waitFor(() => expect(slow).toHaveBeenCalled());
        await server.close();
        expect(lateFailure).toBe('not run');
        finishJob();
        await vi.waitFor(() => expect(lateFailure).not.toBe('not run'), { timeout: 2000 });
        expect(lateFailure).toBeInstanceOf(Error); // the database was closed under it
        await new Promise((r) => setTimeout(r, 50));
        expect(rejections).toEqual([]);
        expect(logs.join('\n')).not.toMatch(/Background job failed/);
        expect(logs.join('\n')).toMatch(/Shutdown/);
      } finally {
        process.off('unhandledRejection', onRejection);
      }
    });
  });

  it('keeps answering when a background job fails, and retries it', async () => {
    let calls = 0;
    const job = async () => {
      calls++;
      throw new Error('upstream unreachable');
    };
    const { url, logs } = await start(tempDir(), { jobs: [job], tickIntervalMs: 20 });
    await vi.waitFor(() => expect(calls).toBeGreaterThanOrEqual(2));
    expect((await fetch(`${url}/health`)).status).toBe(200);
    expect(logs.join('\n')).not.toContain('upstream unreachable');
  });

  it('close() waits for a running job and stops the ticks', async () => {
    let finished = false;
    let started = false;
    const job = async () => {
      started = true;
      await new Promise((r) => setTimeout(r, 80));
      finished = true;
    };
    const { server } = await start(tempDir(), { jobs: [job], tickIntervalMs: 10 });
    await vi.waitFor(() => expect(started).toBe(true));
    await server.close();
    expect(finished).toBe(true);
  });

  it('binds the secrets saved by an older version to their place at start-up', async () => {
    const dir = tempDir();
    const db = openDb(join(dir, DB_FILENAME));
    db.prepare("INSERT INTO arr_instances (service, base_url, encrypted_api_key, enabled, updated_at) VALUES ('radarr', 'http://radarr.invalid:7878', ?, 0, 'x')").run(
      legacyBlob('RADARR-KEY', Buffer.from(KEY, 'base64')),
    );
    db.close();
    const { logs } = await start(dir, { jobs: [] });
    const after = new Database(join(dir, DB_FILENAME));
    expect((after.prepare('SELECT encrypted_api_key AS b FROM arr_instances').get() as { b: string }).b).toMatch(/^v2:/);
    after.close();
    expect(logs.join('\n')).not.toContain('RADARR-KEY');
  });

  it('rejects on a failed migration without leaking anything', async () => {
    const dir = tempDir();
    const raw = new Database(join(dir, DB_FILENAME));
    raw.exec('CREATE TABLE settings (broken INTEGER)');
    raw.close();
    const logs: string[] = [];
    await expect(startServer(envFor(dir), { hostname: '127.0.0.1', port: 0, log: (l) => logs.push(l) })).rejects.toThrow();
    expect(logs.join('\n')).not.toContain(KEY);
  });

  it('rejects an invalid configuration', async () => {
    await expect(startServer({ ALLEGARR_PUBLIC_ORIGIN: 'not-a-url' }, { hostname: '127.0.0.1' })).rejects.toThrow(/Invalid configuration/);
  });

  it('logs one line without a secret, only while no account exists', async () => {
    const dir = tempDir();
    const first = await start(dir);
    const line = first.logs.filter((l) => /account/i.test(l));
    expect(line).toHaveLength(1);
    expect(line[0]).toContain('https://allegarr.example.com');
    expect(first.logs.filter((l) => /[0-9a-f]{32}/.test(l))).toHaveLength(0);
    await first.server.close();

    const db = openDb(join(dir, DB_FILENAME));
    db.prepare("INSERT INTO account (id, username, password_hash) VALUES (1, 'admin', 'x') ON CONFLICT (id) DO UPDATE SET username = 'admin', password_hash = 'x'").run();
    db.close();

    const second = await start(dir);
    expect(second.logs.filter((l) => /account/i.test(l))).toHaveLength(0);
  });

  it('serves the web build, with the index as fallback', async () => {
    const dir = tempDir();
    const web = join(dir, 'web');
    mkdirSync(web);
    writeFileSync(join(web, 'index.html'), '<title>Allegarr</title>');
    const { url } = await start(dir, { webRoot: web });
    expect(await (await fetch(`${url}/login`)).text()).toContain('Allegarr');
  });
});
