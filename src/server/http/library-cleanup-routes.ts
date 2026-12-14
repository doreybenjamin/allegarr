import type { Hono } from 'hono';
import { z } from 'zod';
import { ArrError } from '../arr/http.js';
import { listLibraryCleanup } from '../library/cleanup-list.js';
import { LibraryCleanupError, parseCleanupId, removeLibraryTitle } from '../library/cleanup-remove.js';
import { listIntegrations, readIntegration } from '../integrations/store.js';
import { createTraktClient } from '../trakt/client.js';
import { clearTrakt, pendingDeviceCode, saveDeviceChallenge, saveTokens, traktStatus } from '../trakt/store.js';
import type { LibraryCleanupResponse, OkResponse, TraktStatusResponse } from '../../shared/types.js';
import { HttpError, parseWith, readJson } from './errors.js';
import type { AppEnv, HttpContext } from './types.js';

const watchersParam = z
  .string()
  .regex(/^\d{1,3}$/)
  .transform(Number)
  .pipe(z.number().int().min(1).max(100));
const listQuery = z.object({
  tab: z.enum(['watched', 'rated']).optional(),
  watchers: watchersParam.optional(),
});
const removeBody = z.object({ title: z.string().min(1).max(1000), deleteFiles: z.boolean(), addImportExclusion: z.boolean() }).strict();
const noBody = z.object({}).strict();

export function registerLibraryCleanupRoutes(app: Hono<AppEnv>, ctx: HttpContext): void {
  const { db, key } = ctx;

  app.get('/api/library-cleanup', async (c) => {
    const raw: Record<string, string> = {};
    const tabRaw = c.req.query('tab');
    const watchersRaw = c.req.query('watchers');
    if (tabRaw !== undefined) raw.tab = tabRaw;
    if (watchersRaw !== undefined) raw.watchers = watchersRaw;
    const { tab = 'watched', watchers } = parseWith(listQuery, raw);
    return c.json((await listLibraryCleanup(db, key, tab, ctx.fetchImpl, tab === 'watched' ? watchers : undefined)) satisfies LibraryCleanupResponse);
  });

  // One title in the path: "all" and lists are refused before anything is sent. The title is read again just before DELETE.
  app.post('/api/library-cleanup/:id/remove', async (c) => {
    const id = c.req.param('id');
    if (!parseCleanupId(id)) throw new HttpError(404, 'NOT_FOUND', 'Title not found.');
    const body = await readJson(c, removeBody);
    try {
      await removeLibraryTitle(db, key, id, body, { fetchImpl: ctx.fetchImpl, now: ctx.now() });
    } catch (e) {
      if (e instanceof LibraryCleanupError) {
        const status = e.code === 'NOT_FOUND' ? 404 : e.code === 'NO_CONNECTOR' ? 409 : 409;
        throw new HttpError(status, e.code, e.message);
      }
      throw e;
    }
    return c.json({ ok: true } satisfies OkResponse);
  });

  const traktView = (): TraktStatusResponse => {
    const cfg = readIntegration(db, key, 'trakt');
    const status = traktStatus(db, ctx.now());
    return { configured: !!cfg, connected: status.connected, pending: status.pending };
  };

  app.get('/api/trakt', (c) => c.json(traktView() satisfies TraktStatusResponse));

  app.post('/api/trakt/device', async (c) => {
    await readJson(c, noBody);
    const cfg = readIntegration(db, key, 'trakt');
    if (!cfg) throw new HttpError(409, 'TRAKT_NOT_CONNECTED', listIntegrations(db).some((i) => i.service === 'trakt') ? 'Trakt is disabled.' : 'Trakt is not configured: add the client in Connections.');
    try {
      const codes = await createTraktClient(cfg.username, cfg.secret, ctx.fetchImpl).startDevice();
      saveDeviceChallenge(db, codes, ctx.now());
    } catch (e) {
      throw new HttpError(502, 'TRAKT_UNAVAILABLE', e instanceof ArrError ? e.message : 'Unable to start Trakt connection.');
    }
    return c.json(traktView() satisfies TraktStatusResponse);
  });

  app.post('/api/trakt/device/poll', async (c) => {
    await readJson(c, noBody);
    const cfg = readIntegration(db, key, 'trakt');
    if (!cfg) throw new HttpError(409, 'TRAKT_NOT_CONNECTED', "Trakt is not configured.");
    const deviceCode = pendingDeviceCode(db, ctx.now());
    if (!deviceCode) throw new HttpError(409, 'TRAKT_NO_PENDING', 'No Trakt code pending. Restart the connection.');
    try {
      const result = await createTraktClient(cfg.username, cfg.secret, ctx.fetchImpl).pollDevice(deviceCode);
      if (result === 'pending') return c.json(traktView() satisfies TraktStatusResponse);
      if (result === 'expired') {
        clearTrakt(db, ctx.now());
        throw new HttpError(409, 'TRAKT_EXPIRED', 'The Trakt code expired. Restart the connection.');
      }
      saveTokens(db, key, cfg.url, result, ctx.now());
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, 'TRAKT_UNAVAILABLE', e instanceof ArrError ? e.message : 'Trakt connection rejected.');
    }
    return c.json(traktView() satisfies TraktStatusResponse);
  });

  app.post('/api/trakt/disconnect', async (c) => {
    await readJson(c, noBody);
    clearTrakt(db, ctx.now());
    return c.json(traktView() satisfies TraktStatusResponse);
  });
}
