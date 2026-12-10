import type { Candidate, Release, SelectionInput, WeightWindow } from '../arr/types.js';
import { hasExcludedTerm } from './excluded-terms.js';
import { isExcludedIndexer } from './excluded-indexers.js';
import { isIgnorableRejection } from './rejections.js';

const MAX_CANDIDATES = 3;
const LIGHT_TAG = /(?<![a-z0-9])(?:4k|uhd|hd|1080p?|2160p?)[\s._-]?light(?![a-z0-9])/i;

/** The weight window of a film's release, when it applies: films only, a known runtime, and a resolution that has a window. */
function weightWindowOf(release: Release, input: SelectionInput): (WeightWindow & { hours: number }) | null {
  const runtime = input.runtimeMinutes;
  if (input.unitKind !== 'movie' || !input.movieWeightWindow || !runtime || !(runtime > 0)) return null;
  const window = input.movieWeightWindow[release.resolution];
  return window ? { ...window, hours: runtime / 60 } : null;
}

// Pure: no network, no database. Applies the rule of "Selection rule" in the design spec.
export function selectCandidates(releases: Release[], input: SelectionInput): Candidate[] {
  const candidates: Candidate[] = [];
  // Releases that pass everything but the weight window, with how far from it they are: what a film on max quality is shown when nothing fits.
  const near: { release: Release; gainBytes: number; distance: number }[] = [];
  const build = (release: Release, gainBytes: number, qualityUpgrade: boolean, outOfRange: boolean): Candidate => ({
    ...release,
    gainBytes,
    qualityUpgrade,
    outOfRange,
    scoreDelta: release.score - input.currentScoreMin,
    lowerScore: release.score < input.currentScoreMin,
    redownloadRisk: input.profile.upgradeAllowed && release.score < input.profile.cutoffFormatScore,
  });
  for (const release of releases) {
    if (!Number.isFinite(release.sizeBytes) || release.sizeBytes <= 0) continue;
    if (!release.rejections.every(isIgnorableRejection)) continue;
    if (input.currentScoreMin - release.score > input.maxScoreDrop) continue;
    if (hasExcludedTerm(release.title, input.excludedTerms)) continue;
    if (isExcludedIndexer(release.indexer, input.excludedIndexers)) continue;
    // A film that wants a good quality never gets a "light" encode. Only the tags (4KLight, 4K Light, HDLight), never a film named "Light".
    if (input.unitKind === 'movie' && input.movieWeightWindow && LIGHT_TAG.test(release.title)) continue;
    if (release.protocol === 'torrent' && (release.seeders ?? 0) <= 0) continue;
    if (input.packsOnly && input.unitKind === 'season' && !release.fullSeason) continue;
    if (!input.allowLowerResolution) {
      // 0, undefined and NaN all mean unknown: it cannot be proven not lower.
      if (!(release.resolution > 0) || !(input.currentResolution > 0)) continue;
      if (release.resolution < input.currentResolution) continue;
    }
    const gainBytes = input.currentSizeBytes - release.sizeBytes;
    let qualityUpgrade = false;
    const weight = weightWindowOf(release, input);
    if (weight) {
      const perHour = release.sizeBytes / weight.hours;
      const distance = Math.max(weight.minBytesPerHour - perHour, perHour - weight.maxBytesPerHour, 0);
      if (distance > 0) {
        near.push({ release, gainBytes, distance });
        continue;
      }
      if (!(gainBytes >= input.minGainBytes)) {
        // Heavier, or not lighter enough: only worth it when it buys quality, never at a lower resolution.
        const higherResolution = input.currentResolution > 0 && release.resolution > input.currentResolution;
        const currentTooLight = input.currentSizeBytes / weight.hours < weight.minBytesPerHour;
        const notLower = !(release.resolution < input.currentResolution);
        if (!(higherResolution || (currentTooLight && notLower))) continue;
        qualityUpgrade = true;
      }
    } else if (!(gainBytes >= input.minGainBytes)) {
      continue;
    }

    candidates.push(build(release, gainBytes, qualityUpgrade, false));
  }
  if (candidates.length === 0 && near.length > 0) {
    near.sort((a, b) => a.distance - b.distance || b.release.score - a.release.score);
    return near.slice(0, MAX_CANDIDATES).map((n) => build(n.release, n.gainBytes, false, true));
  }
  // A film on max quality gets the heaviest release of its window first, the one that holds the dark scenes best.
  const heavierFirst = input.unitKind === 'movie' && !!input.movieWeightWindow;
  candidates.sort((a, b) => b.score - a.score || (heavierFirst ? b.sizeBytes - a.sizeBytes : a.sizeBytes - b.sizeBytes));
  return candidates.slice(0, MAX_CANDIDATES);
}
