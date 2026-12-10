import type { Hono } from 'hono';
import { z } from 'zod';
import { addSelection, MAX_TITLES } from '../sonder/add.js';
import { readCatalog } from '../sonder/catalog.js';
import { fetchPoster, POSTER_PATH } from '../sonder/tmdb.js';
import { removeItem } from '../sonder/remove.js';
import { setItemProfile } from '../sonder/profile.js';
import { titlePage } from '../sonder/open.js';
import { readItemTags, setItemTags } from '../sonder/tags.js';
import { readCompletion } from '../sonder/completion.js';
import { readOptions, readState } from '../sonder/state.js';
import type { CompletionResponse, SonderAddResult, SonderCatalog, SonderItemTags, SonderOptions, SonderState } from '../../shared/types.js';
import { readJson } from './errors.js';
import type { AppEnv, HttpContext } from './types.js';

const item = z.object({ tmdbId: z.number().int().positive(), qualityProfileId: z.number().int().positive() }).strict();
const side = z.object({ items: z.array(item).max(MAX_TITLES), rootFolder: z.string().min(1).max(1024), tags: z.array(z.number().int().positive()).max(50).optional() }).strict();

const addBody = z
  .object({
    networkId: z.string().min(1).max(40),
    movies: side.optional(),
    series: side.optional(),
  })
  .strict();

const noBody = z.object({}).strict();
const profileBody = z.object({ qualityProfileId: z.number().int().positive() }).strict();
const tagsBody = z.object({ tags: z.array(z.number().int().positive()).max(50) }).strict();

const itemId = (raw: string): number | null => {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
};
const noItem = { error: { code: 'NOT_FOUND', message: 'This title no longer exists.' } };
const grabBody = z.object({ releaseTitle: z.string().min(1).max(1000), sizeBytes: z.number().int().positive() }).strict();

/** Catalogue, estimate and the one-title download. Every route needs the session the app already checked. */
export function registerSonderRoutes(app: Hono<AppEnv>, ctx: HttpContext): void {
  const { db, key, fetchImpl, now } = ctx;

  app.get('/api/sonder', (c) => c.json(readState(db, key) satisfies SonderState));

  app.get('/api/sonder/completion', async (c) => c.json((await readCompletion(db, key, fetchImpl)) satisfies CompletionResponse));

  app.get('/api/sonder/options', async (c) => c.json((await readOptions(db, key, fetchImpl)) satisfies SonderOptions));

  app.get('/api/sonder/catalog', async (c) => {
    const network = c.req.query('network') ?? '';
    // `fresh=1` asks TMDB again: for a network whose list or figures look empty or old.
    return c.json((await readCatalog(db, key, network, fetchImpl, c.req.query('fresh') === '1')) satisfies SonderCatalog);
  });

  // Covers come through here: the page's policy only allows images from this server, and the browser never talks to TMDB.
  app.get('/api/sonder/poster', async (c) => {
    const path = c.req.query('path') ?? '';
    if (!POSTER_PATH.test(path)) return c.json({ error: { code: 'VALIDATION', message: 'Unknown cover.' } }, 400);
    const { bytes, type } = await fetchPoster(path, fetchImpl);
    return c.body(bytes as unknown as ArrayBuffer, 200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=604800', 'X-Content-Type-Options': 'nosniff' });
  });

  app.post('/api/sonder/add', async (c) => {
    const body = await readJson(c, addBody);
    return c.json((await addSelection(db, key, body, fetchImpl, now())) satisfies SonderAddResult);
  });

  // One title per call: its failed seasons go back in the queue, nothing is searched or downloaded by the call itself.
  app.post('/api/sonder/items/:id/retry', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: { code: 'NOT_FOUND', message: 'This title no longer exists.' } }, 404);
    await readJson(c, noBody);
    ctx.sonder.retry(id);
    return c.json({ ok: true });
  });

  // One series per call, on a click: Sonarr monitors what is not over and searches the episodes already out.
  app.post('/api/sonder/items/:id/follow', async (c) => {
    const id = itemId(c.req.param('id'));
    if (id === null) return c.json(noItem, 404);
    await readJson(c, noBody);
    await ctx.sonder.follow(id);
    return c.json({ ok: true });
  });

  // The tags of one title Completion added, read from and written to its service on a click, one title per call.
  app.get('/api/sonder/items/:id/tags', async (c) => {
    const id = itemId(c.req.param('id'));
    if (id === null) return c.json(noItem, 404);
    return c.json((await readItemTags(db, key, id, fetchImpl)) satisfies SonderItemTags);
  });

  app.put('/api/sonder/items/:id/tags', async (c) => {
    const id = itemId(c.req.param('id'));
    if (id === null) return c.json(noItem, 404);
    const body = await readJson(c, tagsBody);
    return c.json((await setItemTags(db, key, id, body.tags, fetchImpl, now())) satisfies SonderItemTags);
  });

  // One title per call, only while nothing of it is downloaded: it leaves the list and its service. Files are never asked for.
  app.delete('/api/sonder/items/:id', async (c) => {
    const id = itemId(c.req.param('id'));
    if (id === null) return c.json(noItem, 404);
    await removeItem(db, key, id, { fetchImpl, now: now() });
    return c.json({ ok: true });
  });

  // The quality profile of one title, written to its service; its releases are then searched again. Nothing is downloaded.
  app.put('/api/sonder/items/:id/profile', async (c) => {
    const id = itemId(c.req.param('id'));
    if (id === null) return c.json(noItem, 404);
    const body = await readJson(c, profileBody);
    await setItemProfile(db, key, id, body.qualityProfileId, { fetchImpl, now: now() });
    return c.json({ ok: true });
  });

  // A link to the page of one title in Radarr or Sonarr: the title is read for its slug, then the browser is sent there.
  app.get('/api/open/:service/:id', async (c) => {
    const service = c.req.param('service');
    const id = itemId(c.req.param('id'));
    if ((service !== 'radarr' && service !== 'sonarr') || id === null) return c.json(noItem, 404);
    return c.redirect(await titlePage(db, key, service, id, fetchImpl), 302);
  });

  app.post('/api/sonder/choices/:id/grab', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: { code: 'NOT_FOUND', message: 'This choice no longer exists.' } }, 404);
    const body = await readJson(c, grabBody);
    await ctx.sonder.grab(id, body);
    return c.json({ ok: true });
  });
}
