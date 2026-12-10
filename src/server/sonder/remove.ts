import { audit } from '../auth/audit.js';
import type { ArrConnector } from '../arr/types.js';
import type { Db } from '../db/index.js';
import { SonderError } from './errors.js';
import { forgetEmptyTitles } from './held.js';
import { addedTitle, assertNothingLaunched, connectorFor, emptyInService, refOf, SERVICE_NAME } from './title.js';

/**
 * Takes one added title off the list and out of Radarr or Sonarr, only while nothing of it is downloaded. Files are never
 * asked for and no import exclusion is set. A title already gone from the service only leaves the list.
 */
export async function removeItem(db: Db, key: Buffer, itemId: number, deps: { fetchImpl?: typeof fetch; now: Date; connectors?: () => ArrConnector[] }): Promise<void> {
  const item = addedTitle(db, itemId);
  assertNothingLaunched(db, itemId);
  const connector = connectorFor(db, key, item.service, deps.fetchImpl, deps.connectors);
  const there = await emptyInService(connector, item);
  const removed = there ? await connector.removeFromLibrary(refOf(item), { deleteFiles: false, addImportExclusion: false }, () => assertNothingLaunched(db, itemId)) : false;
  db.transaction(() => {
    // Another click may have finished first.
    if (!db.prepare('SELECT 1 FROM sonder_items WHERE id = ?').get(itemId)) throw new SonderError('NOT_FOUND', 'This title no longer exists.');
    db.prepare('DELETE FROM sonder_choices WHERE unit_id IN (SELECT id FROM sonder_units WHERE item_id = ?)').run(itemId);
    db.prepare('DELETE FROM sonder_units WHERE item_id = ?').run(itemId);
    db.prepare('DELETE FROM sonder_items WHERE id = ?').run(itemId);
    audit(db, 'sonder_removed', { title: item.title, service: item.service, arr: removed ? `removed from ${SERVICE_NAME[item.service]}` : 'already absent' }, deps.now);
  })();
  // The catalogue must not go on saying the service has it.
  forgetEmptyTitles(db, key, item.service, deps.fetchImpl);
}
