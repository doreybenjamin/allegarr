import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { grabCommand, importCommand, parseCount, readCommand, type ProbeContext } from '../../scripts/probe-commands.js';
import { resolveCredentials } from '../../scripts/probe-credentials.js';
import { upsertInstance } from '../../src/server/arr/instances.js';
import { DB_FILENAME, openDb } from '../../src/server/db/index.js';

const KEY = 'TESTKEY-abc123';
const GUID = 'https://tracker.example/t/1?passkey=PASSKEYVALUE';

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

const release = (over: Record<string, unknown> = {}) => ({
  guid: GUID,
  indexerId: 7,
  indexer: 'Idx',
  title: 'Great.Movie.2020.2160p',
  size: 8 * 1024 ** 3,
  customFormatScore: 100,
  seeders: 5,
  rejections: ['Not an upgrade for existing movie file'],
  downloadUrl: 'https://tracker.example/dl?passkey=PASSKEYVALUE',
  ...over,
});

let dir: string;
let calls: Call[];
let logs: string[];
let queueRecords: unknown[][];
let releases: unknown[];
let prompts: string[];
let answer: string;

function makeCtx(over: Partial<ProbeContext> = {}): ProbeContext {
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({
      method,
      url,
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const path = new URL(url).pathname;
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (path.endsWith('/queue')) return json({ records: queueRecords.shift() ?? [] });
    if (path.endsWith('/release') && method === 'GET') return json(releases);
    if (path.endsWith('/release') && method === 'POST') return json({ ok: true });
    if (path.endsWith('/movie/42')) return json({ id: 42, qualityProfileId: 3, path: '/mnt/media/Film' });
    if (path.endsWith('/moviefile')) return json([{ id: 1, path: '/mnt/media/Film/f.mkv', size: 1 }]);
    if (path.endsWith('/qualityprofile/3')) return json({ id: 3, name: 'HD' });
    if (path.endsWith('/manualimport'))
      return json([{ name: 'Great.Movie.2020.2160p', path: '/data/dl/f.mkv', movie: { id: 42 }, quality: {}, languages: [] }]);
    if (path.endsWith('/command')) return json({ id: 1 });
    return json({}, 404);
  }) as typeof fetch;
  let t = 0;
  return {
    service: 'radarr',
    baseUrl: 'http://radarr.test:7878',
    apiKey: KEY,
    fetch: fetchFn,
    prompt: async (q) => {
      prompts.push(q);
      return answer;
    },
    log: (l) => logs.push(l),
    sleep: async () => {
      t += 30_000;
    },
    now: () => t,
    fixturesDir: join(dir, 'fixtures', 'radarr'),
    mappingFile: join(dir, 'probe', 'releases.json'),
    pollIntervalMs: 30_000,
    maxPollMs: 5 * 60_000,
    ...over,
  };
}

const files = () => readdir(join(dir, 'fixtures', 'radarr'));
const allWritten = async () =>
  (await Promise.all((await files()).map((f) => readFile(join(dir, 'fixtures', 'radarr', f), 'utf8')))).join('\n');

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'probe-'));
  calls = [];
  logs = [];
  queueRecords = [];
  releases = [release(), release({ guid: 'other', title: 'Other.Release' })];
  prompts = [];
  answer = 'great';
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('read', () => {
  it('writes only sanitized fixtures, keeps a local guid mapping and lists releases', async () => {
    await readCommand(makeCtx(), { id: 42 });
    const written = await allWritten();
    for (const s of ['PASSKEYVALUE', 'tracker.example', '/mnt/media']) expect(written).not.toContain(s);
    expect(written).toContain('Great.Movie.2020.2160p');
    expect(await files()).toEqual(expect.arrayContaining(['library.json', 'release.json']));

    const mapping = JSON.parse(await readFile(join(dir, 'probe', 'releases.json'), 'utf8'));
    expect(mapping.releases[0]).toMatchObject({ guid: GUID, indexerId: 7 });

    const out = logs.join('\n');
    expect(out).toContain('Great.Movie.2020.2160p');
    expect(out).toContain('8.00');
    expect(out).not.toContain('PASSKEYVALUE');
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('sends the api key only in the X-Api-Key header', async () => {
    await readCommand(makeCtx(), { id: 42 });
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.headers['X-Api-Key']).toBe(KEY);
      expect(c.url).not.toContain(KEY);
      expect(JSON.stringify(c.body ?? '')).not.toContain(KEY);
    }
    expect(await allWritten()).not.toContain(KEY);
    expect(logs.join('\n')).not.toContain(KEY);
  });

  it('never puts the key in an error message', async () => {
    const failing = makeCtx({ fetch: (async () => new Response('x', { status: 500 })) as typeof fetch });
    const err = await readCommand(failing, { id: 42 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain(KEY);
    expect((err as Error).message).toContain('500');
  });
});

describe('grab', () => {
  async function prepare() {
    await readCommand(makeCtx(), { id: 42 });
    calls.length = 0;
    logs.length = 0;
  }

  it('sends no POST when the confirmation is refused', async () => {
    await prepare();
    answer = 'non';
    await expect(grabCommand(makeCtx(), { release: 1 })).rejects.toThrow(/abort/i);
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
  });

  it('accepts the title first word or "yes", then searches again before posting', async () => {
    for (const ok of ['Great', ' yes ']) {
      await prepare();
      answer = ok;
      queueRecords = [[{ id: 9, movieId: 42, title: 'x', status: 'downloading' }], []];
      await grabCommand(makeCtx(), { release: 1 });
      const methods = calls.map((c) => `${c.method} ${new URL(c.url).pathname}`);
      const post = methods.indexOf('POST /api/v3/release');
      expect(post).toBeGreaterThan(-1);
      expect(methods.slice(0, post)).toContain('GET /api/v3/release');
      expect(calls[post]?.body).toEqual({ guid: GUID, indexerId: 7 });
    }
  });

  it('aborts with a clear message and no POST when the guid is no longer returned', async () => {
    await prepare();
    releases = [release({ guid: 'different' })];
    await expect(grabCommand(makeCtx(), { release: 1 })).rejects.toThrow(/no longer/i);
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
  });

  it('rejects an unknown release index without any request', async () => {
    await prepare();
    await expect(grabCommand(makeCtx(), { release: 99 })).rejects.toThrow(/release 99/i);
    expect(calls).toEqual([]);
  });

  it('polls the queue, writes only new states, and stops when the item leaves', async () => {
    await prepare();
    const rec = (status: string, sizeleft: number) => ({
      id: 9,
      movieId: 42,
      title: 'Great.Movie.2020.2160p',
      status,
      trackedDownloadState: status,
      sizeleft,
    });
    queueRecords = [
      [], // not visible yet
      [rec('downloading', 100)],
      [rec('downloading', 50)], // progress only: not a new state
      [rec('importBlocked', 0)],
      [rec('importBlocked', 0)],
      [], // left the queue
    ];
    await grabCommand(makeCtx(), { release: 1 });
    const queueFiles = (await files()).filter((f) => f.startsWith('queue-')).sort();
    expect(queueFiles).toEqual(['queue-1.json', 'queue-2.json']);
    expect(queueRecords).toEqual([]);
    const q1 = await readFile(join(dir, 'fixtures', 'radarr', 'queue-1.json'), 'utf8');
    expect(q1).toContain('downloading');
  });

  it('stops polling when the max duration is reached', async () => {
    await prepare();
    queueRecords = Array.from({ length: 100 }, () => [
      { id: 9, movieId: 42, title: 't', status: 'downloading', trackedDownloadState: 'downloading' },
    ]);
    await grabCommand(makeCtx({ maxPollMs: 120_000 }), { release: 1 });
    const queueGets = calls.filter((c) => new URL(c.url).pathname.endsWith('/queue')).length;
    expect(queueGets).toBeLessThanOrEqual(5);
    expect(queueGets).toBeGreaterThan(0);
  });
});

describe('import', () => {
  it('records the candidates sanitized, and posts nothing when refused', async () => {
    answer = 'non';
    await expect(importCommand(makeCtx(), { downloadId: 'ABC' })).rejects.toThrow(/abort/i);
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
    const written = await readFile(join(dir, 'fixtures', 'radarr', 'manualimport.json'), 'utf8');
    expect(written).not.toContain('/data/dl');
    expect(written).toContain('Great.Movie.2020.2160p');
  });

  it('posts a ManualImport command after confirmation', async () => {
    answer = 'yes';
    await importCommand(makeCtx(), { downloadId: 'ABC' });
    const post = calls.find((c) => c.method === 'POST');
    expect(new URL(post!.url).pathname).toBe('/api/v3/command');
    expect(post!.body).toMatchObject({ name: 'ManualImport' });
    expect(JSON.stringify(post!.body)).toContain('/data/dl/f.mkv');
  });
});

describe('safety', () => {
  it('no command ever sends a DELETE', async () => {
    await readCommand(makeCtx(), { id: 42 });
    answer = 'yes';
    queueRecords = [[]];
    await grabCommand(makeCtx(), { release: 1 });
    await importCommand(makeCtx(), { downloadId: 'ABC' });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.map((c) => c.method)).not.toContain('DELETE');
  });
});

describe('error responses', () => {
  const refusing = () =>
    makeCtx({
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const path = new URL(String(input)).pathname;
        if (path.endsWith('/release') && method === 'POST')
          return new Response(JSON.stringify([{ errorMessage: 'Release rejected: Not an upgrade in /data/movies/Film' }]), {
            status: 400,
          });
        if (path.endsWith('/release')) return new Response(JSON.stringify(releases));
        return new Response(JSON.stringify({ records: [] }));
      }) as typeof fetch,
    });

  it('saves a sanitized error body and names the file, without the body in the message', async () => {
    await readCommand(makeCtx(), { id: 42 });
    answer = 'yes';
    const err = (await grabCommand(refusing(), { release: 1 }).catch((e: unknown) => e)) as Error;
    expect(err.message).toContain('HTTP 400');
    expect(err.message).toContain('error-radarr-1.json');
    expect(err.message).not.toContain('Not an upgrade');
    const saved = await readFile(join(dir, 'fixtures', 'radarr', 'error-radarr-1.json'), 'utf8');
    expect(saved).toContain('Release rejected: Not an upgrade in <path>');
    expect(saved).not.toContain('/data/movies');
  });

  it('numbers successive error files and tolerates a non-JSON body', async () => {
    const bad = makeCtx({ fetch: (async () => new Response('<html>oops', { status: 502 })) as typeof fetch });
    await readCommand(bad, { id: 42 }).catch(() => undefined);
    await readCommand(bad, { id: 42 }).catch(() => undefined);
    expect(await files()).toEqual(['error-radarr-1.json', 'error-radarr-2.json']);
    expect(await readFile(join(dir, 'fixtures', 'radarr', 'error-radarr-1.json'), 'utf8')).toBe('null\n');
  });
});

describe('confirmation prompt', () => {
  const REPLACE_NOTICE = "Radarr or Sonarr may replace the current file on import.";
  it('shows the target, its current size, and the release title, size and indexer before grab', async () => {
    await readCommand(makeCtx(), { id: 42 });
    answer = 'non';
    await grabCommand(makeCtx(), { release: 1 }).catch(() => undefined);
    const p = prompts.join('\n');
    expect(p).toContain('Great.Movie.2020.2160p');
    expect(p).toContain('8.00 GiB');
    expect(p).toContain('Idx');
    expect(p).toMatch(/current file/i);
    expect(p).toContain(REPLACE_NOTICE);
  });

  it('shows series, season and the season file size for sonarr', async () => {
    const fetchFn = (async (input: string | URL | Request) => {
      const path = new URL(String(input)).pathname;
      const json = (b: unknown) => new Response(JSON.stringify(b));
      if (path.endsWith('/series/5')) return json({ id: 5, title: 'Great Show', qualityProfileId: 3 });
      if (path.endsWith('/episodefile'))
        return json([
          { id: 1, seasonNumber: 2, size: 2 * 1024 ** 3 },
          { id: 2, seasonNumber: 2, size: 1024 ** 3 },
          { id: 3, seasonNumber: 1, size: 9 * 1024 ** 3 },
        ]);
      if (path.endsWith('/qualityprofile/3')) return json({ id: 3 });
      if (path.endsWith('/release')) return json(releases);
      return json({ records: [] });
    }) as typeof fetch;
    const ctx = makeCtx({ service: 'sonarr', fetch: fetchFn, fixturesDir: join(dir, 'fixtures', 'sonarr') });
    await readCommand(ctx, { id: 5, season: 2 });
    answer = 'non';
    await grabCommand(ctx, { release: 1 }).catch(() => undefined);
    const p = prompts.join('\n');
    expect(p).toContain('Great Show');
    expect(p).toMatch(/season 2/i);
    expect(p).toContain('3.00 GiB');
  });

  it('shows the target and sizes before import', async () => {
    answer = 'non';
    await importCommand(makeCtx(), { downloadId: 'ABC' }).catch(() => undefined);
    const p = prompts.join('\n');
    expect(p).toContain('Great.Movie.2020.2160p');
    expect(p).toMatch(/current file/i);
    expect(p).toContain(REPLACE_NOTICE);
  });
});

describe('mapping file', () => {
  it('gives a fixed message without the file content when the mapping is corrupt', async () => {
    const file = join(dir, 'probe', 'releases.json');
    await readCommand(makeCtx(), { id: 42 });
    await writeFile(file, '{ "secret": "PASSKEYVALUE" oops');
    const err = (await grabCommand(makeCtx(), { release: 1 }).catch((e: unknown) => e)) as Error;
    expect(err.message).toMatch(/unreadable/i);
    expect(err.message).not.toContain('PASSKEYVALUE');
    expect(err.message).not.toContain('secret');
    await writeFile(file, '{"service":"radarr","releases":"nope"}');
    await expect(grabCommand(makeCtx(), { release: 1 })).rejects.toThrow(/unreadable/i);
  });
});

describe('parseCount', () => {
  it('accepts digits only and refuses empty values', () => {
    expect(parseCount('12')).toBe(12);
    expect(parseCount('0')).toBe(0);
    for (const bad of ['', ' ', '-1', '1.5', '1e3', 'abc', undefined]) expect(parseCount(bad)).toBeNull();
  });
});

describe('saved connection', () => {
  const encKey = randomBytes(32);
  let dataDir: string;
  const env = (over: Record<string, string> = {}): NodeJS.ProcessEnv => ({
    ALLEGARR_ENCRYPTION_KEY: encKey.toString('base64'),
    ALLEGARR_PUBLIC_ORIGIN: 'http://localhost:8080',
    DATA_DIR: dataDir,
    ...over,
  });
  const save = (service: 'radarr' | 'sonarr') => {
    const db = openDb(join(dataDir, DB_FILENAME));
    upsertInstance(db, encKey, { service, baseUrl: `http://${service}.test:7878`, apiKey: KEY });
    db.close();
  };

  beforeEach(async () => {
    dataDir = join(dir, 'data');
    await mkdir(dataDir);
  });

  it('reads the url and key from the saved connection and sends the decrypted key', async () => {
    save('radarr');
    const creds = resolveCredentials(env(), 'radarr');
    expect(creds).toEqual({ baseUrl: 'http://radarr.test:7878', apiKey: KEY });
    await readCommand(makeCtx(creds), { id: 42 });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.headers['X-Api-Key'] === KEY && c.url.startsWith('http://radarr.test:7878/'))).toBe(true);
  });

  it('stops with a French message pointing to Settings → Connections when the service is not configured', () => {
    save('radarr');
    expect(() => resolveCredentials(env(), 'sonarr')).toThrow(/Settings → Connections/);
    expect(calls).toEqual([]);
  });

  it('never prints the decrypted key, even when decryption fails', () => {
    save('radarr');
    let message = '';
    try {
      resolveCredentials(env({ ALLEGARR_ENCRYPTION_KEY: randomBytes(32).toString('base64') }), 'radarr');
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/key/i);
    expect(message).not.toContain(KEY);
    const logged: string[] = [];
    const log = console.log;
    console.log = (...a: unknown[]) => logged.push(a.join(' '));
    try {
      resolveCredentials(env(), 'radarr');
    } finally {
      console.log = log;
    }
    expect(logged.join('\n')).not.toContain(KEY);
  });

  it('does not read RADARR_ or SONARR_ variables', () => {
    save('radarr');
    const fake = { RADARR_URL: 'http://evil.test', RADARR_API_KEY: 'FAKE', SONARR_URL: 'http://evil.test', SONARR_API_KEY: 'FAKE' };
    expect(resolveCredentials(env(fake), 'radarr')).toEqual({ baseUrl: 'http://radarr.test:7878', apiKey: KEY });
    expect(() => resolveCredentials(env(fake), 'sonarr')).toThrow(/Connections/);
  });

  it('does not create a database when none exists', async () => {
    const missing = join(dir, 'empty');
    expect(() => resolveCredentials(env({ DATA_DIR: missing }), 'radarr')).toThrow(/application/i);
    expect(await readdir(dir)).not.toContain('empty');
    await mkdir(missing);
    expect(() => resolveCredentials(env({ DATA_DIR: missing }), 'radarr')).toThrow(/application/i);
    expect(await readdir(missing)).toEqual([]);
  });
});
