import { ArrError, arrJson } from "../arr/http.js";
import { readInstanceCredentials } from "../arr/instances.js";
import type { Db } from "../db/index.js";
import { libraryCleanupItems } from "../library/cleanup-items.js";
import type { SonderCatalog, SonderCatalogTitle } from "../../shared/types.js";
import { remember } from "./add.js";
import { nameKey } from "./catalog.js";
import { readEmptyTitles } from "./held.js";

/** Titles taken in one read: the rest come with the next ones, so a big library never makes one slow read. */
const PER_READ = 15;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Follows the titles of a network that Radarr or Sonarr holds with no file, though Allegarr did not add them, so their estimate builds up like the others.
 * Only the library read is used to find them; Radarr or Sonarr is asked once for each (its seasons and profile). Nothing is added, changed or removed there.
 * A service that does not answer ends its side; the titles are tried again at the next read.
 */
export async function adoptHeld(
  db: Db,
  key: Buffer,
  catalog: SonderCatalog,
  fetchImpl: typeof fetch | undefined,
  now: Date,
): Promise<number> {
  const library = libraryCleanupItems(db);
  let adopted = 0;
  for (const kind of ["movie", "series"] as const) {
    const service = kind === "movie" ? "radarr" : "sonarr";
    const items = library.filter((i) => i.kind === kind);
    const cfg = readInstanceCredentials(db, key, service);
    if (!cfg) continue;
    // The library read first: for a title it keeps, its size is what counts. Then what the service holds with no file.
    const known = [
      ...(await readEmptyTitles(db, key, service, fetchImpl)).map((t) => ({
        arrId: t.arrId,
        tmdbId: t.tmdbId,
        title: t.title,
        sizeBytes: 0,
      })),
      ...items.map((i) => ({
        arrId: Number(i.id.split(":").pop()),
        tmdbId: i.ids.tmdbId,
        title: i.title,
        sizeBytes: i.sizeBytes,
      })),
    ];
    const byTmdb = new Map(
      known
        .filter((i) => i.tmdbId != null && i.tmdbId > 0)
        .map((i) => [i.tmdbId!, i]),
    );
    const byName = new Map(
      known
        .filter((i) => !(i.tmdbId != null && i.tmdbId > 0))
        .map((i) => [nameKey(i.title), i]),
    );
    const titles: SonderCatalogTitle[] =
      kind === "movie" ? catalog.movies : catalog.series;
    for (const t of titles) {
      if (adopted >= PER_READ) return adopted;
      if (!t.inLibrary || t.tracked) continue;
      const held = byTmdb.get(t.tmdbId) ?? byName.get(nameKey(t.title));
      // A title with a file is complete: there is nothing to estimate for it.
      if (!held || held.sizeBytes > 0) continue;
      const { arrId } = held;
      if (!Number.isInteger(arrId) || arrId <= 0) continue;
      try {
        const raw = await arrJson(
          cfg,
          `/api/v3/${kind === "movie" ? "movie" : "series"}/${arrId}`,
          {},
          fetchImpl,
        );
        if (!isRecord(raw)) continue;
        const seasons = Array.isArray(raw.seasons)
          ? raw.seasons.flatMap((s) =>
              isRecord(s) &&
              typeof s.seasonNumber === "number" &&
              s.seasonNumber >= 1
                ? [s.seasonNumber]
                : [],
            )
          : [];
        remember(
          db,
          {
            networkId: catalog.networkId,
            service,
            tmdbId: t.tmdbId,
            arrId,
            title:
              typeof raw.title === "string" && raw.title.trim()
                ? raw.title.trim()
                : t.title,
            year: typeof raw.year === "number" ? raw.year : t.year,
            tvdbId:
              typeof raw.tvdbId === "number" && raw.tvdbId > 0
                ? raw.tvdbId
                : null,
            seasons,
            profileId:
              typeof raw.qualityProfileId === "number"
                ? raw.qualityProfileId
                : 0,
            poster: t.poster,
            popularity: t.popularity,
            rating: t.rating,
            votes: t.votes,
          },
          now,
        );
        adopted += 1;
      } catch (e) {
        if (!(e instanceof ArrError) && !(e instanceof TypeError)) throw e;
        // Gone from the service, or not answering: leave it, and try again at the next read.
        if (!(e instanceof ArrError) || e.kind !== "http") break;
      }
    }
  }
  return adopted;
}
