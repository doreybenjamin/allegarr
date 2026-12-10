import type { Db } from "../db/index.js";
import { libraryCleanupItems } from "../library/cleanup-items.js";
import { getSettings } from "../settings.js";
import type {
  CompletionFigures,
  CompletionLibraryTitle,
  CompletionNetworkView,
  CompletionResponse,
  SonderCatalog,
  SonderCatalogTitle,
} from "../../shared/types.js";
import { adoptHeld } from "./adopt.js";
import { readCatalog, readLogos, tmdbStatus } from "./catalog.js";
import { SonderError } from "./errors.js";
import { readServiceTitles } from "./held.js";
import { syncProfiles } from "./sync-profiles.js";
import { UNIT_BYTES_SQL } from "./unit-cost.js";
import { networkById, type Network } from "./networks.js";

const none = (): CompletionFigures => ({
  total: 0,
  held: 0,
  queued: 0,
  heldBytes: 0,
});

/** A catalogue against the library: with a file, in Radarr or Sonarr without one, or missing. */
function figures(
  titles: Array<{ tmdbId: number; inLibrary: boolean }>,
  sizes: Map<number, number>,
): CompletionFigures {
  const out = { ...none(), total: titles.length };
  for (const title of titles) {
    const size = sizes.get(title.tmdbId) ?? 0;
    if (size > 0) {
      out.held += 1;
      out.heldBytes += size;
    } else if (title.inLibrary) out.queued += 1;
  }
  return out;
}

const sizesOf = (
  items: ReturnType<typeof libraryCleanupItems>,
  kind: "movie" | "series",
): Map<number, number> => {
  const sizes = new Map<number, number>();
  for (const item of items)
    if (item.kind === kind && item.ids.tmdbId != null)
      sizes.set(
        item.ids.tmdbId,
        (sizes.get(item.ids.tmdbId) ?? 0) + item.sizeBytes,
      );
  return sizes;
};

type Kind = "movie" | "series";

/** The id each service gave the titles of the library that have files, and the profile it lists for them. */
interface Owned {
  arrIds: Map<number, number>;
  profiles: Map<number, number | null>;
}

async function readOwned(
  db: Db,
  key: Buffer,
  library: ReturnType<typeof libraryCleanupItems>,
  kind: Kind,
  fetchImpl?: typeof fetch,
): Promise<Owned> {
  const arrIds = new Map<number, number>();
  for (const item of library) {
    if (item.kind === kind && item.ids.tmdbId != null && item.sizeBytes > 0)
      arrIds.set(item.ids.tmdbId, Number(item.id.split(":").pop()));
  }
  const { titles } = await readServiceTitles(
    db,
    key,
    kind === "movie" ? "radarr" : "sonarr",
    fetchImpl,
  );
  return { arrIds, profiles: new Map(titles.map((t) => [t.arrId, t.profileId])) };
}

/** The titles of one side of a catalogue that have files, without those Completion follows for this network. */
function libraryTitles(
  catalog: SonderCatalog,
  kind: Kind,
  owned: Owned,
  followed: Set<string>,
): CompletionLibraryTitle[] {
  const titles: SonderCatalogTitle[] =
    kind === "movie" ? catalog.movies : catalog.series;
  return titles.flatMap((t): CompletionLibraryTitle[] => {
    const arrId = owned.arrIds.get(t.tmdbId);
    if (arrId === undefined || followed.has(`${kind}:${t.tmdbId}`)) return [];
    const { tmdbId, title, year, poster, popularity, rating, votes } = t;
    const profileId = owned.profiles.get(arrId) ?? null;
    return [{ kind, tmdbId, arrId, title, year, poster, popularity, rating, votes, profileId }];
  });
}

interface Estimate {
  network_id: string;
  kind: "movie" | "series";
  tmdb_id: number;
  status: string;
  bytes: number | null;
  pending: number;
  airing: number;
}

/**
 * How complete each followed network is, and what it weighs: the titles held with a file, the ones added without a file, and the
 * lightest releases found for those. TMDB is read once per network for a few minutes; one network failing leaves the others.
 */
export async function readCompletion(
  db: Db,
  key: Buffer,
  fetchImpl?: typeof fetch,
): Promise<CompletionResponse> {
  const tmdb = tmdbStatus(db, key);
  const settings = getSettings(db);
  const followed = settings.completionNetworks
    .map(networkById)
    .filter((n): n is Network => !!n);
  if (tmdb !== "ok" || followed.length === 0) return { tmdb, networks: [] };

  // Before the figures: a profile changed in Radarr or Sonarr sends its title back to estimate.
  await syncProfiles(db, key, fetchImpl, new Date());

  const library = libraryCleanupItems(db);
  const movieSizes = sizesOf(library, "movie");
  const seriesSizes = sizesOf(library, "series");
  const loadEstimates = () =>
    db
      .prepare(
        `SELECT i.network_id, i.kind, i.tmdb_id, i.status,
              (SELECT SUM(${UNIT_BYTES_SQL}) FROM sonder_units u WHERE u.item_id = i.id AND u.status IN ('estimated', 'none')) AS bytes,
              (SELECT COUNT(*) FROM sonder_units u WHERE u.item_id = i.id AND u.status = 'pending') AS pending,
              (SELECT COUNT(*) FROM sonder_units u WHERE u.item_id = i.id AND u.airing_at IS NOT NULL) AS airing
       FROM sonder_items i`,
      )
      .all() as Estimate[];

  // Read beside the networks, never before them: a slow logo list must not hold the figures back.
  const logosRead = readLogos(db, key, fetchImpl);
  const ownedRead = Promise.all([
    readOwned(db, key, library, "movie", fetchImpl),
    readOwned(db, key, library, "series", fetchImpl),
  ]);

  const networks = await Promise.all(
    followed.map(async (network): Promise<CompletionNetworkView> => {
      const base = {
        id: network.id,
        name: network.name,
        logo: null,
        movies: none(),
        series: none(),
        estimatedBytes: 0,
        estimatedTitles: 0,
        unpricedTitles: 0,
        airingTitles: 0,
        pendingTitles: 0,
        seedBytes: 0,
        seedDays: 0,
        library: [],
      };
      try {
        const catalog = await readCatalog(db, key, network.id, fetchImpl);
        // What the library holds here without a file joins the followed titles, so it is estimated like the rest.
        await adoptHeld(db, key, catalog, fetchImpl, new Date());
        const estimates = loadEstimates();
        const [movies, series] = await ownedRead;
        const followedHere = new Set(
          estimates
            .filter((row) => row.network_id === network.id)
            .map((row) => `${row.kind}:${row.tmdb_id}`),
        );
        let estimatedBytes = 0;
        let estimatedTitles = 0;
        let pendingTitles = 0;
        let unpricedTitles = 0;
        let airingTitles = 0;
        for (const row of estimates) {
          if (row.network_id !== network.id) continue;
          // A title that has a file by now is held, not something left to download.
          if (
            (row.kind === "movie" ? movieSizes : seriesSizes).get(
              row.tmdb_id,
            ) ??
            0
          )
            continue;
          if (row.pending > 0) pendingTitles += 1;
          else if (row.status === "estimated" && (row.bytes ?? 0) > 0) {
            estimatedTitles += 1;
            estimatedBytes += row.bytes!;
          } else if (row.status === "estimated" && row.airing > 0) airingTitles += 1;
          else unpricedTitles += 1;
        }
        const seed = settings.completionSeedCopy;
        return {
          ...base,
          error: null,
          movies: figures(catalog.movies, movieSizes),
          series: figures(catalog.series, seriesSizes),
          estimatedBytes,
          estimatedTitles,
          pendingTitles,
          unpricedTitles,
          airingTitles,
          seedBytes: seed ? estimatedBytes : 0,
          seedDays: seed ? settings.seedMinDays : 0,
          library: [
            ...libraryTitles(catalog, "movie", movies, followedHere),
            ...libraryTitles(catalog, "series", series, followedHere),
          ],
        };
      } catch (e) {
        return {
          ...base,
          error: e instanceof SonderError ? e.message : "Unable to read.",
        };
      }
    }),
  );
  const logos = await logosRead;
  return { tmdb, networks: networks.map((n, i) => ({ ...n, logo: followed[i]!.movieProviderIds.map((id) => logos.get(id)).find(Boolean) ?? null })) };
}
