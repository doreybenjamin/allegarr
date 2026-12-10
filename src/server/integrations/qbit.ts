import type { Db } from '../db/index.js';
import { createQbitClient, type QbitClient } from '../qbit/client.js';
import { listIntegrations, readIntegration } from './store.js';

/** A client for the saved qBittorrent, or why there is none. Credentials are read at each call: a change applies at once. */
export function qbitClientOf(db: Db, key: Buffer, fetchImpl?: typeof fetch): { client: QbitClient } | { status: 'unconfigured' | 'disabled' } {
  const cfg = readIntegration(db, key, 'qbittorrent');
  if (cfg) return { client: createQbitClient({ url: cfg.url, username: cfg.username, password: cfg.secret }, fetchImpl) };
  return { status: listIntegrations(db).some((i) => i.service === 'qbittorrent') ? 'disabled' : 'unconfigured' };
}
