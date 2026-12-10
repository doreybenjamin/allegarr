import type { Hono } from 'hono';
import { z } from 'zod';
import { audit } from '../auth/audit.js';
import { indexerRatio, listCandidateTitles, listIndexers, getOverview } from '../library/candidates.js';
import { listReplacements } from '../replacer/replacer.js';
import { batchDetail, listBatches } from '../scanner/activity.js';
import { getProgress } from '../scanner/progress.js';
import type { ScanBatchDetailResponse, ScanBatchesResponse, CandidatesResponse, OverviewResponse, ReplacementStartedResponse, ReplacementView, OkResponse } from '../../shared/types.js';
import { HttpError, parseWith } from './errors.js';
import type { AppContext, AppEnv, HttpContext } from './types.js';

const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;

const number = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d{1,6}$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));

const serviceName = z.enum(['radarr', 'sonarr']);
// `q` only filters what is already stored: a search never calls Radarr, Sonarr or an indexer.
const candidatesQuery = z.object({
  service: serviceName.optional(),
  q: z.string().max(100).optional(),
  sort: z.enum(['gain', 'size', 'title']).optional(),
  minGain: number(0, 100_000).optional(),
  hideLower: z.literal('1').optional(),
  qualityMax: z.literal('1').optional(),
  freeleech: z.literal('1').optional(),
  indexer: z.string().min(1).max(200).optional(),
  limit: number(1, MAX_LIMIT).optional(),
  offset: number(0, 1_000_000).optional(),
});
const historyQuery = z.object({ limit: number(1, MAX_LIMIT).optional(), offset: number(0, 1_000_000).optional(), result: z.enum(['replaced', 'failed', 'abandoned', 'active']).optional() });
const pageQuery = z.object({ limit: number(1, MAX_LIMIT).optional(), offset: number(0, 1_000_000).optional() });
// `expected`: the release the page showed, required, so a click never starts another one. Never a list: one choice per click.
const replaceBody = z
  .object({
    confirmLowerScore: z.boolean().optional(),
    // Once replaced, the title stops being monitored (the confirmation offers it when the service could download a heavier version).
    stopMonitoring: z.boolean().optional(),
    // A freeleech replacement: once replaced, the old torrent leaves qBittorrent, with its files when asked.
    removeOldTorrent: z.boolean().optional(),
    removeOldFiles: z.boolean().optional(),
    expected: z.object({ releaseTitle: z.string().max(1000), sizeBytes: z.number().int().nonnegative() }).strict(),
  })
  .strict();

/** The query string as the schema sees it: absent parameters are left out, not undefined-with-a-key. */
const queryOf = (raw: Record<string, string>, names: string[]) => Object.fromEntries(names.filter((n) => raw[n] !== undefined).map((n) => [n, raw[n]]));

/** A numeric id in the path. Anything else cannot name a row. */
const idOf = (raw: string): number => {
  if (!/^\d{1,15}$/.test(raw)) throw new HttpError(404, 'NOT_FOUND', 'Resource not found.');
  return Number(raw);
};

const ok = { ok: true } satisfies OkResponse;

/** The JSON body, optional: an absent body reads as an empty object. */
async function optionalBody(c: AppContext): Promise<unknown> {
  const text = await c.req.text();
  try {
    return text.trim() ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, 'VALIDATION', 'Invalid request body.');
  }
}

// A manual scan names one service, or none for every connected one; never a list.
const scanNowBody = z.object({ service: serviceName.optional() }).strict();

// One film per call, and exactly one choice.
const qualityBody = z.object({ enabled: z.boolean() }).strict();

// One item per action: the id is in the path, and a body never names more.
const noBody = z.object({}).strict();

export function registerLibraryRoutes(app: Hono<AppEnv>, ctx: HttpContext): void {
  const { db, scanner, replacer } = ctx;

  app.get('/api/overview', (c) => c.json({ ...getOverview(db), newerVersion: ctx.newerVersion() } satisfies OverviewResponse));

  app.get('/api/candidates', (c) => {
    const { service, q, sort, minGain, hideLower, qualityMax, freeleech, indexer, limit = DEFAULT_LIMIT, offset = 0 } = parseWith(candidatesQuery, queryOf(c.req.query(), ['service', 'q', 'sort', 'minGain', 'hideLower', 'qualityMax', 'freeleech', 'indexer', 'limit', 'offset']));
    const now = ctx.now();
    const all = listCandidateTitles(db, service, q, { sort, minGainGb: minGain, hideLowerScore: hideLower === '1', qualityMax: qualityMax === '1', freeleech: freeleech === '1', indexer, now });
    return c.json({ titles: all.slice(offset, offset + limit), total: all.length, indexers: listIndexers(db), indexerRatio: indexer ? indexerRatio(db, indexer, now) : null } satisfies CandidatesResponse);
  });

  app.get('/api/activity/batches', (c) => {
    const { limit = DEFAULT_LIMIT, offset = 0 } = parseWith(pageQuery, queryOf(c.req.query(), ['limit', 'offset']));
    return c.json(listBatches(db, limit, offset) satisfies ScanBatchesResponse);
  });

  app.get('/api/activity/batches/:id', (c) => {
    const detail = batchDetail(db, idOf(c.req.param('id')));
    if (!detail) throw new HttpError(404, 'NOT_FOUND', 'Resource not found.');
    return c.json(detail satisfies ScanBatchDetailResponse);
  });

  app.get('/api/progress', (c) => c.json(getProgress(db, ctx.now(), ctx.timeZone)));

  app.post('/api/titles/:key/rescan', async (c) => {
    await scanner.rescan(c.req.param('key'));
    return c.json(ok);
  });

  // "Look for good quality" on one film: the weight window applies to it from now on, and it is searched again at once.
  app.put('/api/titles/:key/quality', async (c) => {
    const key = c.req.param('key');
    const { enabled } = parseWith(qualityBody, await optionalBody(c));
    const row = db.prepare('SELECT key FROM titles WHERE key = ?').get(key);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Title not found.');
    if (!key.startsWith('radarr:movie:')) throw new HttpError(400, 'VALIDATION', 'This setting applies to movies only.');
    db.prepare('UPDATE titles SET quality_hunt = ? WHERE key = ?').run(enabled ? 1 : 0, key);
    audit(db, 'quality_search_changed', { titleKey: key, enabled: enabled ? 1 : 0 }, ctx.now());
    await scanner.rescan(key);
    return c.json(ok);
  });

  app.post('/api/scan/pause', (c) => {
    scanner.pause();
    return c.json(ok);
  });

  // One manual batch now on films, on series or on both, outside the window too. The scanner refuses it while one runs, while paused
  // or during the night batch.
  app.post('/api/scan/now', async (c) => {
    const { service } = parseWith(scanNowBody, await optionalBody(c));
    scanner.startManual(service);
    return c.json(ok);
  });

  // Forgets what the scan knows and starts it again from the first title. The files and the replacements are not touched.
  app.post('/api/scan/reset', async (c) => {
    parseWith(noBody, await optionalBody(c));
    await scanner.reset();
    return c.json(ok);
  });

  // Ends the batch in progress for good, unlike a pause. A search already in flight finishes.
  app.post('/api/scan/stop', async (c) => {
    parseWith(noBody, await optionalBody(c));
    scanner.stop();
    return c.json(ok);
  });

  app.post('/api/scan/resume', (c) => {
    scanner.resume();
    return c.json(ok);
  });

  app.post('/api/candidates/:id/replace', async (c) => {
    const id = idOf(c.req.param('id'));
    // The body names the release the page showed; without confirmLowerScore, a lower score is not confirmed.
    const { confirmLowerScore = false, stopMonitoring = false, removeOldTorrent = false, removeOldFiles = false, expected } = parseWith(replaceBody, await optionalBody(c));
    const started = await replacer.start(id, { confirmLowerScore, ...(stopMonitoring ? { stopMonitoring } : {}), ...(removeOldTorrent ? { removeOldTorrent, removeOldFiles } : {}), expected });
    return c.json({ replacementId: started.replacementId } satisfies ReplacementStartedResponse, 201);
  });

  app.get('/api/replacements', (c) => {
    const { limit = DEFAULT_LIMIT, offset, result } = parseWith(historyQuery, queryOf(c.req.query(), ['limit', 'offset', 'result']));
    return c.json(listReplacements(db, limit, { ...(offset === undefined ? {} : { offset }), ...(result === undefined ? {} : { result }) }) satisfies ReplacementView[]);
  });

  // The replacer audits both.
  app.post('/api/replacements/:id/force', async (c) => {
    const id = idOf(c.req.param('id'));
    parseWith(noBody, await optionalBody(c));
    await replacer.forceAfterConfirmation(id);
    return c.json(ok);
  });

  app.post('/api/replacements/:id/abandon', async (c) => {
    const id = idOf(c.req.param('id'));
    parseWith(noBody, await optionalBody(c));
    replacer.abandon(id);
    return c.json(ok);
  });
}
