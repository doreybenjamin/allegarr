// Closed list. TV uses a TMDB network id; films use a watch-provider id in France.
// The two numbers are not interchangeable: TMDB does not file films under a network.

export interface Network {
  id: string;
  name: string;
  /** TMDB network ids that stand for the service; several are read as one (`a|b`). */
  tvNetworkIds: number[];
  movieProviderId: number;
}

export const WATCH_REGION = 'FR';

const NETWORKS: Network[] = [
  { id: 'apple-tv', name: 'Apple TV+', tvNetworkIds: [2552], movieProviderId: 350 },
  { id: 'disney-plus', name: 'Disney+', tvNetworkIds: [2739], movieProviderId: 337 },
  // HBO (49) and HBO Max (3186) are two TMDB networks of one service; 1899 is its watch provider in France.
  { id: 'hbo-max', name: 'HBO Max', tvNetworkIds: [49, 3186], movieProviderId: 1899 },
  { id: 'netflix', name: 'Netflix', tvNetworkIds: [213], movieProviderId: 8 },
  { id: 'paramount-plus', name: 'Paramount+', tvNetworkIds: [4330], movieProviderId: 531 },
  { id: 'prime-video', name: 'Prime Video', tvNetworkIds: [1024], movieProviderId: 119 },
];

/** Sorted by name, the order the screen shows. */
export const networks = (): Network[] => [...NETWORKS].sort((a, b) => a.name.localeCompare(b.name, 'en'));

export const networkById = (id: string): Network | undefined => NETWORKS.find((n) => n.id === id);
