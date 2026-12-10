import { describe, expect, it, vi } from 'vitest';
import { ArrError } from '../../../src/server/arr/http.js';
import { upsertInstance } from '../../../src/server/arr/instances.js';
import type { Db } from '../../../src/server/db/index.js';
import { ReplacementError, type ReplacementErrorCode } from '../../../src/server/replacer/replacer.js';
import { ScannerError } from '../../../src/server/scanner/scanner.js';
import { updateSettings } from '../../../src/server/settings.js';
import { call, loginCookie, makeApp, KEY } from './helpers.js';

const GB = 1024 ** 3;
const okFetch = (async () => new Response('{"version":"5.3.6"}', { status: 200 })) as unknown as typeof fetch;

async function authed(over: Parameters<typeof makeApp>[0] = {}) {
  const made = await makeApp(over);
  return { ...made, cookie: await loginCookie(made.app) };
}

interface TitleSeed {
  key: string;
  service?: 'radarr' | 'sonarr';
  title?: string;
  sizeGb?: number;
  ref?: object;
  runtime?: number | null;
  episodes?: number | null;
  quality?: string | null;
  score?: [number, number] | [null, null];
  scannedAt?: string | null;
}

function addTitle(db: Db, t: TitleSeed) {
  const service = t.service ?? (t.key.startsWith('radarr') ? 'radarr' : 'sonarr');
  db.prepare(
    `INSERT INTO titles (key, service, ref, title, size_bytes, file_ids, quality_name, score_min, score_max, runtime_minutes, episode_count, profile, last_scanned_at, scan_status)
     VALUES (?, ?, ?, ?, ?, '[1]', ?, ?, ?, ?, ?, '{}', ?, 'ok')`,
  ).run(
    t.key,
    service,
    JSON.stringify(t.ref ?? {}),
    t.title ?? t.key,
    Math.round((t.sizeGb ?? 10) * GB),
    t.quality === undefined ? 'Bluray-2160p' : t.quality,
    (t.score ?? [100, 120])[0],
    (t.score ?? [100, 120])[1],
    t.runtime === undefined ? 120 : t.runtime,
    t.episodes === undefined ? 1 : t.episodes,
    t.scannedAt === undefined ? '2026-11-05T02:30:00.000Z' : t.scannedAt,
  );
}

interface CandidateSeed {
  title: string;
  sizeGb: number;
  score?: number;
  indexer?: string;
  lower?: boolean;
  guid?: string;
}

function addCandidate(db: Db, titleKey: string, c: CandidateSeed): number {
  // gain_bytes is stored stale on purpose: the routes must recompute it from the current size.
  return Number(
    db
      .prepare(
        `INSERT INTO candidates (title_key, guid, indexer_id, indexer, title, size_bytes, score, quality_name, languages, protocol, seeders, age_hours, gain_bytes, score_delta, lower_score, redownload_risk, scanned_at)
         VALUES (?, ?, 9, ?, ?, ?, ?, 'WEBDL-1080p', '["French"]', 'torrent', 12, 48, 999999999999, -5, ?, 0, '2026-11-05T02:31:00.000Z')`,
      )
      .run(titleKey, c.guid ?? `guid-${c.title}`, c.indexer ?? 'Indexer', c.title, Math.round(c.sizeGb * GB), c.score ?? 100, c.lower ? 1 : 0).lastInsertRowid,
  );
}

const addActive = (db: Db, titleKey: string, state = 'downloading', service: 'radarr' | 'sonarr' = 'radarr') =>
  db
    .prepare("INSERT INTO replacements (title_key, service, candidate, state, ref, title, created_at, updated_at) VALUES (?, ?, '{}', ?, '{\"kind\":\"movie\",\"movieId\":1}', 'T', 'x', 'x')")
    .run(titleKey, service, state);

describe('GET /api/overview', () => {
  function seed(db: Db) {
    // Film 1: two candidates, only the better gain (40 GB) counts. Current size is 50 GB, not what the candidates stored.
    addTitle(db, { key: 'radarr:movie:1', sizeGb: 50 });
    addCandidate(db, 'radarr:movie:1', { title: 'a', sizeGb: 20 });
    addCandidate(db, 'radarr:movie:1', { title: 'b', sizeGb: 10 });
    // Film 2: one candidate, plus one whose recomputed gain (1 GB) is under the minimum.
    addTitle(db, { key: 'radarr:movie:2', sizeGb: 30 });
    addCandidate(db, 'radarr:movie:2', { title: 'c', sizeGb: 25 });
    addCandidate(db, 'radarr:movie:2', { title: 'd', sizeGb: 29 });
    // Film 3 is under replacement: left out.
    addTitle(db, { key: 'radarr:movie:3', sizeGb: 80 });
    addCandidate(db, 'radarr:movie:3', { title: 'e', sizeGb: 1 });
    addActive(db, 'radarr:movie:3');
    // A season with a candidate: its episode rows do not add to it. Another season without one: its episode counts.
    addTitle(db, { key: 'sonarr:season:1:1', sizeGb: 40, ref: { kind: 'season', seriesId: 1, seasonNumber: 1 }, episodes: 10 });
    addCandidate(db, 'sonarr:season:1:1', { title: 'f', sizeGb: 10 });
    addTitle(db, { key: 'sonarr:episode:11', sizeGb: 9, ref: { kind: 'episode', seriesId: 1, seasonNumber: 1, episodeId: 11 }, episodes: 1 });
    addCandidate(db, 'sonarr:episode:11', { title: 'g', sizeGb: 1 });
    addTitle(db, { key: 'sonarr:season:1:2', sizeGb: 20, ref: { kind: 'season', seriesId: 1, seasonNumber: 2 }, episodes: 10 });
    addTitle(db, { key: 'sonarr:episode:21', sizeGb: 12, ref: { kind: 'episode', seriesId: 1, seasonNumber: 2, episodeId: 21 }, episodes: 1 });
    addCandidate(db, 'sonarr:episode:21', { title: 'h', sizeGb: 4 });
    addTitle(db, { key: 'sonarr:season:2:1', sizeGb: 15, ref: { kind: 'season', seriesId: 2, seasonNumber: 1 }, episodes: 8 });
  }

  it('counts only the best candidate of each title, from the current size, and skips titles under replacement', async () => {
    const { app, db, cookie } = await authed();
    seed(db);
    const body = await (await call(app, 'GET', '/api/overview', { cookie })).json();
    // 40 (film 1) + 5 (film 2) + 30 (season 1:1) + 8 (episode 21); episode 11 is covered by its season; film 3 is under replacement.
    expect(body.recoverableBytes).toBe(83 * GB);
    expect(body).toMatchObject({
      library: { films: { bytes: 160 * GB, count: 3 }, series: { bytes: 75 * GB, count: 2 } },
      candidatesCount: 5,
      activeReplacements: 1,
    });
  });

  it('counts the first choice of the selection, not the largest gain, and orders titles by it', async () => {
    const { app, db, cookie } = await authed();
    // The lighter release scores lower: the selector puts the heavier one first.
    addTitle(db, { key: 'radarr:1', sizeGb: 50 });
    addCandidate(db, 'radarr:1', { title: 'a-better-score', sizeGb: 40, score: 200 });
    addCandidate(db, 'radarr:1', { title: 'a-larger-gain', sizeGb: 5, score: 100 });
    addTitle(db, { key: 'radarr:2', sizeGb: 50 });
    addCandidate(db, 'radarr:2', { title: 'b', sizeGb: 30, score: 200 });

    const overview = await (await call(app, 'GET', '/api/overview', { cookie })).json();
    expect(overview.recoverableBytes).toBe(30 * GB); // 10 + 20, and not 45 + 20

    const { titles } = await (await call(app, 'GET', '/api/candidates', { cookie })).json();
    expect(titles.map((t: { key: string }) => t.key)).toEqual(['radarr:2', 'radarr:1']);
    expect(titles[1].choices[0].releaseTitle).toBe('a-better-score');
  });

  it('is empty on an empty library', async () => {
    const { app, cookie } = await authed();
    expect(await (await call(app, 'GET', '/api/overview', { cookie })).json()).toEqual({
      library: { films: { bytes: 0, count: 0 }, series: { bytes: 0, count: 0 } },
      gained: { bytes: 0, count: 0 },
      services: [
        { service: 'radarr', status: 'unconfigured', version: null, lastOkAt: null },
        { service: 'sonarr', status: 'unconfigured', version: null, lastOkAt: null },
      ],
      recoverableBytes: 0,
      candidatesCount: 0,
      activeReplacements: 0,
      newerVersion: null,
    });
  });

  it('gives the newer version of the image when the check found one', async () => {
    const { app, db } = await makeApp({ newerVersion: () => '9.0.0' });
    const cookie = await loginCookie(app);
    expect((await (await call(app, 'GET', '/api/overview', { cookie })).json()).newerVersion).toBe('9.0.0');
  });

  it('applies a raised minimum gain at once', async () => {
    const { app, db, cookie } = await authed();
    seed(db);
    updateSettings(db, { minGainGb: 25 });
    const body = await (await call(app, 'GET', '/api/overview', { cookie })).json();
    expect(body.recoverableBytes).toBe(70 * GB); // film 1 (40) + season 1:1 (30)
    expect(body.candidatesCount).toBe(2);
  });
});

describe('GET /api/heavy', () => {
  it('no longer exists: the heaviest-titles list was removed from the interface', async () => {
    const { app, cookie } = await authed();
    const res = await call(app, 'GET', '/api/heavy?service=radarr', { cookie });
    expect(res.status).toBe(404);
  });
});

describe('GET /api/candidates', () => {
  it('lists titles by best gain, with at most 3 choices, gains from the current size, and no internal field', async () => {
    const { app, db, cookie } = await authed();
    addTitle(db, { key: 'radarr:movie:1', title: 'Small gain', sizeGb: 20, quality: 'Bluray-2160p', score: [100, 120] });
    addCandidate(db, 'radarr:movie:1', { title: 'x1', sizeGb: 15 });
    addTitle(db, { key: 'radarr:movie:2', title: 'Big gain', sizeGb: 60 });
    addCandidate(db, 'radarr:movie:2', { title: 'y1', sizeGb: 30, score: 90, indexer: 'Best' });
    addCandidate(db, 'radarr:movie:2', { title: 'y2', sizeGb: 20, score: 100 });
    addCandidate(db, 'radarr:movie:2', { title: 'y3', sizeGb: 10, score: 100 });
    addCandidate(db, 'radarr:movie:2', { title: 'y4', sizeGb: 5, score: 80 });
    addCandidate(db, 'radarr:movie:2', { title: 'tiny', sizeGb: 59, score: 100 }); // gain 1 GB, under the 3 GB minimum

    const res = await call(app, 'GET', '/api/candidates', { cookie });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.total).toBe(2);
    expect(body.titles.map((t: { key: string }) => t.key)).toEqual(['radarr:movie:2', 'radarr:movie:1']);
    const big = body.titles[0];
    expect(big).toMatchObject({
      key: 'radarr:movie:2',
      title: 'Big gain',
      service: 'radarr',
      sizeBytes: 60 * GB,
      currentScore: { min: 100, max: 120 },
      qualityName: 'Bluray-2160p',
      lastScannedAt: '2026-11-05T02:30:00.000Z',
    });
    // Score first, then the lighter one; 3 at most.
    expect(big.choices.map((c: { releaseTitle: string }) => c.releaseTitle)).toEqual(['y3', 'y2', 'y1']);
    expect(big.choices[0]).toEqual({
      id: expect.any(Number),
      indexer: 'Indexer',
      releaseTitle: 'y3',
      sizeBytes: 10 * GB,
      gainBytes: 50 * GB,
      qualityUpgrade: false,
      outOfRange: false,
      gbPerHour: 5,
      score: 100,
      scoreDelta: -5,
      lowerScore: false,
      redownloadRisk: false,
      qualityName: 'WEBDL-1080p',
      languages: ['French'],
      seeders: 12,
      ageHours: 48,
      freeleech: false,
      downloadCostBytes: null,
      ratioImpact: null,
      tradeoff: false,
      scannedAt: '2026-11-05T02:31:00.000Z',
    });
  });

  it('paginates, filters by service and leaves out titles under replacement', async () => {
    const { app, db, cookie } = await authed();
    for (let i = 1; i <= 5; i++) {
      addTitle(db, { key: `radarr:movie:${i}`, sizeGb: 10 + i * 10 });
      addCandidate(db, `radarr:movie:${i}`, { title: `c${i}`, sizeGb: 1 });
    }
    addTitle(db, { key: 'sonarr:season:1:1', sizeGb: 100, ref: { kind: 'season', seriesId: 1, seasonNumber: 1 } });
    addCandidate(db, 'sonarr:season:1:1', { title: 's', sizeGb: 1 });
    addActive(db, 'radarr:movie:5');

    const all = await (await call(app, 'GET', '/api/candidates', { cookie })).json();
    expect(all.total).toBe(5);
    expect(all.titles.map((t: { key: string }) => t.key)).toEqual(['sonarr:season:1:1', 'radarr:movie:4', 'radarr:movie:3', 'radarr:movie:2', 'radarr:movie:1']);
    const page = await (await call(app, 'GET', '/api/candidates?limit=2&offset=1', { cookie })).json();
    expect(page.total).toBe(5);
    expect(page.titles.map((t: { key: string }) => t.key)).toEqual(['radarr:movie:4', 'radarr:movie:3']);
    const radarr = await (await call(app, 'GET', '/api/candidates?service=radarr', { cookie })).json();
    expect(radarr.total).toBe(4);
    for (const bad of ['service=plex', 'limit=0', 'limit=201', 'offset=-1', 'offset=x']) {
      const r = await call(app, 'GET', `/api/candidates?${bad}`, { cookie });
      expect(r.status, bad).toBe(400);
    }
  });

  it('returns release names as JSON text, unmodified', async () => {
    const { app, db, cookie } = await authed();
    addTitle(db, { key: 'radarr:movie:1', title: '<img src=x onerror=alert(1)>', sizeGb: 20 });
    addCandidate(db, 'radarr:movie:1', { title: '<script>alert("x")</script>.2160p', sizeGb: 5, indexer: '<b>idx</b>' });
    const res = await call(app, 'GET', '/api/candidates', { cookie });
    expect(res.headers.get('content-type')).toMatch(/^application\/json/);
    const text = await res.text();
    const body = JSON.parse(text);
    expect(body.titles[0].title).toBe('<img src=x onerror=alert(1)>');
    expect(body.titles[0].choices[0]).toMatchObject({ releaseTitle: '<script>alert("x")</script>.2160p', indexer: '<b>idx</b>' });
  });
});

describe('GET /api/progress', () => {
  it('returns the scan progress', async () => {
    const { app, db, cookie } = await authed();
    addTitle(db, { key: 'radarr:movie:1' });
    const body = await (await call(app, 'GET', '/api/progress', { cookie })).json();
    expect(body).toMatchObject({ scanned: 1, total: 1, percent: 100, lastBatch: null, state: { kind: 'waiting' } });
  });
});

describe('scan and title actions', () => {
  it('pauses and resumes the scan', async () => {
    const { app, cookie } = await authed();
    expect((await call(app, 'POST', '/api/scan/pause', { cookie })).status).toBe(200);
    expect((await (await call(app, 'GET', '/api/progress', { cookie })).json()).state).toMatchObject({ kind: 'paused', reason: 'manual' });
    expect((await call(app, 'POST', '/api/scan/resume', { cookie })).status).toBe(200);
    expect((await (await call(app, 'GET', '/api/progress', { cookie })).json()).state.kind).toBe('waiting');
  });

  it('answers 404 for an unknown title, with the key URL-encoded', async () => {
    const { app, cookie } = await authed();
    const res = await call(app, 'POST', `/api/titles/${encodeURIComponent('radarr:movie:999')}/rescan`, { cookie });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe('NOT_FOUND');
  });

  describe('quality hunt on one film', () => {
    const URL_OF = (key: string) => `/api/titles/${encodeURIComponent(key)}/quality`;

    it('stores the choice on the film, then searches it again', async () => {
      const rescan = vi.fn(async () => {});
      const { app, cookie, db } = await authed({ scanner: { rescan, pause: vi.fn(), resume: vi.fn() } as never });
      addTitle(db, { key: 'radarr:movie:1' });
      const res = await call(app, 'PUT', URL_OF('radarr:movie:1'), { cookie, body: { enabled: true } });
      expect(res.status).toBe(200);
      expect(db.prepare('SELECT quality_hunt AS q FROM titles WHERE key = ?').get('radarr:movie:1')).toEqual({ q: 1 });
      expect(rescan).toHaveBeenCalledWith('radarr:movie:1');
      await call(app, 'PUT', URL_OF('radarr:movie:1'), { cookie, body: { enabled: false } });
      expect(db.prepare('SELECT quality_hunt AS q FROM titles WHERE key = ?').get('radarr:movie:1')).toEqual({ q: 0 });
    });

    it('refuses a series, an unknown film and a body that is not exactly one choice', async () => {
      const { app, cookie, db } = await authed({ scanner: { rescan: vi.fn(), pause: vi.fn(), resume: vi.fn() } as never });
      addTitle(db, { key: 'sonarr:season:1:2' });
      addTitle(db, { key: 'radarr:movie:1' });
      expect((await call(app, 'PUT', URL_OF('sonarr:season:1:2'), { cookie, body: { enabled: true } })).status).toBe(400);
      expect((await call(app, 'PUT', URL_OF('radarr:movie:9'), { cookie, body: { enabled: true } })).status).toBe(404);
      expect((await call(app, 'PUT', URL_OF('radarr:movie:1'), { cookie, body: { enabled: 'yes' } })).status).toBe(400);
      expect((await call(app, 'PUT', URL_OF('radarr:movie:1'), { cookie, body: { enabled: true, keys: ['a'] } })).status).toBe(400);
    });

    it('needs a session', async () => {
      const { app } = await authed();
      expect((await call(app, 'PUT', URL_OF('radarr:movie:1'), { body: { enabled: true } })).status).toBe(401);
    });
  });

  it('filters the candidates on max quality, and refuses another value', async () => {
    const { app, cookie, db } = await authed();
    addTitle(db, { key: 'radarr:movie:1' });
    db.prepare("INSERT INTO candidates (title_key, guid, indexer_id, indexer, title, size_bytes, scanned_at) VALUES ('radarr:movie:1', 'g', 1, 'i', 't', 1, 'x')").run();
    expect((await (await call(app, 'GET', '/api/candidates?qualityMax=1', { cookie })).json()).total).toBe(0);
    db.prepare("UPDATE titles SET quality_hunt = 1").run();
    expect((await (await call(app, 'GET', '/api/candidates?qualityMax=1', { cookie })).json()).total).toBe(1);
    expect((await call(app, 'GET', '/api/candidates?qualityMax=0', { cookie })).status).toBe(400);
  });

  it('decodes the key before handing it to the scanner', async () => {
    const rescan = vi.fn(async () => {});
    const { app, cookie } = await authed({ scanner: { rescan, pause: vi.fn(), resume: vi.fn() } as never });
    const res = await call(app, 'POST', '/api/titles/sonarr%3Aseason%3A1%3A2/rescan', { cookie });
    expect(res.status).toBe(200);
    expect(rescan).toHaveBeenCalledWith('sonarr:season:1:2');
  });

  it('maps rescan failures', async () => {
    const failing = async (error: unknown) => {
      const { app, cookie } = await authed({ scanner: { rescan: async () => { throw error; }, pause: vi.fn(), resume: vi.fn() } as never });
      return call(app, 'POST', '/api/titles/radarr%3Amovie%3A1/rescan', { cookie });
    };

    const soon = await failing(new ScannerError('TOO_SOON', 'A search just took place', 17));
    expect(soon.status).toBe(429);
    expect(soon.headers.get('Retry-After')).toBe('17');
    expect((await soon.json()).error).toMatchObject({ code: 'TOO_SOON', retryAfterSeconds: 17 });

    const running = await failing(new ScannerError('REPLACEMENT_RUNNING', 'A replacement is running for this title'));
    expect(running.status).toBe(409);
    expect((await running.json()).error.code).toBe('REPLACEMENT_RUNNING');

    expect((await failing(new ScannerError('NO_CONNECTOR', "Radarr is not configured"))).status).toBe(503);

    const arr = await failing(new ArrError('unreachable', 'Unreachable'));
    expect(arr.status).toBe(502);
    expect((await arr.json()).error.message).toBe('Unreachable');

    const secret = await failing(new TypeError('boom http://private-host/?apikey=SECRET'));
    expect(secret.status).toBe(500);
    expect(JSON.stringify(await secret.json())).not.toMatch(/boom|SECRET|private-host/);
  });
});

describe('replacements', () => {
  // The release the page showed: a click always names it.
  const shown = { releaseTitle: 'Release', sizeBytes: 1000 };
  const stubReplacer = (over: Record<string, unknown>) => ({ start: vi.fn(), forceAfterConfirmation: vi.fn(), abandon: vi.fn(), ...over }) as never;

  it('starts a replacement from a candidate, with confirmLowerScore false by default', async () => {
    const start = vi.fn(async () => ({ replacementId: 7 }));
    const { app, cookie } = await authed({ replacer: stubReplacer({ start }) });
    const res = await call(app, 'POST', '/api/candidates/12/replace', { cookie, body: { expected: shown } });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ replacementId: 7 });
    expect(start).toHaveBeenLastCalledWith(12, { confirmLowerScore: false, expected: shown });
    await call(app, 'POST', '/api/candidates/12/replace', { cookie, body: { confirmLowerScore: true, expected: shown } });
    expect(start).toHaveBeenLastCalledWith(12, { confirmLowerScore: true, expected: shown });
  });

  it('passes the choice to stop monitoring after the replacement, only when it is true', async () => {
    const start = vi.fn(async () => ({ replacementId: 7 }));
    const { app, cookie } = await authed({ replacer: stubReplacer({ start }) });
    await call(app, 'POST', '/api/candidates/12/replace', { cookie, body: { stopMonitoring: true, expected: shown } });
    expect(start).toHaveBeenLastCalledWith(12, { confirmLowerScore: false, stopMonitoring: true, expected: shown });
    await call(app, 'POST', '/api/candidates/12/replace', { cookie, body: { stopMonitoring: false, expected: shown } });
    expect(start).toHaveBeenLastCalledWith(12, { confirmLowerScore: false, expected: shown });
    const bad = await call(app, 'POST', '/api/candidates/12/replace', { cookie, body: { stopMonitoring: 'yes', expected: shown } });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatchObject({ code: 'VALIDATION', field: 'stopMonitoring' });
  });

  it('refuses a bad body or id', async () => {
    const start = vi.fn();
    const { app, cookie } = await authed({ replacer: stubReplacer({ start }) });
    const bad = await call(app, 'POST', '/api/candidates/12/replace', { cookie, body: { confirmLowerScore: 'yes', expected: shown } });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatchObject({ code: 'VALIDATION', field: 'confirmLowerScore' });
    expect((await call(app, 'POST', '/api/candidates/12/replace', { cookie, body: { extra: 1, expected: shown } })).status).toBe(400);
    // A click that does not name the release it saw is refused: it could start another one.
    const blind = await call(app, 'POST', '/api/candidates/12/replace', { cookie });
    expect(blind.status).toBe(400);
    expect((await blind.json()).error).toMatchObject({ code: 'VALIDATION', field: 'expected' });
    expect((await call(app, 'POST', '/api/candidates/abc/replace', { cookie })).status).toBe(404);
    expect(start).not.toHaveBeenCalled();
  });

  const STATUS: Record<ReplacementErrorCode, number> = {
    NOT_FOUND: 404,
    ALREADY_RUNNING: 409,
    CONFIRM_REQUIRED: 409,
    RELEASE_GONE: 409,
    FILE_CHANGED: 409,
    INVALID_STATE: 409,
    CANNOT_FORCE: 409,
    NO_CONNECTOR: 503,
  };

  it.each(Object.entries(STATUS))('maps %s to %i on start, force and abandon', async (code, status) => {
    const error = () => new ReplacementError(code as ReplacementErrorCode, 'English message');
    const { app, cookie } = await authed({
      replacer: stubReplacer({
        start: async () => { throw error(); },
        forceAfterConfirmation: async () => { throw error(); },
        abandon: () => { throw error(); },
      }),
    });
    for (const path of ['/api/candidates/1/replace', '/api/replacements/1/force', '/api/replacements/1/abandon']) {
      const res = await call(app, 'POST', path, { cookie, ...(path.endsWith('/replace') ? { body: { expected: shown } } : {}) });
      expect(res.status, `${code} ${path}`).toBe(status);
      expect((await res.json()).error).toEqual({ code, message: 'English message' });
    }
  });

  it('answers 502 with the short message when the service fails during start, and 500 without detail otherwise', async () => {
    const { app, cookie } = await authed({ replacer: stubReplacer({ start: async () => { throw new ArrError('timeout', 'Request timed out'); } }) });
    const res = await call(app, 'POST', '/api/candidates/1/replace', { cookie, body: { expected: shown } });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toEqual({ code: 'SERVICE_ERROR', message: 'Request timed out' });

    const other = await authed({ replacer: stubReplacer({ start: async () => { throw new Error('/data/secret/file'); } }) });
    const r2 = await call(other.app, 'POST', '/api/candidates/1/replace', { cookie: other.cookie, body: { expected: shown } });
    expect(r2.status).toBe(500);
    expect(JSON.stringify(await r2.json())).not.toContain('/data/secret');
  });

  it('forces and abandons through the replacer', async () => {
    const force = vi.fn(async () => {});
    const abandon = vi.fn();
    const { app, cookie } = await authed({ replacer: stubReplacer({ forceAfterConfirmation: force, abandon }) });
    expect((await call(app, 'POST', '/api/replacements/5/force', { cookie })).status).toBe(200);
    expect(force).toHaveBeenCalledWith(5);
    expect((await call(app, 'POST', '/api/replacements/6/abandon', { cookie })).status).toBe(200);
    expect(abandon).toHaveBeenCalledWith(6);
    expect((await call(app, 'POST', '/api/replacements/x/abandon', { cookie })).status).toBe(404);
  });

  it('abandons a replacement that waits for the user, and audits it (real replacer)', async () => {
    const { app, db, cookie } = await authed();
    addTitle(db, { key: 'radarr:movie:1' });
    const id = Number(addActive(db, 'radarr:movie:1', 'needs_confirmation').lastInsertRowid);
    expect((await call(app, 'POST', `/api/replacements/${id}/abandon`, { cookie })).status).toBe(200);
    expect(db.prepare("SELECT state FROM replacements WHERE id = ?").get(id)).toEqual({ state: 'abandoned' });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'replacement_abandoned'").get()).toEqual({ n: 1 });
    const again = await call(app, 'POST', `/api/replacements/${id}/abandon`, { cookie });
    expect(again.status).toBe(409);
    expect((await again.json()).error.code).toBe('INVALID_STATE');
    expect((await call(app, 'POST', '/api/replacements/9999/abandon', { cookie })).status).toBe(404);
  });

  it('starts nothing without a connector (real replacer)', async () => {
    const { app, db, cookie } = await authed();
    addTitle(db, { key: 'radarr:movie:1' });
    const cid = addCandidate(db, 'radarr:movie:1', { title: 'c', sizeGb: 1 });
    const row = db.prepare('SELECT title, size_bytes FROM candidates WHERE id = ?').get(cid) as { title: string; size_bytes: number };
    const body = { expected: { releaseTitle: row.title, sizeBytes: row.size_bytes } };
    const res = await call(app, 'POST', `/api/candidates/${cid}/replace`, { cookie, body });
    expect(res.status).toBe(503);
    expect((await call(app, 'POST', '/api/candidates/9999/replace', { cookie, body })).status).toBe(404);
  });

  it('lists the history, newest first, with a default of 50 and a maximum of 200', async () => {
    const { app, db, cookie } = await authed();
    for (let i = 0; i < 60; i++) addActive(db, `radarr:movie:${i}`, 'replaced');
    const list = await (await call(app, 'GET', '/api/replacements', { cookie })).json();
    expect(list).toHaveLength(50);
    expect(list[0].id).toBeGreaterThan(list[1].id);
    expect(list[0]).toMatchObject({ state: 'replaced', titleKey: 'radarr:movie:59' });
    expect(await (await call(app, 'GET', '/api/replacements?limit=3', { cookie })).json()).toHaveLength(3);
    expect((await call(app, 'GET', '/api/replacements?limit=200', { cookie })).status).toBe(200);
    for (const bad of ['0', '201', 'x']) expect((await call(app, 'GET', `/api/replacements?limit=${bad}`, { cookie })).status, bad).toBe(400);
  });
});

describe('replacement started from the API (real replacer, fake service)', () => {
  it('refuses to change a connection while a replacement runs: isReplacementRunning is wired', async () => {
    const { app, db, cookie } = await authed({ fetchImpl: okFetch });
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'k-initial' });
    addActive(db, 'radarr:movie:1');
    const res = await call(app, 'PUT', '/api/connections/radarr', { cookie, body: { baseUrl: 'http://radarr:7878', apiKey: 'k-new' } });
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('REPLACEMENT_RUNNING');
  });
});

describe('no response leaks internals', () => {
  const FORBIDDEN_KEYS = /^(guid|raw|path|paths|apiKey|api_key|encrypted_api_key|ref|file_ids)$/i;

  function walk(value: unknown, where: string, strings: string[]): void {
    if (typeof value === 'string') strings.push(value);
    else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${where}[${i}]`, strings));
    else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        expect(FORBIDDEN_KEYS.test(k), `${where}.${k}`).toBe(false);
        walk(v, `${where}.${k}`, strings);
      }
    }
  }

  it('walks every new GET route and the error responses', async () => {
    const { app, db, cookie } = await authed({ fetchImpl: okFetch });
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'SECRET-API-KEY-123' });
    addTitle(db, { key: 'radarr:movie:1', sizeGb: 40 });
    addCandidate(db, 'radarr:movie:1', { title: 'r', sizeGb: 5, guid: 'GUID-VALUE-XYZ' });
    addTitle(db, { key: 'radarr:movie:2', sizeGb: 40 });
    db.prepare(
      `INSERT INTO replacements (title_key, service, candidate, state, ref, title, received_files, error, service_message, created_at, updated_at)
       VALUES ('radarr:movie:2', 'radarr', ?, 'needs_confirmation', '{"kind":"movie","movieId":2}', 'T', ?, 'Refus', 'Msg', 'x', 'x')`,
    ).run(
      JSON.stringify({ releaseTitle: 'r', sizeBytes: 1, guid: 'GUID-VALUE-XYZ', path: '/data/secret/x.mkv' }),
      JSON.stringify([{ name: 'x.mkv', sizeBytes: 1, score: 1 }]),
    );

    const strings: string[] = [];
    for (const path of ['/api/overview', '/api/candidates', '/api/progress', '/api/replacements', '/api/connections', '/api/settings', '/api/activity/batches']) {
      const res = await call(app, 'GET', path, { cookie });
      expect(res.status, path).toBe(200);
      walk(await res.json(), path, strings);
    }
    for (const [method, path] of [
      ['POST', '/api/titles/nope/rescan'],
      ['POST', '/api/candidates/999/replace'],
      ['POST', '/api/replacements/999/force'],
      ['POST', '/api/replacements/999/abandon'],
    ] as const) {
      const res = await call(app, method, path, { cookie });
      walk(await res.json(), path, strings);
    }
    const text = strings.join('\n');
    expect(text).not.toContain('SECRET-API-KEY-123');
    expect(text).not.toContain('GUID-VALUE-XYZ');
    expect(text).not.toContain('/data/secret');
  });
});
