/** An indexer is compared by its whole name, as Radarr and Sonarr give it, ignoring case and the spaces around it. */
export const indexerId = (name: string): string => name.trim().toLowerCase();

export function isExcludedIndexer(indexer: string, excluded: readonly string[] = []): boolean {
  if (excluded.length === 0) return false;
  const id = indexerId(indexer);
  return excluded.some((name) => indexerId(name) === id);
}
