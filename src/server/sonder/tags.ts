import { audit } from '../auth/audit.js';
import { ArrError, arrJson, unexpectedResponse } from '../arr/http.js';
import { readInstanceCredentials } from '../arr/instances.js';
import type { Db } from '../db/index.js';
import type { Service } from '../arr/types.js';
import type { SonderItemTags } from '../../shared/types.js';
import { SonderError } from './errors.js';
import { serviceTags } from './options.js';

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

interface Target {
  service: Service;
  title: string;
  cfg: { url: string; apiKey: string };
  path: string;
}

function targetOf(db: Db, key: Buffer, itemId: number): Target {
  const row = db.prepare('SELECT service, arr_id, title FROM sonder_items WHERE id = ?').get(itemId) as { service: Service; arr_id: number; title: string } | undefined;
  if (!row) throw new SonderError('NOT_FOUND', 'This title no longer exists.');
  const cfg = readInstanceCredentials(db, key, row.service);
  if (!cfg) throw new SonderError('NO_CONNECTOR', row.service === 'radarr' ? 'Radarr is not connected.' : 'Sonarr is not connected.');
  return { service: row.service, title: row.title, cfg, path: row.service === 'radarr' ? `/api/v3/movie/${row.arr_id}` : `/api/v3/series/${row.arr_id}` };
}

/** The title as the service holds it now. A title the user removed there since is said to be gone. */
async function readTitle(target: Target, fetchImpl?: typeof fetch): Promise<Record<string, unknown>> {
  try {
    const raw = await arrJson(target.cfg, target.path, {}, fetchImpl);
    if (!isRecord(raw)) throw unexpectedResponse();
    return raw;
  } catch (e) {
    if (e instanceof ArrError && e.status === 404) throw new SonderError('NOT_FOUND', `This title is no longer in ${target.service === 'radarr' ? 'Radarr' : 'Sonarr'}.`);
    throw e;
  }
}

const tagsOfTitle = (title: Record<string, unknown>): number[] => (Array.isArray(title.tags) ? title.tags.filter((t): t is number => typeof t === 'number' && Number.isInteger(t)) : []);

/** The tags of one title added by Completion, read from Radarr or Sonarr when asked, never stored. */
export async function readItemTags(db: Db, key: Buffer, itemId: number, fetchImpl?: typeof fetch): Promise<SonderItemTags> {
  const target = targetOf(db, key, itemId);
  const [available, title] = await Promise.all([serviceTags(target.cfg, fetchImpl), readTitle(target, fetchImpl)]);
  return { available, current: tagsOfTitle(title).sort((a, b) => a - b) };
}

/** Replaces the tags of one title with tags the service lists. The rest of the title is sent back as it was read. */
export async function setItemTags(db: Db, key: Buffer, itemId: number, tags: number[], fetchImpl: typeof fetch | undefined, now: Date): Promise<SonderItemTags> {
  const target = targetOf(db, key, itemId);
  const available = await serviceTags(target.cfg, fetchImpl);
  const wanted = [...new Set(tags)].sort((a, b) => a - b);
  if (!wanted.every((id) => available.some((t) => t.id === id))) throw new SonderError('UNKNOWN_TITLE', 'A tag is not one of the service’s.');
  const title = await readTitle(target, fetchImpl);
  await arrJson(target.cfg, target.path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...title, tags: wanted }) }, fetchImpl);
  audit(db, 'sonder_tags_changed', { title: target.title, service: target.service, tags: wanted.map((id) => available.find((t) => t.id === id)?.label ?? String(id)).join(', ') }, now);
  return { available, current: wanted };
}
