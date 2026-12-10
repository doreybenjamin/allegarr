import { ArrError } from '../arr/http.js';
import type { Db } from '../db/index.js';
import { listIntegrations, readIntegration, type IntegrationCredentials } from '../integrations/store.js';
import { createPlexClient } from '../plex/client.js';
import { getSettings } from '../settings.js';
import { createTautulliClient } from '../tautulli/client.js';
import { createTraktClient } from '../trakt/client.js';
import { readAccessToken } from '../trakt/store.js';
import type { LibraryCleanupResponse, LibraryCleanupSourceView, LibraryCleanupTitleView } from '../../shared/types.js';
import { libraryCleanupItems } from './cleanup-items.js';
import { hasAnyId } from './media-ids.js';
import {
  countingUsers,
  neededWatchers,
  ratedMatches,
  retainedUsers,
  watchedMatches,
  type RatingRow,
} from './cleanup-match.js';

const source = (status: LibraryCleanupSourceView['status'], error: string | null = null): LibraryCleanupSourceView => ({ status, error });

const stateOf = (db: Db, key: Buffer, service: 'tautulli' | 'plex' | 'trakt'): { cfg: IntegrationCredentials } | { status: 'unconfigured' | 'disabled' } => {
  const cfg = readIntegration(db, key, service);
  if (cfg) return { cfg };
  return { status: listIntegrations(db).some((i) => i.service === service) ? 'disabled' : 'unconfigured' };
};

const reasonOf = (e: unknown) => (e instanceof ArrError ? e.message : 'Unable to read');

function toView(
  matches: ReturnType<typeof watchedMatches>,
): LibraryCleanupTitleView[] {
  return matches
    .map(({ item, watchers, plexRating, traktRating }) => ({
      id: item.id,
      service: item.service,
      kind: item.kind,
      title: item.title,
      sizeBytes: item.sizeBytes,
      watchers: watchers.map((u) => u.name),
      plexRating,
      traktRating,
    }))
    .sort((a, b) => b.sizeBytes - a.sizeBytes || a.title.localeCompare(b.title, 'en'));
}

export async function listLibraryCleanup(
  db: Db,
  key: Buffer,
  tab: 'watched' | 'rated',
  fetchImpl?: typeof fetch,
  minWatchers?: number,
): Promise<LibraryCleanupResponse> {
  const { libraryWatchPercent, libraryRatingMax, libraryWatchUserIds } = getSettings(db);
  const library = libraryCleanupItems(db);
  const unmatched = library.filter((item) => !hasAnyId(item.ids)).length;
  const empty: LibraryCleanupResponse = {
    tab,
    watchPercent: libraryWatchPercent,
    ratingMax: libraryRatingMax,
    users: [],
    selectedUserIds: libraryWatchUserIds,
    neededWatchers: 0,
    unmatched,
    tautulli: source('unconfigured'),
    plex: source('unconfigured'),
    trakt: source('unconfigured'),
    titles: [],
  };

  const tautulliState = stateOf(db, key, 'tautulli');
  const plexState = stateOf(db, key, 'plex');
  const traktState = stateOf(db, key, 'trakt');
  empty.tautulli = 'cfg' in tautulliState ? source('ok') : source(tautulliState.status);
  empty.plex = 'cfg' in plexState ? source('ok') : source(plexState.status);
  empty.trakt = 'cfg' in traktState ? source('ok') : source(traktState.status);

  if (tab === 'watched') {
    if (!('cfg' in tautulliState)) return empty;
    try {
      const client = createTautulliClient({ url: tautulliState.cfg.url, apiKey: tautulliState.cfg.secret }, fetchImpl);
      const [usersRaw, history] = await Promise.all([client.users(), client.history(libraryWatchPercent)]);
      const retained = retainedUsers(usersRaw);
      const users = countingUsers(retained, libraryWatchUserIds);
      const need = minWatchers ?? neededWatchers(users.length);
      const matches = watchedMatches(
        library,
        users,
        history.map((h) => ({ userId: h.userId, media: h.media, ids: h.ids })),
        need,
      );
      return {
        ...empty,
        tautulli: source('ok'),
        users: retained.map((u) => ({ id: u.userId, name: u.name })),
        selectedUserIds: libraryWatchUserIds,
        neededWatchers: need,
        titles: toView(matches),
      };
    } catch (e) {
      return { ...empty, tautulli: source('error', reasonOf(e)) };
    }
  }

  const ratings: RatingRow[] = [];
  // Plex and Trakt answer side by side; one failing leaves the other's ratings.
  const readPlex = async () => {
    if (!('cfg' in plexState)) return;
    try {
      const items = await createPlexClient({ url: plexState.cfg.url, token: plexState.cfg.secret }, fetchImpl).ratings();
      ratings.push(...items.map((i) => ({ source: 'plex' as const, rating: i.rating, ids: i.ids, media: i.type })));
      empty.plex = source('ok');
    } catch (e) {
      empty.plex = source('error', reasonOf(e));
    }
  };
  const readTrakt = async () => {
    if (!('cfg' in traktState)) return;
    const token = await readAccessToken(db, key, traktState.cfg.username, traktState.cfg.secret, traktState.cfg.url, fetchImpl);
    if (!token) {
      empty.trakt = source('unconfigured', 'Trakt account not linked. Start the connection in Settings.');
      return;
    }
    try {
      const items = await createTraktClient(traktState.cfg.username, traktState.cfg.secret, fetchImpl).ratings(token);
      ratings.push(...items.map((i) => ({ source: 'trakt' as const, rating: i.rating, ids: i.ids, media: i.type })));
      empty.trakt = source('ok');
    } catch (e) {
      empty.trakt = source('error', reasonOf(e));
    }
  };
  await Promise.all([readPlex(), readTrakt()]);

  return { ...empty, titles: toView(ratedMatches(library, ratings, libraryRatingMax)) };
}
