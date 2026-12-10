import { ArrError } from '../arr/http.js';
import { InstanceError } from '../arr/instances.js';
import type { Db } from '../db/index.js';
import type { Release } from '../arr/types.js';
import { downloadCost, trackerOf, type TrackerRule } from '../selection/download-cost.js';
import { ratioImpact } from '../selection/ratio-impact.js';
import { trackerRules } from '../trackers/store.js';
import type { SonderChoiceView, SonderItemView, SonderOptions, SonderServiceOptions, SonderState } from '../../shared/types.js';
import { tmdbStatus } from './catalog.js';
import { networks } from './networks.js';
import { serviceOptions } from './options.js';
import { UNIT_BYTES_SQL } from './unit-cost.js';
import { libraryCleanupItems } from '../library/cleanup-items.js';

interface ItemRow {
  id: number;
  network_id: string;
  kind: 'movie' | 'series';
  title: string;
  year: number | null;
  status: SonderItemView['status'];
  error: string | null;
  poster: string | null;
  popularity: number;
  rating: number;
  votes: number;
  arr_id: number;
  quality_profile_id: number;
  followed_at: string | null;
}

interface ChoiceRow {
  id: number;
  item_id: number;
  season_number: number | null;
  position: number;
  release_json: string;
  grabbed_at: string | null;
}

const choiceOf = (row: ChoiceRow, trackers: readonly TrackerRule[], now: Date): SonderChoiceView | null => {
  let release: Release;
  try {
    release = JSON.parse(row.release_json) as Release;
  } catch {
    return null;
  }
  if (!release || typeof release.title !== 'string' || typeof release.sizeBytes !== 'number') return null;
  const indexer = typeof release.indexer === 'string' ? release.indexer : '';
  const cost = downloadCost({ sizeBytes: release.sizeBytes, freeleech: release.freeleech === true, protocol: typeof release.protocol === 'string' ? release.protocol : null, indexer }, trackers);
  return {
    id: row.id,
    seasonNumber: row.season_number,
    title: release.title,
    sizeBytes: release.sizeBytes,
    indexer,
    qualityName: typeof release.qualityName === 'string' ? release.qualityName : '',
    seeders: typeof release.seeders === 'number' ? release.seeders : null,
    fullSeason: release.fullSeason === true,
    grabbed: row.grabbed_at != null,
    freeleech: cost.freeleech,
    downloadCostBytes: cost.costBytes,
    ratioImpact: ratioImpact(cost.costBytes, trackerOf(indexer, trackers)?.standing ?? null, now),
  };
};

/** Profiles and root folders. Kept off the estimate poll, which only reads the database. */
export async function readOptions(db: Db, key: Buffer, fetchImpl?: typeof fetch): Promise<SonderOptions> {
  const [radarr, sonarr] = await Promise.all([
    serviceOptions(db, key, 'radarr', fetchImpl).catch((e: unknown) => (e instanceof Error ? e : new Error('down'))),
    serviceOptions(db, key, 'sonarr', fetchImpl).catch((e: unknown) => (e instanceof Error ? e : new Error('down'))),
  ]);
  const side = (result: SonderServiceOptions | null | Error): { options: SonderServiceOptions | null; error: string | null } => {
    if (result instanceof ArrError || result instanceof InstanceError) return { options: null, error: result.message };
    if (result instanceof Error) return { options: null, error: 'The service did not respond.' };
    return { options: result, error: null };
  };
  const films = side(radarr);
  const shows = side(sonarr);
  return { radarr: films.options, sonarr: shows.options, radarrError: films.error, sonarrError: shows.error };
}

/** The estimate so far. No call to Radarr, Sonarr or TMDB. */
export function readState(db: Db, key: Buffer, now: Date = new Date()): SonderState {
  const trackers = trackerRules(db, now);
  const items = db.prepare('SELECT id, network_id, kind, title, year, status, error, poster, popularity, rating, votes, arr_id, quality_profile_id, followed_at FROM sonder_items ORDER BY title COLLATE NOCASE').all() as ItemRow[];
  const choices = db
    .prepare(
      `SELECT c.id, u.item_id, u.season_number, c.position, c.release_json, c.grabbed_at
       FROM sonder_choices c JOIN sonder_units u ON u.id = c.unit_id
       ORDER BY u.item_id, u.season_number, c.position`,
    )
    .all() as ChoiceRow[];
  const byItem = new Map<number, SonderChoiceView[]>();
  for (const row of choices) {
    const view = choiceOf(row, trackers, now);
    if (!view) continue;
    const list = byItem.get(row.item_id) ?? [];
    list.push(view);
    byItem.set(row.item_id, list);
  }
  const sizes = new Map<number, number>();
  const anySize = new Set<number>();
  for (const row of db.prepare(`SELECT u.item_id, ${UNIT_BYTES_SQL} AS size_bytes FROM sonder_units u WHERE u.status IN ('estimated', 'none') AND u.size_bytes IS NOT NULL`).all() as { item_id: number; size_bytes: number }[]) {
    anySize.add(row.item_id);
    sizes.set(row.item_id, (sizes.get(row.item_id) ?? 0) + row.size_bytes);
  }
  const airing = new Map<number, number[]>();
  for (const row of db.prepare('SELECT item_id, season_number FROM sonder_units WHERE airing_at IS NOT NULL AND season_number IS NOT NULL ORDER BY season_number').all() as { item_id: number; season_number: number }[]) {
    airing.set(row.item_id, [...(airing.get(row.item_id) ?? []), row.season_number]);
  }
  const total = [...sizes.values()].reduce((sum, n) => sum + n, 0);
  const pending = (db.prepare(`SELECT COUNT(DISTINCT item_id) AS n FROM sonder_units WHERE status = 'pending'`).get() as { n: number }).n;
  const estimated = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM sonder_items i
         WHERE EXISTS (SELECT 1 FROM sonder_units u WHERE u.item_id = i.id)
           AND NOT EXISTS (SELECT 1 FROM sonder_units u WHERE u.item_id = i.id AND u.status = 'pending')`,
      )
      .get() as { n: number }
  ).n;
  // The library read keeps what has a file: those titles are held.
  const held = new Set(libraryCleanupItems(db).filter((i) => i.sizeBytes > 0).map((i) => i.id));
  return {
    tmdb: tmdbStatus(db, key),
    networks: networks().map(({ id, name }) => ({ id, name })),
    totalBytes: total,
    estimatedTitles: estimated,
    pendingTitles: pending,
    items: items.map((item) => ({
      id: item.id,
      networkId: item.network_id,
      kind: item.kind,
      title: item.title,
      year: item.year,
      status: item.status,
      sizeBytes: anySize.has(item.id) ? (sizes.get(item.id) ?? 0) : null,
      error: item.error,
      poster: item.poster,
      popularity: item.popularity,
      rating: item.rating,
      votes: item.votes,
      arrId: item.arr_id,
      qualityProfileId: item.quality_profile_id,
      held: held.has(`${item.kind === 'movie' ? 'radarr:movie' : 'sonarr:series'}:${item.arr_id}`),
      choices: byItem.get(item.id) ?? [],
      airingSeasons: airing.get(item.id) ?? [],
      followed: item.followed_at != null,
    })),
  };
}
