import type { Hono } from 'hono';
import { z } from 'zod';
import { AUDIT_CATEGORIES, eventsOf, type AuditCategory } from '../../shared/audit-events.js';
import { audit } from '../auth/audit.js';
import { listInstances, testInstance, upsertInstance } from '../arr/instances.js';
import type { Service } from '../arr/types.js';
import { dropExcludedIndexers, dropExcludedTerms } from '../library/store-candidates.js';
import { readRegistryToken, registryStatus, writeRegistryToken } from '../secrets/registry.js';
import { getSettings, updateSettings } from '../settings.js';
import type { AuditResponse, ConnectionTestResponse, ConnectionView, SettingsView } from '../../shared/types.js';
import { HttpError, parseWith, readJson } from './errors.js';
import type { AppEnv, HttpContext } from './types.js';

// Types only here: the ranges are checked by updateSettings, which owns them.
const settingsPatch = z
  .object({
    minGainGb: z.number(),
    batchSize: z.number(),
    windowStartHour: z.number(),
    windowEndHour: z.number(),
    searchPauseSeconds: z.number(),
    rescanAfterDays: z.number(),
    maxConsecutiveErrors: z.number(),
    seasonPacksOnly: z.boolean(),
    allowLowerResolution: z.boolean(),
    excludedTerms: z.array(z.string()),
    excludedIndexers: z.array(z.string()),
    maxScoreDrop: z.number(),
    movieByWeight: z.boolean(),
    movie2160MinGbPerHour: z.number(),
    movie2160MaxGbPerHour: z.number(),
    movie1080MinGbPerHour: z.number(),
    movie1080MaxGbPerHour: z.number(),
    seedMinDays: z.number(),
    cleanupCategories: z.array(z.string()),
    cleanupAuto: z.boolean(),
    cleanupAutoDeleteFiles: z.boolean(),
    libraryWatchPercent: z.number(),
    libraryRatingMax: z.number(),
    libraryWatchUserIds: z.array(z.number()),
    completionNetworks: z.array(z.string()),
    completionSeedCopy: z.boolean(),
    tmdbLanguage: z.string(),
    completionRegion: z.string(),
  })
  .partial()
  .strict();

const auditQuery = z.object({
  limit: z.string().regex(/^\d{1,3}$/).transform(Number).pipe(z.number().int().min(1).max(500)).optional(),
  offset: z.string().regex(/^\d{1,7}$/).transform(Number).optional(),
  category: z.enum(AUDIT_CATEGORIES.map((c) => c.id) as [AuditCategory, ...AuditCategory[]]).optional(),
});

const upsertBody = z.object({ baseUrl: z.string().max(2048), publicUrl: z.string().max(2048).optional(), apiKey: z.string().max(512).optional(), enabled: z.boolean().optional() }).strict();
const testBody = z
  .object({ baseUrl: z.string().max(2048), apiKey: z.string().max(512).optional() })
  .strict()
  .optional();

const serviceOf = (raw: string): Service => {
  if (raw !== 'radarr' && raw !== 'sonarr') throw new HttpError(404, 'NOT_FOUND', 'Unknown service.');
  return raw;
};

export function registerApiRoutes(app: Hono<AppEnv>, ctx: HttpContext): void {
  const { db, key } = ctx;
  const instanceOptions = () => ({ now: ctx.now(), isReplacementRunning: ctx.isReplacementRunning, fetchImpl: ctx.fetchImpl });

  const registryBody = z.object({ token: z.string().max(512) }).strict();

  app.get('/api/registry', (c) => c.json(registryStatus(db, ctx.registryToken)));

  app.put('/api/registry', async (c) => {
    const { token } = await readJson(c, registryBody);
    try {
      const status = writeRegistryToken(db, key, ctx.registryToken, token, ctx.now());
      audit(db, 'settings_updated', { fields: 'registryToken' }, ctx.now());
      return c.json(status);
    } catch (e) {
      if (e instanceof Error && e.message === 'DEFINED_BY_ENV') {
        throw new HttpError(409, 'ENV_DEFINED', 'This value is defined by the environment and cannot be changed here.');
      }
      if (e instanceof Error && e.message === 'INVALID_TOKEN') throw new HttpError(400, 'VALIDATION', 'The token contains invalid characters.', { field: 'token' });
      throw e;
    }
  });

  app.post('/api/registry/test', async (c) => {
    const body = await readJson(c, registryBody.partial());
    const typed = body.token?.trim();
    let token = typed || null;
    if (!token) {
      try {
        token = readRegistryToken(db, key, ctx.registryToken);
      } catch {
        throw new HttpError(500, 'DECRYPT_FAILED', 'The encryption key changed: enter the registry token again.');
      }
    }
    if (!token) throw new HttpError(400, 'VALIDATION', 'The token is required.', { field: 'token' });
    const fetchImpl = ctx.fetchImpl ?? fetch;
    let response: Response;
    try {
      const basic = `Basic ${Buffer.from(`allegarr:${token}`).toString('base64')}`;
      response = await fetchImpl('https://ghcr.io/token?service=ghcr.io&scope=repository:doreybenjamin/allegarr:pull', {
        headers: { Accept: 'application/json', Authorization: basic },
        redirect: 'manual',
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      return c.json({ ok: false, error: 'Could not reach the registry.' });
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return c.json({ ok: false, error: 'The registry refused the token.' });
    }
    await response.body?.cancel().catch(() => undefined);
    return c.json({ ok: true, error: null });
  });

  app.get('/api/settings', (c) => c.json(getSettings(db) satisfies SettingsView));

  app.patch('/api/settings', async (c) => {
    const patch = await readJson(c, settingsPatch);
    const before = getSettings(db);
    const after = updateSettings(db, patch);
    // Names only: values are not worth keeping in a log.
    const changed = (Object.keys(patch) as (keyof typeof after)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
      .sort();
    // What the user no longer wants goes at once, and the titles that held it are searched again.
    if (changed.includes('excludedIndexers')) dropExcludedIndexers(db, after.excludedIndexers);
    if (changed.includes('excludedTerms')) dropExcludedTerms(db, after.excludedTerms);
    if (changed.length > 0) audit(db, 'settings_updated', { fields: changed.join(',') }, ctx.now());
    return c.json(after satisfies SettingsView);
  });

  app.get('/api/audit', (c) => {
    const { limit = 100, offset = 0, category } = parseWith(auditQuery, { limit: c.req.query('limit'), offset: c.req.query('offset'), category: c.req.query('category') });
    // A category keeps its own events; events recorded by an older version and unknown today appear under "Tous" only.
    const names = category ? eventsOf(category) : null;
    const where = names ? `WHERE event IN (${names.map(() => '?').join(',')})` : '';
    const total = (db.prepare(`SELECT COUNT(*) AS n FROM audit_log ${where}`).get(...(names ?? [])) as { n: number }).n;
    const rows = db.prepare(`SELECT id, at, event, details FROM audit_log ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...(names ?? []), limit, offset) as {
      id: number;
      at: string;
      event: string;
      details: string | null;
    }[];
    const events = rows.map((r) => ({ id: r.id, at: r.at, event: r.event, details: JSON.parse(r.details ?? '{}') as Record<string, string | number> }));
    return c.json({ events, total } satisfies AuditResponse);
  });

  app.get('/api/connections', (c) => c.json(listInstances(db) satisfies ConnectionView[]));

  app.put('/api/connections/:service', async (c) => {
    const service = serviceOf(c.req.param('service'));
    const body = await readJson(c, upsertBody);
    const saved = upsertInstance(db, key, { service, ...body }, instanceOptions());
    ctx.onConnectionSaved();
    return c.json(saved satisfies ConnectionView);
  });

  app.post('/api/connections/:service/test', async (c) => {
    const service = serviceOf(c.req.param('service'));
    // The body is optional: without one, the saved connection is tested.
    const text = await c.req.text();
    let raw: unknown;
    try {
      raw = text.trim() ? JSON.parse(text) : undefined;
    } catch {
      throw new HttpError(400, 'VALIDATION', 'Invalid request body.');
    }
    const body = parseWith(testBody, raw);
    const result = await testInstance(db, key, service, body, instanceOptions());
    audit(db, 'connection_tested', { service, ok: result.ok ? 1 : 0 }, ctx.now());
    return c.json(result satisfies ConnectionTestResponse);
  });
}
