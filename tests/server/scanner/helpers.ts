import type { ArrConnector, LibraryUnit, Release, Service, UnitRef } from '../../../src/server/arr/types.js';

export const GB = 1024 ** 3;

export function movieUnit(id: number, over: Partial<LibraryUnit> = {}): LibraryUnit {
  return {
    key: `radarr:movie:${id}`,
    service: 'radarr',
    ref: { kind: 'movie', movieId: id },
    title: `Movie ${id}`,
    sizeBytes: 10 * GB,
    fileIds: [id],
    qualityName: 'Bluray-2160p',
    resolution: 2160,
    scoreMin: null,
    scoreMax: null,
    runtimeMinutes: 120,
    episodeCount: 1,
    profile: { upgradeAllowed: true, cutoffFormatScore: 500, minFormatScore: 0 },
    ...over,
  };
}

export function seasonUnit(seriesId: number, seasonNumber: number, over: Partial<LibraryUnit> = {}): LibraryUnit {
  return {
    key: `sonarr:season:${seriesId}:${seasonNumber}`,
    service: 'sonarr',
    ref: { kind: 'season', seriesId, seasonNumber },
    title: `Series ${seriesId} - Season ${seasonNumber}`,
    sizeBytes: 40 * GB,
    fileIds: [],
    qualityName: '',
    resolution: 0,
    scoreMin: null,
    scoreMax: null,
    runtimeMinutes: 50,
    episodeCount: 10,
    profile: { upgradeAllowed: true, cutoffFormatScore: 500, minFormatScore: 0 },
    ...over,
  };
}

/** A release that passes the selection against a 2160p unit of `10 * GB`: smaller, same resolution, a seeder. */
export function release(guid: string, over: Partial<Release> = {}): Release {
  return {
    guid,
    indexerId: 1,
    indexer: 'Indexer',
    title: `Release ${guid}`,
    sizeBytes: 4 * GB,
    score: 100,
    qualityName: 'WEBDL-2160p',
    resolution: 2160,
    languages: ['French'],
    protocol: 'torrent',
    seeders: 5,
    ageHours: 10,
    rejections: [],
    fullSeason: true,
    freeleech: false,
    ...over,
  };
}

export type FakeConnector = ArrConnector & {
  /** What `listUnits` returns, or the error it throws. */
  list: LibraryUnit[] | Error;
  /** Fresh units for `getUnit`, by key. A missing key gives the listed unit with its score filled (score 100). */
  fresh: Map<string, LibraryUnit | null | Error>;
  /** Releases for `search`, by key. A missing key gives `[]`. */
  releases: Map<string, Release[] | Error>;
  /** Episodes with a file for `listEpisodeIds`, by season key. A missing key gives `[]`. */
  episodes: Map<string, { id: number; episodeNumber: number }[] | Error>;
  /** Log of `search:<key>` and `getUnit:<key>` calls, in order. */
  calls: string[];
  searches(): string[];
};

export const keyOf = (ref: UnitRef): string =>
  ref.kind === 'movie' ? `radarr:movie:${ref.movieId}` : ref.kind === 'season' ? `sonarr:season:${ref.seriesId}:${ref.seasonNumber}` : `sonarr:episode:${ref.episodeId}`;

export function fakeConnector(service: Service, list: LibraryUnit[] = []): FakeConnector {
  const f = {
    service,
    list: list as LibraryUnit[] | Error,
    fresh: new Map<string, LibraryUnit | null | Error>(),
    releases: new Map<string, Release[] | Error>(),
    episodes: new Map<string, { id: number; episodeNumber: number }[] | Error>(),
    calls: [] as string[],
    searches: () => f.calls.filter((c) => c.startsWith('search:')).map((c) => c.slice(7)),
    async getSystemStatus() {
      return { version: '1' };
    },
    async listUnits() {
      if (f.list instanceof Error) throw f.list;
      return f.list;
    },
    async getUnit(ref: UnitRef) {
      const key = keyOf(ref);
      f.calls.push(`getUnit:${key}`);
      const fresh = f.fresh.get(key);
      if (fresh instanceof Error) throw fresh;
      if (fresh !== undefined) return fresh;
      const listed = f.list instanceof Error ? undefined : f.list.find((u) => u.key === key);
      return listed ? { ...listed, scoreMin: 100, scoreMax: 100, qualityName: listed.qualityName || 'Bluray-2160p', resolution: listed.resolution || 2160 } : null;
    },
    async listEpisodeIds(ref: UnitRef) {
      const key = keyOf(ref);
      f.calls.push(`episodes:${key}`);
      const out = f.episodes.get(key);
      if (out instanceof Error) throw out;
      return out ?? [];
    },
    async search(ref: UnitRef) {
      const key = keyOf(ref);
      f.calls.push(`search:${key}`);
      const out = f.releases.get(key);
      if (out instanceof Error) throw out;
      return out ?? [];
    },
    async grab() {
      throw new Error('grab must not be called by the scanner');
    },
    async queue() {
      return [];
    },
    async inspectDownload() {
      return [];
    },
    async forceImport() {
      throw new Error('forceImport must not be called by the scanner');
    },
    async commandStatus() {
      return { status: 'completed', result: 'successful' };
    },
    async stopMonitoring() {},
    async importDownloadIds() {
      return [];
    },
    async removeFromLibrary() {
      throw new Error('removeFromLibrary must not be called by the scanner');
    },
  };
  return f as unknown as FakeConnector;
}
