import { activeConnectors } from '../arr/instances.js';
import type { ArrConnector, Service, TitleState } from '../arr/types.js';
import type { Db } from '../db/index.js';
import { SonderError } from './errors.js';

export const SERVICE_NAME = { radarr: 'Radarr', sonarr: 'Sonarr' } as const;

export interface AddedTitle {
  id: number;
  kind: 'movie' | 'series';
  title: string;
  service: Service;
  tmdbId: number;
  tvdbId: number | null;
  arrId: number;
}

export function addedTitle(db: Db, itemId: number): AddedTitle {
  const row = db
    .prepare('SELECT id, kind, title, service, tmdb_id AS tmdbId, tvdb_id AS tvdbId, arr_id AS arrId FROM sonder_items WHERE id = ?')
    .get(itemId) as AddedTitle | undefined;
  if (!row) throw new SonderError('NOT_FOUND', 'This title no longer exists.');
  return row;
}

/** A release launched from Completion, or a series followed in Sonarr, closes the door: it is in the library's hands now. */
export function hasLaunched(db: Db, itemId: number): boolean {
  return !!db
    .prepare(
      `SELECT 1 FROM sonder_items i WHERE i.id = ? AND (i.followed_at IS NOT NULL
         OR EXISTS (SELECT 1 FROM sonder_choices c JOIN sonder_units u ON u.id = c.unit_id WHERE u.item_id = i.id AND c.grabbed_at IS NOT NULL))`,
    )
    .get(itemId);
}

export function assertNothingLaunched(db: Db, itemId: number): void {
  if (hasLaunched(db, itemId)) throw new SonderError('HAS_DOWNLOAD', 'A download is running for this title: it can no longer be changed here.');
}

export const refOf = (item: AddedTitle) => (item.kind === 'movie' ? { kind: 'movie' as const, movieId: item.arrId } : { kind: 'series' as const, seriesId: item.arrId });

export function connectorFor(db: Db, key: Buffer, service: Service, fetchImpl: typeof fetch | undefined, connectors?: () => ArrConnector[]): ArrConnector {
  const found = (connectors ?? activeConnectors(db, key, { fetchImpl }))().find((c) => c.service === service);
  if (!found) throw new SonderError('NO_CONNECTOR', `${SERVICE_NAME[service]} is not connected.`);
  return found;
}

/**
 * What the service says of the title now. Null when it is gone, or when the id now names another title (another instance).
 * Throws when anything of it is downloaded.
 */
export async function emptyInService(connector: ArrConnector, item: AddedTitle): Promise<TitleState | null> {
  const state = await connector.titleState(refOf(item));
  if (!state) return null;
  const same = item.kind === 'series' && item.tvdbId != null ? state.tvdbId === item.tvdbId : state.tmdbId === item.tmdbId;
  if (!same) return null;
  if (state.downloaded) throw new SonderError('HAS_DOWNLOAD', `Something is already downloaded or queued for this title in ${SERVICE_NAME[item.service]}.`);
  return state;
}
