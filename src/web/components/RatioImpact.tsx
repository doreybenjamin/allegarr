import type { RatioImpactView } from '../../shared/types.js';
import { formatTrackerRatio } from '../format.js';
import { StatusDot, type DotTone } from './StatusDot.js';

const TONE: Record<RatioImpactView['level'], DotTone> = { comfortable: 'ok', tight: 'paused', below: 'bad' };

/** The margin in words: the dot beside it never says it alone. */
export const ratioLevelText = (impact: RatioImpactView): string =>
  impact.level === 'below' ? `below your minimum of ${formatTrackerRatio(impact.minRatio)}` : impact.level === 'tight' ? 'tight margin' : 'comfortable margin';

/** What a download does to the ratio the user typed: "ratio 1,20 → 1,13", the margin in words, and a note when the entry is old. */
/** The same dot as between the other facts of a line: dim, with the same room on both sides. */
const Dot = () => (
  <span aria-hidden="true" className="mx-[0.45em] text-text-dim">
    ·
  </span>
);

export function RatioImpact({ impact }: { impact: RatioImpactView }) {
  return (
    <span data-slot="ratio-impact" className="inline-flex flex-wrap items-center">
      <StatusDot tone={TONE[impact.level]} className="mr-[0.45em]" />
      <span>{`ratio ${formatTrackerRatio(impact.before)} → ${formatTrackerRatio(impact.after)}`}</span>
      <Dot />
      <span>{ratioLevelText(impact)}</span>
      {impact.stale && (
        <>
          <Dot />
          <span className="text-warn">to verify</span>
        </>
      )}
    </span>
  );
}
