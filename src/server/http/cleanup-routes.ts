import type { Hono } from 'hono';
import { z } from 'zod';
import { ArrError } from '../arr/http.js';
import { audit } from '../auth/audit.js';
import { readyToClean } from '../cleanup/eligible.js';
import { qbitClientOf } from '../integrations/qbit.js';
import { torrentHash } from '../qbit/client.js';
import { downloadsUnderReplacement } from '../replacer/queries.js';
import { getSettings } from '../settings.js';
import type { CleanupResponse, OkResponse } from '../../shared/types.js';
import { HttpError, readJson } from './errors.js';
import type { AppEnv, HttpContext } from './types.js';

// The torrents that seeded long enough, and their removal from qBittorrent: one torrent per click, never several.

const removeBody = z.object({ deleteFiles: z.boolean() }).strict();
const DAY_SECONDS = 86_400;

export function registerCleanupRoutes(app: Hono<AppEnv>, ctx: HttpContext): void {
  const { db, key } = ctx;

  app.get('/api/cleanup', async (c) => {
    const { seedMinDays, cleanupCategories, cleanupAuto, cleanupAutoDeleteFiles } = getSettings(db);
    const base = { seedMinDays, categories: cleanupCategories, auto: cleanupAuto, autoDeleteFiles: cleanupAutoDeleteFiles };
    const qbit = qbitClientOf(db, key, ctx.fetchImpl);
    if (!('client' in qbit)) return c.json({ ...base, status: qbit.status, torrents: [], error: null } satisfies CleanupResponse);
    try {
      const ready = readyToClean(await qbit.client.listTorrents(), { seedMinDays, categories: cleanupCategories });
      const replacing = downloadsUnderReplacement(db);
      const torrents = ready.filter((t) => !replacing.has(t.hash)).map((t) => ({
        hash: t.hash,
        name: t.name,
        category: t.category,
        sizeBytes: t.sizeBytes,
        seedingDays: Math.floor(t.seedingSeconds / DAY_SECONDS),
        ratio: t.ratio,
        trackerHost: t.trackerHost,
      }));
      return c.json({ ...base, status: 'ok', torrents, error: null } satisfies CleanupResponse);
    } catch (e) {
      return c.json({ ...base, status: 'error', torrents: [], error: e instanceof ArrError ? e.message : 'Unable to read' } satisfies CleanupResponse);
    }
  });

  // The hash names one torrent: "all" and lists are refused before anything is sent. It is checked again just before removal.
  app.post('/api/cleanup/:hash/remove', async (c) => {
    const hash = torrentHash(c.req.param('hash'));
    if (!hash) throw new HttpError(404, 'NOT_FOUND', 'Torrent not found.');
    const { deleteFiles } = await readJson(c, removeBody);
    const qbit = qbitClientOf(db, key, ctx.fetchImpl);
    if (!('client' in qbit)) throw new HttpError(409, 'QBITTORRENT_NOT_CONNECTED', qbit.status === 'disabled' ? 'qBittorrent is disabled.' : "qBittorrent is not connected.");
    const { seedMinDays, cleanupCategories } = getSettings(db);
    const torrent = await qbit.client.getTorrent(hash);
    if (!torrent || downloadsUnderReplacement(db).has(torrent.hash) || readyToClean([torrent], { seedMinDays, categories: cleanupCategories }).length === 0) {
      throw new HttpError(409, 'NOT_READY', "This torrent is no longer eligible for cleanup: the list was refreshed.");
    }
    await qbit.client.removeTorrent(torrent.hash, { deleteFiles });
    audit(db, 'torrent_removed', { name: torrent.name, deleteFiles: deleteFiles ? 1 : 0 }, ctx.now());
    return c.json({ ok: true } satisfies OkResponse);
  });
}
