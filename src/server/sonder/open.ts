import { arrJson, unexpectedResponse } from '../arr/http.js';
import { readPublicUrl, readInstanceCredentials } from '../arr/instances.js';
import type { Service } from '../arr/types.js';
import type { Db } from '../db/index.js';
import { SonderError } from './errors.js';
import { SERVICE_NAME } from './title.js';

const SLUG = /^[\p{L}\p{N}_-]{1,200}$/u;

/** The page of one film or series in Radarr or Sonarr, at the address the browser reaches it. Read only. */
export async function titlePage(db: Db, key: Buffer, service: Service, arrId: number, fetchImpl?: typeof fetch): Promise<string> {
  const cfg = readInstanceCredentials(db, key, service);
  if (!cfg) throw new SonderError('NO_CONNECTOR', `${SERVICE_NAME[service]} is not connected.`);
  const kind = service === 'radarr' ? 'movie' : 'series';
  const raw = await arrJson(cfg, `/api/v3/${kind}/${arrId}`, {}, fetchImpl);
  const slug = raw !== null && typeof raw === 'object' ? (raw as { titleSlug?: unknown }).titleSlug : undefined;
  if (typeof slug !== 'string' || !SLUG.test(slug)) throw unexpectedResponse();
  return `${readPublicUrl(db, service) ?? cfg.url}/${kind}/${encodeURIComponent(slug)}`;
}
