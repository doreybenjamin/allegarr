// Closed list. TV uses a TMDB network id; films use watch-provider ids, read for one country.
// The two numbers are not interchangeable: TMDB does not file films under a network.

export interface Network {
  id: string;
  name: string;
  /** TMDB network ids that stand for the service; several are read as one (`a|b`). */
  tvNetworkIds: number[];
  /** Several when TMDB numbers the service differently from one country or period to another. A number absent from a country lists nothing there. */
  movieProviderIds: number[];
}

const NETWORKS: Network[] = [
  { id: 'apple-tv', name: 'Apple TV+', tvNetworkIds: [2552], movieProviderIds: [350] },
  { id: 'disney-plus', name: 'Disney+', tvNetworkIds: [2739], movieProviderIds: [337] },
  // HBO (49) and HBO Max (3186) are two TMDB networks of one service. 384 is the older number of its watch provider.
  { id: 'hbo-max', name: 'HBO Max', tvNetworkIds: [49, 3186], movieProviderIds: [1899, 384] },
  { id: 'netflix', name: 'Netflix', tvNetworkIds: [213], movieProviderIds: [8] },
  { id: 'paramount-plus', name: 'Paramount+', tvNetworkIds: [4330], movieProviderIds: [531, 2303, 2616] },
  { id: 'prime-video', name: 'Prime Video', tvNetworkIds: [1024], movieProviderIds: [9, 119] },
];

/** Sorted by name, the order the screen shows. */
export const networks = (): Network[] => [...NETWORKS].sort((a, b) => a.name.localeCompare(b.name, 'en'));

export const networkById = (id: string): Network | undefined => NETWORKS.find((n) => n.id === id);
