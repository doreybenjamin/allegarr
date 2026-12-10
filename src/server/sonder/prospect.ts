import type { Candidate, Release } from '../arr/types.js';
import { isExcludedIndexer } from '../selection/excluded-indexers.js';
import { hasExcludedTerm } from '../selection/excluded-terms.js';
import { isIgnorableRejection } from '../selection/rejections.js';

const MAX_CANDIDATES = 3;

export interface ProspectInput {
  unitKind: 'movie' | 'season';
  packsOnly: boolean;
  excludedTerms: string[];
  excludedIndexers: string[];
}

/**
 * The lightest releases for a title that has no file yet. Pure: no network, no database.
 * Same refusals as the library selector, without a gain, a score or a resolution to compare against.
 */
export function selectProspect(releases: Release[], input: ProspectInput): Candidate[] {
  const kept: Release[] = [];
  for (const release of releases) {
    if (!Number.isFinite(release.sizeBytes) || release.sizeBytes <= 0) continue;
    if (!release.rejections.every(isIgnorableRejection)) continue;
    if (hasExcludedTerm(release.title, input.excludedTerms)) continue;
    if (isExcludedIndexer(release.indexer, input.excludedIndexers)) continue;
    if (release.protocol === 'torrent' && (release.seeders ?? 0) <= 0) continue;
    if (input.packsOnly && input.unitKind === 'season' && !release.fullSeason) continue;
    kept.push(release);
  }
  kept.sort((a, b) => a.sizeBytes - b.sizeBytes || b.score - a.score);
  return kept.slice(0, MAX_CANDIDATES).map((release) => ({
    ...release,
    gainBytes: -release.sizeBytes,
    qualityUpgrade: false,
    outOfRange: false,
    scoreDelta: 0,
    lowerScore: false,
    redownloadRisk: false,
  }));
}
