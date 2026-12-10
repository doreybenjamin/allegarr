/** In-process hold so a replacement cannot be claimed while Library is removing the same title. */

const movies = new Set<string>();
const series = new Set<number>();

export type LibraryRemoveLock = { kind: 'movie'; id: string; arrId: number } | { kind: 'series'; id: string; arrId: number };

export function beginLibraryRemove(parsed: LibraryRemoveLock): void {
  if (parsed.kind === 'movie') movies.add(parsed.id);
  else series.add(parsed.arrId);
}

export function endLibraryRemove(parsed: LibraryRemoveLock): void {
  if (parsed.kind === 'movie') movies.delete(parsed.id);
  else series.delete(parsed.arrId);
}

export function isLibraryRemoveRunning(titleKey: string, refJson: string | null): boolean {
  if (movies.has(titleKey)) return true;
  if (refJson) {
    try {
      const ref = JSON.parse(refJson) as { seriesId?: unknown };
      if (typeof ref.seriesId === 'number' && series.has(ref.seriesId)) return true;
    } catch {
      // The stored reference is not JSON: the key is enough.
    }
  }
  const m = /^sonarr:(?:season|episode|series):(\d+)/.exec(titleKey);
  return !!m && series.has(Number(m[1]));
}
