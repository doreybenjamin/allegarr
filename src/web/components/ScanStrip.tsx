import type { ScanBatchView } from '../../shared/types.js';
import { formatDateTime, formatNumber, plural } from '../format.js';
import { cn } from '@/lib/utils.js';

const LEGEND = 'relative pl-3 before:absolute before:top-[0.4em] before:left-0 before:size-[7px] before:rounded-[1px] before:content-[""]';

const STEP = 14;
const BAR = 10;
const HEIGHT = 48;
const SLOTS = 20;

interface Bar {
  total: number;
  found: number;
  errors: number;
}

/** The height of each passage, newest first as given, scaled to the one that processed the most. A passage that did anything stays at least one unit tall. */
export function barHeights(batches: ScanBatchView[], height: number): Bar[] {
  const most = Math.max(1, ...batches.map((b) => b.processed));
  return batches.map((b) => {
    const total = b.processed === 0 ? 0 : Math.max(1, Math.round((b.processed / most) * height));
    const part = (n: number) => (b.processed === 0 ? 0 : Math.min(total, Math.max(n > 0 ? 1 : 0, Math.round((n / b.processed) * total))));
    return { total, found: part(b.found), errors: part(b.errors) };
  });
}

/**
 * The last passages of the scan as a row of bars, oldest on the left: the height says how many titles it went through, the green
 * part how many had a proposal, a red cap the errors. The night's bars are solid, a manual one is lighter. Drawn in SVG because
 * the CSP forbids inline styles.
 */
export function ScanStrip({ batches }: { batches: ScanBatchView[] }) {
  if (batches.length === 0) return null;
  const ordered = [...batches].reverse();
  const bars = barHeights(ordered, HEIGHT);
  // Always room for a full row, so that a few passages stay small and the newest sits on the right.
  const slots = Math.max(SLOTS, ordered.length);
  const first = slots - ordered.length;
  const width = slots * STEP - (STEP - BAR);
  return (
    <div className="mb-4 rounded-lg border border-line bg-panel px-4 py-3">
      <svg className="block h-auto w-full max-w-160 stroke-none" viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={`${plural(ordered.length, 'recent scan batch', 'recent scan batches')}, oldest to newest`} focusable="false">
        {Array.from({ length: first }, (_, i) => (
          <rect key={`empty-${i}`} data-part="slot" className="fill-track" x={i * STEP} y="0" width={BAR} height={HEIGHT} rx="2" />
        ))}
        {ordered.map((b, i) => {
          const bar = bars[i]!;
          const x = (first + i) * STEP;
          return (
            <g key={b.id}>
              <rect data-part="slot" className="fill-track" x={x} y="0" width={BAR} height={HEIGHT} rx="2" />
              {bar.total > 0 && <rect data-part="run" data-kind={b.kind} className={b.kind === 'manual' ? 'fill-[color-mix(in_srgb,var(--accent)_55%,var(--track))]' : 'fill-accent'} x={x} y={HEIGHT - bar.total} width={BAR} height={bar.total} rx="2" />}
              {bar.found > 0 && <rect data-part="found" className="fill-ok-fill" x={x} y={HEIGHT - bar.found} width={BAR} height={bar.found} rx="2" />}
              {bar.errors > 0 && <rect data-part="errors" className="fill-bad-fill" x={x} y={HEIGHT - bar.total} width={BAR} height={Math.min(bar.errors, 3)} rx="1" />}
              <title>{`${formatDateTime(b.startedAt)}, ${b.kind === 'night' ? 'night batch' : 'manual batch'}: ${plural(b.processed, 'title', 'titles')}, ${formatNumber(b.found)} with a replacement${b.errors > 0 ? `, ${plural(b.errors, 'error', 'errors')}` : ''}`}</title>
            </g>
          );
        })}
      </svg>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-hidden="true">
        <span className={cn(LEGEND, 'before:bg-accent')}>Titles scanned</span>
        <span className={cn(LEGEND, 'before:bg-ok-fill')}>With a replacement</span>
        <span className={cn(LEGEND, 'before:bg-bad-fill')}>Errors</span>
        <span className="ml-auto text-text-dim">{plural(ordered.length, 'recent batch', 'recent batches')}</span>
      </p>
    </div>
  );
}
