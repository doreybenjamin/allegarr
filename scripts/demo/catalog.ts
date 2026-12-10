// The demo library. Every title, release, indexer and account is invented. Sizes are in GB.

export const GB = 1024 ** 3;

export const INDEXERS = [
  { id: 1, name: 'Atelier', privacy: 'private' },
  { id: 2, name: 'Harbor', privacy: 'private' },
  { id: 3, name: 'North', privacy: 'semiPrivate' },
  { id: 4, name: 'Lantern', privacy: 'public' },
] as const;

export type Quality = 'Bluray-2160p' | 'WEB-2160p' | 'Bluray-1080p' | 'WEB-1080p';
export const resolutionOf = (quality: Quality): number => (quality.endsWith('2160p') ? 2160 : 1080);

/** A lighter release the indexers offer: its size, and how its score compares with the current file. */
export interface Offer {
  size: number;
  quality: Quality;
  /** Added to the score of the current file. */
  delta?: number;
  indexer: (typeof INDEXERS)[number]['id'];
  seeders: number;
  freeleech?: boolean;
}

export interface Movie {
  id: number;
  title: string;
  year: number;
  size: number;
  quality: Quality;
  score: number;
  offers: Offer[];
}

const movie = (id: number, title: string, year: number, size: number, quality: Quality, score: number, offers: Offer[] = []): Movie => ({ id, title, year, size, quality, score, offers });
const offer = (size: number, quality: Quality, indexer: Offer['indexer'], seeders: number, extra: Partial<Offer> = {}): Offer => ({ size, quality, indexer, seeders, ...extra });

export const MOVIES: Movie[] = [
  movie(1, 'Tides of Iron', 2021, 78.4, 'Bluray-2160p', 200, [offer(24.6, 'Bluray-2160p', 1, 64), offer(19.8, 'WEB-2160p', 2, 41, { freeleech: true }), offer(31.7, 'Bluray-2160p', 4, 230)]),
  movie(2, 'Shadows over Lisbon', 1991, 61.2, 'Bluray-2160p', 150, [offer(21.5, 'WEB-2160p', 3, 23)]),
  movie(3, 'The Last Lighthouse', 2018, 54.9, 'Bluray-2160p', 150, [offer(18.2, 'WEB-2160p', 1, 88), offer(26.7, 'Bluray-2160p', 3, 12)]),
  movie(4, 'The Sand Road', 2009, 38.6, 'Bluray-1080p', 100, [offer(11.4, 'Bluray-1080p', 2, 35)]),
  movie(5, 'Sleepless in Orsay', 2016, 31.8, 'Bluray-1080p', 150, [offer(9.7, 'WEB-1080p', 1, 52, { freeleech: true })]),
  movie(6, 'Ashes of Almería', 2023, 47.3, 'WEB-2160p', 200, [offer(17.9, 'WEB-2160p', 2, 140), offer(15.2, 'WEB-2160p', 4, 310, { delta: -50 })]),
  movie(7, 'The Long Winter', 1987, 29.5, 'Bluray-1080p', 100, [offer(10.1, 'Bluray-1080p', 3, 8)]),
  movie(8, 'Seven Moons over Tangier', 2012, 42.0, 'Bluray-2160p', 100, [offer(16.3, 'WEB-2160p', 1, 27)]),
  movie(9, 'The Blind Cartographer', 2020, 68.7, 'Bluray-2160p', 200, [offer(22.9, 'Bluray-2160p', 3, 46)]),
  movie(10, 'A Season in Valparaíso', 2004, 14.2, 'Bluray-1080p', 100),
  movie(11, 'Northern Passage', 2019, 58.1, 'Bluray-2160p', 150, [offer(20.4, 'WEB-2160p', 2, 71)]),
  movie(12, 'Under the Arches', 1974, 26.4, 'Bluray-1080p', 100, [offer(8.9, 'Bluray-1080p', 1, 19)]),
  movie(13, 'Charts of the Open Sea', 2024, 59.6, 'WEB-2160p', 150, [offer(21.8, 'WEB-2160p', 3, 33, { delta: -25 })]),
  movie(14, 'The Glass Orchard', 2022, 9.8, 'WEB-1080p', 150),
  movie(15, 'Midnight at Harrow Pier', 2015, 12.6, 'Bluray-1080p', 100),
  movie(16, 'Paper Kingdoms', 2017, 34.7, 'Bluray-1080p', 150, [offer(12.8, 'Bluray-1080p', 2, 57)]),
  movie(17, 'The Salt Archive', 2025, 19.4, 'WEB-2160p', 200),
  movie(18, 'Copper Valley', 1998, 8.3, 'WEB-1080p', 100),
  movie(19, 'Letters from the Ninth Floor', 2013, 11.9, 'Bluray-1080p', 150),
  movie(20, 'A Quiet Meridian', 2020, 16.1, 'WEB-2160p', 150),
  movie(21, 'The Wolves of Varenne', 2006, 36.2, 'Bluray-1080p', 100, [offer(13.1, 'Bluray-1080p', 3, 14)]),
  movie(22, 'Harbor Lights', 2023, 10.7, 'WEB-1080p', 150),
];

/** A series: every season holds `episodes` files of the same quality and score. */
export interface Series {
  id: number;
  title: string;
  year: number;
  seasons: { number: number; episodes: number; size: number; offers: Offer[] }[];
  quality: Quality;
  score: number;
}

export const SERIES: Series[] = [
  {
    id: 1,
    title: 'The Cartographers',
    year: 2019,
    quality: 'Bluray-1080p',
    score: 150,
    seasons: [
      { number: 1, episodes: 8, size: 71.3, offers: [offer(28.4, 'Bluray-1080p', 1, 29), offer(23.6, 'WEB-1080p', 4, 95)] },
      { number: 2, episodes: 8, size: 66.8, offers: [offer(27.1, 'Bluray-1080p', 1, 22)] },
    ],
  },
  { id: 2, title: 'Lowwater', year: 2021, quality: 'WEB-2160p', score: 150, seasons: [{ number: 1, episodes: 6, size: 58.9, offers: [offer(24.2, 'WEB-2160p', 2, 61, { freeleech: true })] }] },
  {
    id: 3,
    title: 'Station Seventeen',
    year: 2016,
    quality: 'Bluray-1080p',
    score: 100,
    seasons: [
      { number: 1, episodes: 10, size: 82.5, offers: [offer(33.0, 'WEB-1080p', 3, 18)] },
      { number: 2, episodes: 10, size: 24.1, offers: [] },
    ],
  },
  { id: 4, title: 'Orchard Street', year: 2024, quality: 'WEB-1080p', score: 150, seasons: [{ number: 1, episodes: 8, size: 17.6, offers: [] }] },
];
