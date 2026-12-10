import { audit } from '../auth/audit.js';
import { arrJson, unexpectedResponse } from '../arr/http.js';
import { readInstanceCredentials } from '../arr/instances.js';
import type { ArrConnector } from '../arr/types.js';
import type { Db } from '../db/index.js';
import { SonderError } from './errors.js';
import { forgetEmptyTitles } from './held.js';
import { serviceOptions } from './options.js';
import { addedTitle, assertNothingLaunched, connectorFor, emptyInService, hasLaunched, SERVICE_NAME } from './title.js';

/** Notes the profile of one added title. With `estimateAgain`, its releases were judged against the old one: they go, and it is searched again. */
export function recordProfile(db: Db, itemId: number, profileId: number, estimateAgain: boolean, now: Date): void {
  db.prepare('UPDATE sonder_items SET quality_profile_id = ?, updated_at = ? WHERE id = ?').run(profileId, now.toISOString(), itemId);
  if (!estimateAgain) return;
  db.prepare('DELETE FROM sonder_choices WHERE unit_id IN (SELECT id FROM sonder_units WHERE item_id = ?)').run(itemId);
  const reset = db.prepare(`UPDATE sonder_units SET status = 'pending', size_bytes = NULL, error = NULL WHERE item_id = ?`).run(itemId);
  // A series with no season to search keeps saying so.
  if (reset.changes > 0) db.prepare(`UPDATE sonder_items SET status = 'added', error = NULL WHERE id = ?`).run(itemId);
}

/**
 * Changes the quality profile of one added title in Radarr or Sonarr, only while nothing of it is downloaded. The rest of the
 * title is sent back as read. Its releases were judged against the old profile: they go, and the seasons are searched again.
 */
export async function setItemProfile(
  db: Db,
  key: Buffer,
  itemId: number,
  profileId: number,
  deps: { fetchImpl?: typeof fetch; now: Date; connectors?: () => ArrConnector[] },
): Promise<void> {
  const item = addedTitle(db, itemId);
  assertNothingLaunched(db, itemId);
  const name = SERVICE_NAME[item.service];
  const cfg = readInstanceCredentials(db, key, item.service);
  if (!cfg) throw new SonderError('NO_CONNECTOR', `${name} is not connected.`);
  const options = await serviceOptions(db, key, item.service, deps.fetchImpl);
  const profile = options?.profiles.find((p) => p.id === profileId);
  if (!profile) throw new SonderError('UNKNOWN_TITLE', 'This profile is not one of the service’s.');
  const gone = () => new SonderError('NOT_FOUND', `This title is no longer in ${name}.`);
  if (!(await emptyInService(connectorFor(db, key, item.service, deps.fetchImpl, deps.connectors), item))) throw gone();
  const path = `/api/v3/${item.kind === 'movie' ? 'movie' : 'series'}/${item.arrId}`;
  const raw = await arrJson(cfg, path, {}, deps.fetchImpl);
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw unexpectedResponse();
  assertNothingLaunched(db, itemId);
  await arrJson(cfg, path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...raw, qualityProfileId: profileId }) }, deps.fetchImpl);
  db.transaction(() => {
    // A release launched while the service was answering keeps its estimate; only the profile is recorded.
    recordProfile(db, itemId, profileId, !hasLaunched(db, itemId), deps.now);
    audit(db, 'sonder_profile_changed', { title: item.title, service: item.service, profile: profile.name }, deps.now);
  })();
  // The list kept for a few minutes still has the old profile.
  forgetEmptyTitles(db, key, item.service, deps.fetchImpl);
}
