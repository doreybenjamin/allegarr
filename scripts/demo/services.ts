// Stand-ins for Radarr, Sonarr, qBittorrent, Prowlarr, Tautulli, Plex and TMDB, on 127.0.0.1 only. They serve the invented library of
// `catalog.ts` and nothing else. They are read only: whatever would change something is answered 405, so no replacement,
// import, removal or search command can ever be carried out. Their version numbers say "demo".
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { GB, INDEXERS, MOVIES, resolutionOf, SERIES, type Offer, type Quality } from './catalog.js';
import { DEMO_NETWORKS, MISSING, PLEX_RATINGS, WANTED_MOVIES, WANTED_SERIES } from './networks.js';
import { poster } from './poster.js';
import { COMPLETED_TORRENTS, DOWNLOADING, hashOf, WATCHERS, WATCHED } from './story.js';

export type ServiceName = 'radarr' | 'sonarr' | 'qbittorrent' | 'prowlarr' | 'tautulli' | 'plex' | 'tmdb';
export interface FakeServices {
  urls: Record<ServiceName, string>;
  close(): Promise<void>;
}

/** Throwaway values the demo saves in its own database. They open nothing but these stand-ins. */
export const DEMO_API_KEY = 'demo-key';
export const DEMO_QBIT = { username: 'demo', password: 'demo-password' };

type Handler = (path: string, query: URLSearchParams) => unknown;

const quality = (name: Quality) => ({ quality: { name, resolution: resolutionOf(name) } });
const bytes = (gb: number) => Math.round(gb * GB);
const releaseName = (title: string, o: Offer) => `${title.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '.')}.MULTi.${resolutionOf(o.quality)}p.${o.quality.startsWith('WEB') ? 'WEB-DL' : 'BluRay'}.x265-SAMPLE`;

const profile = {
  id: 1,
  name: 'Balanced',
  upgradeAllowed: true,
  cutoffFormatScore: 150,
  minFormatScore: 0,
  formatItems: [],
};

const release = (guid: string, title: string, o: Offer, score: number, fullSeason: boolean, flags: unknown) => ({
  guid,
  indexerId: o.indexer,
  indexer: INDEXERS.find((i) => i.id === o.indexer)!.name,
  title,
  size: bytes(o.size),
  customFormatScore: score + (o.delta ?? 0),
  quality: quality(o.quality),
  languages: [{ name: 'French' }, { name: 'English' }],
  protocol: 'torrent',
  seeders: o.seeders,
  ageHours: 24 + o.seeders * 3,
  rejections: [],
  fullSeason,
  indexerFlags: flags,
});

// Every download under way is a film: the Sonarr queue is empty.
const radarrQueue = () =>
  DOWNLOADING.map((d) => ({
    downloadId: d.downloadId,
    movieId: d.movieId,
    status: d.state === 'downloading' ? 'downloading' : 'completed',
    trackedDownloadStatus: d.state === 'downloading' ? 'ok' : 'warning',
    trackedDownloadState: d.state === 'downloading' ? 'downloading' : 'importPending',
    size: bytes(d.size),
    sizeleft: bytes(d.size * (1 - d.progress)),
    statusMessages: [],
  }));

const paged = (records: unknown[]) => ({ totalRecords: records.length, records });
const indexers = INDEXERS.map((i) => ({ id: i.id, name: i.name, tags: [], enable: true, protocol: 'torrent', privacy: i.privacy }));

const movieRow = (m: (typeof MOVIES)[number]) => ({
  id: m.id,
  title: m.title,
  year: m.year,
  hasFile: true,
  runtime: 96 + ((m.id * 7) % 50),
  qualityProfileId: 1,
  movieFileId: m.id,
  sizeOnDisk: bytes(m.size),
  tmdbId: 900_000 + m.id,
  tags: [],
  movieFile: { id: m.id, size: bytes(m.size), quality: quality(m.quality) },
});
const movieFile = (m: (typeof MOVIES)[number]) => ({ id: m.id, movieId: m.id, size: bytes(m.size), customFormatScore: m.score, customFormats: [], quality: quality(m.quality) });

const wantedMovieRow = (m: (typeof WANTED_MOVIES)[number]) => ({ id: m.id, title: m.title, year: m.year, hasFile: false, runtime: 112, qualityProfileId: 1, sizeOnDisk: 0, tmdbId: 900_000 + m.id, tags: [] });

const radarr: Handler = (path, query) => {
  if (path === '/api/v3/system/status') return { version: '5.0.0-demo' };
  if (path === '/api/v3/qualityprofile') return [profile];
  if (path === '/api/v3/qualityprofile/1') return profile;
  if (path === '/api/v3/indexer') return indexers;
  if (path === '/api/v3/rootfolder') return [{ path: '/demo/movies', accessible: true }];
  if (path === '/api/v3/tag') return [];
  if (path === '/api/v3/movie') return [...MOVIES.map(movieRow), ...WANTED_MOVIES.map(wantedMovieRow)];
  if (path === '/api/v3/moviefile') return MOVIES.filter((m) => query.getAll('movieId').includes(String(m.id))).map(movieFile);
  if (path === '/api/v3/queue') return paged(radarrQueue());
  if (path === '/api/v3/history/movie' || path === '/api/v3/manualimport') return [];
  const one = /^\/api\/v3\/movie\/(\d+)$/.exec(path);
  if (one) {
    const m = MOVIES.find((x) => x.id === Number(one[1]));
    if (m) return movieRow(m);
    const wanted = WANTED_MOVIES.find((x) => x.id === Number(one[1]));
    return wanted && wantedMovieRow(wanted);
  }
  if (path === '/api/v3/release') {
    const wanted = WANTED_MOVIES.find((x) => String(x.id) === query.get('movieId'));
    const m = MOVIES.find((x) => String(x.id) === query.get('movieId')) ?? (wanted && { ...wanted, score: 150 });
    if (!m) return [];
    return m.offers.map((o, i) => release(`demo-movie-${m.id}-${i}`, releaseName(`${m.title} ${m.year}`, o), o, m.score, false, o.freeleech ? ['G_Freeleech'] : []));
  }
  return undefined;
};

const episodesPerSeason = 100;
const fileId = (seriesId: number, season: number, episode: number) => (seriesId * 100 + season) * episodesPerSeason + episode;
const seriesRow = (s: (typeof SERIES)[number]) => ({
  id: s.id,
  title: s.title,
  status: 'ended',
  runtime: 48,
  qualityProfileId: 1,
  tvdbId: 800_000 + s.id,
  tmdbId: 700_000 + s.id,
  tags: [],
  seasons: s.seasons.map((season) => ({ seasonNumber: season.number, statistics: { episodeFileCount: season.episodes, sizeOnDisk: bytes(season.size) } })),
});

const wantedSeriesRow = (s: (typeof WANTED_SERIES)[number]) => ({
  id: s.id,
  title: s.title,
  year: s.year,
  status: 'ended',
  runtime: 50,
  qualityProfileId: 1,
  tvdbId: 800_000 + s.id,
  tmdbId: 700_000 + s.id,
  tags: [],
  statistics: { episodeFileCount: 0, sizeOnDisk: 0 },
  seasons: s.seasons.map((season) => ({ seasonNumber: season.number, statistics: { episodeFileCount: 0, sizeOnDisk: 0 } })),
});

function wantedSeries(s: (typeof WANTED_SERIES)[number], path: string, query: URLSearchParams): unknown {
  if (path === '/api/v3/episodefile') return [];
  const season = s.seasons.find((x) => String(x.number) === query.get('seasonNumber'));
  if (path === '/api/v3/episode') {
    return (season ? [season] : s.seasons).flatMap((one) =>
      Array.from({ length: one.episodes }, (_, i) => ({ id: fileId(s.id, one.number, i + 1), seasonNumber: one.number, episodeNumber: i + 1, hasFile: false, episodeFileId: 0, airDateUtc: '2024-01-01T00:00:00Z' })),
    );
  }
  if (path !== '/api/v3/release' || !season) return undefined;
  const label = `${s.title} S${String(season.number).padStart(2, '0')}`;
  return season.offers.map((o, i) => release(`demo-wanted-${s.id}-${season.number}-${i}`, releaseName(label, o), o, 150, true, o.freeleech ? 1 : 0));
}

const sonarr: Handler = (path, query) => {
  if (path === '/api/v3/system/status') return { version: '4.0.0-demo' };
  if (path === '/api/v3/qualityprofile') return [profile];
  if (path === '/api/v3/qualityprofile/1') return profile;
  if (path === '/api/v3/indexer') return indexers;
  if (path === '/api/v3/rootfolder') return [{ path: '/demo/series', accessible: true }];
  if (path === '/api/v3/tag') return [];
  if (path === '/api/v3/series') return [...SERIES.map(seriesRow), ...WANTED_SERIES.map(wantedSeriesRow)];
  if (path === '/api/v3/queue') return paged([]);
  if (path === '/api/v3/history/series' || path === '/api/v3/manualimport') return [];
  const one = /^\/api\/v3\/series\/(\d+)$/.exec(path);
  if (one) {
    const s = SERIES.find((x) => x.id === Number(one[1]));
    if (s) return seriesRow(s);
    const wanted = WANTED_SERIES.find((x) => x.id === Number(one[1]));
    return wanted && wantedSeriesRow(wanted);
  }
  const empty = WANTED_SERIES.find((x) => String(x.id) === query.get('seriesId'));
  if (empty) return wantedSeries(empty, path, query);
  const series = SERIES.find((x) => String(x.id) === query.get('seriesId'));
  if (!series) return undefined;
  if (path === '/api/v3/episodefile') {
    return series.seasons.flatMap((season) =>
      Array.from({ length: season.episodes }, (_, i) => ({
        id: fileId(series.id, season.number, i + 1),
        seasonNumber: season.number,
        size: Math.round(bytes(season.size) / season.episodes),
        customFormatScore: series.score,
        quality: quality(series.quality),
      })),
    );
  }
  const season = series.seasons.find((x) => String(x.number) === query.get('seasonNumber'));
  if (path === '/api/v3/episode' && season) {
    return Array.from({ length: season.episodes }, (_, i) => ({ id: fileId(series.id, season.number, i + 1), seasonNumber: season.number, episodeNumber: i + 1, hasFile: true, episodeFileId: fileId(series.id, season.number, i + 1) }));
  }
  if (path === '/api/v3/release' && season) {
    const label = `${series.title} S${String(season.number).padStart(2, '0')}`;
    return season.offers.map((o, i) => release(`demo-series-${series.id}-${season.number}-${i}`, releaseName(label, o), o, series.score, true, o.freeleech ? 1 : 0));
  }
  return undefined;
};

const qbittorrent: Handler = (path, query) => {
  if (path === '/api/v2/app/version') return 'v5.0.0-demo';
  if (path === '/api/v2/sync/maindata') return { rid: 1, full_update: true, torrents: {}, server_state: { free_space_on_disk: bytes(412) } };
  if (path !== '/api/v2/torrents/info') return undefined;
  const torrents = [
    ...COMPLETED_TORRENTS.map((t) => ({ hash: hashOf(t.id), name: t.name, size: bytes(t.size), progress: 1, seeding_time: t.days * 86_400, ratio: t.ratio, category: t.category, tracker: `https://${t.tracker}.invalid/announce` })),
    ...DOWNLOADING.map((d) => ({ hash: d.downloadId.toLowerCase(), name: d.releaseTitle, size: bytes(d.size), progress: d.progress, seeding_time: 0, ratio: 0, category: 'radarr', tracker: '' })),
  ];
  const wanted = query.get('hashes');
  return wanted ? torrents.filter((t) => t.hash === wanted) : torrents;
};

const prowlarr: Handler = (path) => {
  if (path === '/api/v1/system/status') return { appName: 'Prowlarr', version: '1.0.0-demo' };
  return path === '/api/v1/indexer' ? indexers : undefined;
};

const tautulli: Handler = (path, query) => {
  if (path !== '/api/v2') return undefined;
  const reply = (data: unknown) => ({ response: { result: 'success', data } });
  const cmd = query.get('cmd');
  if (cmd === 'get_server_info') return reply({ pms_version: '1.0.0-demo' });
  if (cmd === 'get_users') return reply(WATCHERS.map((name, i) => ({ user_id: i + 1, friendly_name: name, is_active: 1, keep_history: 1 })));
  if (cmd !== 'get_history') return reply({});
  const rows = WATCHED.flatMap((w) =>
    w.users.map((user) => ({
      user_id: user,
      media_type: w.movieId ? 'movie' : 'episode',
      watched_status: 1,
      rating_key: `${w.movieId ?? w.seriesId}`,
      grandparent_rating_key: `${w.seriesId ?? ''}`,
      guid: `tmdb://${w.movieId ? 900_000 + w.movieId : 700_000 + w.seriesId!}`,
    })),
  );
  return reply({ data: rows, recordsFiltered: rows.length });
};

const plex: Handler = (path) => {
  const box = (content: object) => ({ MediaContainer: content });
  if (path === '/identity') return box({ version: '1.0.0-demo' });
  if (path === '/library/sections') return box({ Directory: [{ key: '1', type: 'movie' }, { key: '2', type: 'show' }] });
  const section = /^\/library\/sections\/([12])\/all$/.exec(path)?.[1];
  if (!section) return undefined;
  const items = PLEX_RATINGS.filter((r) => (section === '1' ? r.movieId : r.seriesId)).map((r) => ({
    userRating: r.rating,
    Guid: [{ id: `tmdb://${r.movieId ? 900_000 + r.movieId : 700_000 + r.seriesId!}` }],
  }));
  return box({ Metadata: items, totalSize: items.length });
};

/** The name behind a TMDB number of the demo, wherever it is held. */
const titleOf = (tmdbId: number): { title: string; year: number } => {
  const known =
    tmdbId >= 900_000 && tmdbId < 950_000
      ? [...MOVIES, ...WANTED_MOVIES].find((m) => m.id === tmdbId - 900_000)
      : [...SERIES, ...WANTED_SERIES].find((s) => s.id === tmdbId - 700_000);
  return known ?? { title: MISSING[tmdbId]!, year: 2019 + (tmdbId % 6) };
};

const tmdb: Handler = (path, query) => {
  const image = /^\/t\/p\/w154\/([A-Za-z0-9_-]+)\.png$/.exec(path)?.[1];
  if (image) return poster(image);
  if (path === '/3/configuration') return { images: { base_url: 'https://image.tmdb.org/t/p/' } };
  if (path === '/3/watch/providers/movie') return { results: [] };
  const movies = path === '/3/discover/movie';
  if (!movies && path !== '/3/discover/tv') return undefined;
  const network = DEMO_NETWORKS.find((n) => (movies ? query.get('with_watch_providers') === String(n.provider) : query.get('with_networks') === n.tv.join('|')));
  const results = (network ? (movies ? network.movies : network.series) : []).map((id) => {
    const { title, year } = titleOf(id);
    const date = `${year}-03-01`;
    return {
      id,
      ...(movies ? { title, release_date: date } : { name: title, first_air_date: date }),
      poster_path: `/demo-${id}.png`,
      popularity: 20 + (id % 70),
      vote_average: 6 + (id % 30) / 10,
      vote_count: 200 + (id % 900),
    };
  });
  return { results, total_pages: 1 };
};

const HANDLERS: Record<ServiceName, Handler> = { radarr, sonarr, qbittorrent, prowlarr, tautulli, plex, tmdb };

/**
 * Keeps the demo's server on this machine: covers come from the TMDB stand-in, and any other outside address is refused.
 * Returns what puts `fetch` back.
 */
export function keepFetchLocal(urls: Record<ServiceName, string>): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === 'image.tmdb.org') return real(`${urls.tmdb}${url.pathname}`, init);
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return Promise.reject(new Error('The demo makes no outside request.'));
    return real(input, init);
  };
  return () => {
    globalThis.fetch = real;
  };
}

function answer(service: ServiceName, req: IncomingMessage, res: ServerResponse): void {
  const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    const image = Buffer.isBuffer(body);
    const text = typeof body === 'string';
    res.writeHead(status, { 'Content-Type': image ? 'image/png' : text ? 'text/plain' : 'application/json', ...headers });
    res.end(image || text ? body : JSON.stringify(body));
  };
  const url = new URL(req.url ?? '/', 'http://demo');
  // Signing in to qBittorrent is the one POST that changes nothing.
  if (service === 'qbittorrent' && req.method === 'POST' && url.pathname === '/api/v2/auth/login') return send(200, 'Ok.', { 'Set-Cookie': 'SID=demo; HttpOnly; path=/' });
  if (req.method !== 'GET') return send(405, { message: 'Demo: this service is simulated and changes nothing.' });
  const body = HANDLERS[service](url.pathname, url.searchParams);
  return body === undefined ? send(404, { message: 'Not Found' }) : send(200, body);
}

/** Starts the stand-ins on 127.0.0.1. A port of 0 picks a free one. */
export async function startFakeServices(ports: Record<ServiceName, number>): Promise<FakeServices> {
  const servers: Server[] = [];
  const urls = {} as Record<ServiceName, string>;
  for (const service of Object.keys(HANDLERS) as ServiceName[]) {
    const server = createServer((req, res) => answer(service, req, res));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(ports[service], '127.0.0.1', resolve);
    });
    const address = server.address();
    urls[service] = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : ports[service]}`;
    servers.push(server);
  }
  return {
    urls,
    close: async () => {
      await Promise.all(servers.map((s) => new Promise<void>((resolve) => (s.closeAllConnections(), s.close(() => resolve())))));
    },
  };
}
