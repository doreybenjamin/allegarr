// Completion in the demo: three followed networks, and an invented catalogue for each. Some of its titles are in the library
// (`catalog.ts`), some are in Radarr or Sonarr with no file yet (Allegarr looks for their lightest releases), and the rest
// are missing. Titles and releases are invented; only the names of the networks are the ones Allegarr lists.
import type { Offer, Quality } from './catalog.js';

export interface Wanted {
  id: number;
  title: string;
  year: number;
  offers: Offer[];
}

const offer = (size: number, quality: Quality, indexer: Offer['indexer'], seeders: number, freeleech = false): Offer => ({ size, quality, indexer, seeders, freeleech });

/** Films Radarr holds with no file. Their ids and TMDB numbers sit apart from the library's. */
export const WANTED_MOVIES: Wanted[] = [
  { id: 101, title: 'The Orchid Protocol', year: 2024, offers: [offer(8.4, 'WEB-1080p', 1, 120, true), offer(11.2, 'WEB-1080p', 2, 64), offer(18.9, 'WEB-2160p', 3, 31), offer(52.3, 'Bluray-2160p', 1, 12)] },
  { id: 102, title: 'Saltwater Kings', year: 2022, offers: [offer(7.1, 'WEB-1080p', 4, 210), offer(9.8, 'Bluray-1080p', 2, 45), offer(21.4, 'WEB-2160p', 1, 27)] },
  { id: 103, title: 'A Map of Quiet Rooms', year: 2023, offers: [offer(6.3, 'WEB-1080p', 2, 58), offer(14.7, 'WEB-2160p', 3, 19), offer(33.0, 'Bluray-2160p', 1, 9)] },
  { id: 104, title: 'The Seventh Tide', year: 2021, offers: [offer(9.2, 'Bluray-1080p', 1, 33), offer(16.5, 'WEB-2160p', 2, 72)] },
  { id: 105, title: 'Lanterns at Noon', year: 2025, offers: [offer(5.9, 'WEB-1080p', 3, 88), offer(13.1, 'WEB-2160p', 4, 150), offer(22.8, 'WEB-2160p', 1, 21)] },
];

/** Series Sonarr holds with no file: each season gets its own releases. */
export const WANTED_SERIES: (Omit<Wanted, 'offers'> & { seasons: { number: number; episodes: number; offers: Offer[] }[] })[] = [
  {
    id: 11,
    title: 'The Night Cartel',
    year: 2022,
    seasons: [
      { number: 1, episodes: 8, offers: [offer(19.6, 'WEB-1080p', 1, 52, true), offer(27.3, 'WEB-1080p', 2, 40), offer(61.0, 'WEB-2160p', 3, 11)] },
      { number: 2, episodes: 8, offers: [offer(21.2, 'WEB-1080p', 1, 47), offer(30.8, 'Bluray-1080p', 3, 16)] },
    ],
  },
  { id: 12, title: 'Meridian Court', year: 2024, seasons: [{ number: 1, episodes: 6, offers: [offer(12.4, 'WEB-1080p', 2, 96), offer(38.5, 'WEB-2160p', 1, 23)] }] },
];

export interface DemoNetwork {
  /** Allegarr's id, then the numbers TMDB uses for it. */
  id: string;
  provider: number;
  tv: number[];
  movies: number[];
  series: number[];
}

/** TMDB numbers of the titles nobody has: nothing in Radarr or Sonarr answers to them. */
export const MISSING: Record<number, string> = {
  950001: 'Glasshouse Sonata',
  950002: 'The Paper Admiral',
  950003: 'Winter in Ostrava',
  950004: 'Blue Hour Express',
  950005: 'The Ninth Orchard',
  950006: 'Coral and Ash',
  960001: 'Signal Hill',
  960002: 'The Ferrymen',
  960003: 'Low Orbit',
};

const movie = (id: number) => 900_000 + id;
const series = (id: number) => 700_000 + id;

export const DEMO_NETWORKS: DemoNetwork[] = [
  { id: 'apple-tv', provider: 350, tv: [2552], movies: [...[1, 9, 20].map(movie), ...[101, 103].map(movie), 950001, 950002], series: [series(2), series(11), 960001] },
  { id: 'disney-plus', provider: 337, tv: [2739], movies: [...[4, 16].map(movie), ...[105].map(movie), 950003, 950004], series: [series(4), series(12), 960002] },
  { id: 'netflix', provider: 8, tv: [213], movies: [...[3, 6, 11, 14].map(movie), ...[102, 104].map(movie), 950005, 950006], series: [series(1), series(3), series(11), 960003] },
];

/** Personal ratings out of 10 as Plex holds them. Four and under is what the Library page calls poor. */
export const PLEX_RATINGS: { movieId?: number; seriesId?: number; rating: number }[] = [
  { movieId: 2, rating: 3 },
  { movieId: 5, rating: 4 },
  { movieId: 9, rating: 2 },
  { movieId: 13, rating: 4 },
  { movieId: 16, rating: 3 },
  { movieId: 1, rating: 9 },
  { movieId: 3, rating: 8 },
  { seriesId: 2, rating: 4 },
];
