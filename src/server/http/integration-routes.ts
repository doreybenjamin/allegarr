import type { Hono } from 'hono';
import { z } from 'zod';
import { ArrError } from '../arr/http.js';
import { audit } from '../auth/audit.js';
import { INTEGRATIONS, listIntegrations, readIntegration, testIntegration, upsertIntegration } from '../integrations/store.js';
import { createProwlarrClient } from '../prowlarr/client.js';
import { createQbitClient } from '../qbit/client.js';
import { addTracker, listTrackers, syncTrackers, TRACKER_NAME_MAX, updateTracker } from '../trackers/store.js';
import type { ConnectionTestResponse, DiskSpaceResponse, IntegrationService, IntegrationView, ProwlarrIndexersResponse, TrackerView, TrackersSyncResponse } from '../../shared/types.js';
import { HttpError, parseWith, readJson } from './errors.js';
import type { AppEnv, HttpContext } from './types.js';

const upsertBody = z
  .object({ baseUrl: z.string().max(2048), username: z.string().max(128).optional(), secret: z.string().max(512).optional(), enabled: z.boolean().optional() })
  .strict();
const testBody = z
  .object({ baseUrl: z.string().max(2048), username: z.string().max(128).optional(), secret: z.string().max(512).optional() })
  .strict()
  .optional();

const integrationOf = (raw: string): IntegrationService => {
  const known = INTEGRATIONS.find((s) => s === raw);
  if (!known) throw new HttpError(404, 'NOT_FOUND', 'Unknown service.');
  return known;
};

const privacy = z.enum(['public', 'semiPrivate', 'private', 'unknown']);
const trackerBody = z.object({ name: z.string().max(TRACKER_NAME_MAX), privacy }).strict();
// One tracker per call: the id is in the path, and the body names none.
const date = z.string().max(40).nullable();
const trackerPatch = z
  .object({
    name: z.string().max(TRACKER_NAME_MAX),
    privacy,
    enabled: z.boolean(),
    fullFreeleech: z.boolean(),
    freeleechFrom: date,
    freeleechUntil: date,
    ratio: z.number().positive().max(100000).nullable(),
    downloadedGb: z.number().positive().max(100000000).nullable(),
    minRatio: z.number().positive().max(100000),
  })
  .partial()
  .strict();
const noBody = z.object({}).strict();
const idOf = (raw: string): number => {
  if (!/^[0-9]{1,9}$/.test(raw)) throw new HttpError(404, 'NOT_FOUND', 'Tracker not found.');
  return Number(raw);
};

/** qBittorrent builds the whole state of its torrents to say how much space is free: not asked more than once a minute. */
const DISK_CACHE_MS = 60_000;

const reasonOf = (e: unknown) => (e instanceof ArrError ? e.message : 'Unable to read');

export function registerIntegrationRoutes(app: Hono<AppEnv>, ctx: HttpContext): void {
  const { db, key } = ctx;
  const options = () => ({ now: ctx.now(), ...(ctx.fetchImpl ? { fetchImpl: ctx.fetchImpl } : {}) });
  let disk: { at: number; value: DiskSpaceResponse } | null = null;
  // Moves on at every save: a read that began before it is not kept for the new connection.
  let diskGeneration = 0;

  /** Why an integration cannot be read, or its credentials. */
  const stateOf = (service: IntegrationService) => {
    const cfg = readIntegration(db, key, service);
    if (cfg) return { cfg };
    return { status: listIntegrations(db).some((i) => i.service === service) ? ('disabled' as const) : ('unconfigured' as const) };
  };

  app.get('/api/integrations', (c) => c.json(listIntegrations(db) satisfies IntegrationView[]));

  app.put('/api/integrations/:integration', async (c) => {
    const service = integrationOf(c.req.param('integration'));
    const body = await readJson(c, upsertBody);
    const saved = upsertIntegration(db, key, { service, ...body }, options());
    disk = null;
    diskGeneration += 1;
    return c.json(saved satisfies IntegrationView);
  });

  app.post('/api/integrations/:integration/test', async (c) => {
    const service = integrationOf(c.req.param('integration'));
    // The body is optional: without one, the saved connection is tested.
    const text = await c.req.text();
    let raw: unknown;
    try {
      raw = text.trim() ? JSON.parse(text) : undefined;
    } catch {
      throw new HttpError(400, 'VALIDATION', 'Invalid request body.');
    }
    const result = await testIntegration(db, key, service, parseWith(testBody, raw), options());
    audit(db, 'connection_tested', { service, ok: result.ok ? 1 : 0 }, ctx.now());
    return c.json(result satisfies ConnectionTestResponse);
  });

  // A read that fails is an answer, not an error of Allegarr: the page says why and carries on.
  app.get('/api/disk', async (c) => {
    const state = stateOf('qbittorrent');
    if (!state.cfg) return c.json({ status: state.status, freeBytes: null, error: null } satisfies DiskSpaceResponse);
    const now = ctx.now().getTime();
    if (disk && now - disk.at < DISK_CACHE_MS) return c.json(disk.value);
    const generation = diskGeneration;
    let value: DiskSpaceResponse;
    try {
      const client = createQbitClient({ url: state.cfg.url, username: state.cfg.username, password: state.cfg.secret }, ctx.fetchImpl);
      value = { status: 'ok', freeBytes: await client.freeSpaceBytes(), error: null };
    } catch (e) {
      value = { status: 'error', freeBytes: null, error: reasonOf(e) };
    }
    if (generation === diskGeneration) disk = { at: now, value };
    return c.json(value);
  });

  app.get('/api/prowlarr/indexers', async (c) => {
    const state = stateOf('prowlarr');
    if (!state.cfg) return c.json({ status: state.status, indexers: [], error: null } satisfies ProwlarrIndexersResponse);
    try {
      const indexers = await createProwlarrClient({ url: state.cfg.url, apiKey: state.cfg.secret }, ctx.fetchImpl).listIndexers();
      return c.json({ status: 'ok', indexers, error: null } satisfies ProwlarrIndexersResponse);
    } catch (e) {
      return c.json({ status: 'error', indexers: [], error: reasonOf(e) } satisfies ProwlarrIndexersResponse);
    }
  });

  app.get('/api/trackers', (c) => c.json(listTrackers(db, ctx.now()) satisfies TrackerView[]));

  app.post('/api/trackers', async (c) => c.json(addTracker(db, await readJson(c, trackerBody), ctx.now()) satisfies TrackerView));

  app.patch('/api/trackers/:id', async (c) => {
    const id = idOf(c.req.param('id'));
    return c.json(updateTracker(db, id, await readJson(c, trackerPatch), ctx.now()) satisfies TrackerView);
  });

  // Reads the indexers of Prowlarr on a click, and adds the ones not listed yet. Nothing already there changes.
  app.post('/api/trackers/sync', async (c) => {
    await readJson(c, noBody);
    const state = stateOf('prowlarr');
    if (!state.cfg) throw new HttpError(409, 'PROWLARR_NOT_CONNECTED', state.status === 'disabled' ? 'Prowlarr is disabled: enable it in Connections.' : "Prowlarr is not connected: add it in Connections.");
    const indexers = await createProwlarrClient({ url: state.cfg.url, apiKey: state.cfg.secret }, ctx.fetchImpl).listIndexers();
    const { added } = syncTrackers(db, indexers, ctx.now());
    return c.json({ added, trackers: listTrackers(db, ctx.now()) } satisfies TrackersSyncResponse);
  });
}
