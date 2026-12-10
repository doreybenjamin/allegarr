import { formatNumber } from '../../format.js';

export interface Band {
  label: string;
  min: number;
  max: number;
}

const valid = (b: Band) => Number.isFinite(b.min) && Number.isFinite(b.max) && b.min >= 0 && b.max > b.min;

/** The end of the ruler: the largest bound plus a margin, rounded up to the next ten, and at least ten. */
export const rulerScale = (bounds: number[]): number => Math.max(10, Math.ceil((Math.max(...bounds) * 1.1) / 10) * 10);

/**
 * The weight window of a film as a ruler in gigabytes per hour of film, one band per resolution from its minimum to its maximum, so
 * that the range typed in the fields can be seen and not only read. Drawn in SVG because the CSP forbids inline styles.
 */
export function WeightRuler({ bands }: { bands: Band[] }) {
  const shown = bands.filter(valid);
  if (shown.length === 0) return null;
  const scale = rulerScale(shown.map((b) => b.max));
  const ticks = [0, scale / 2, scale];
  const rowHeight = 14;
  return (
    <figure className="my-3">
      <svg className="block h-14 w-full stroke-none" viewBox={`0 0 100 ${shown.length * rowHeight}`} preserveAspectRatio="none" role="img" aria-label={shown.map((b) => `${b.label}: from ${formatNumber(b.min)} to ${formatNumber(b.max)} GB per hour`).join(' ; ')} focusable="false">
        {shown.map((b, i) => (
          <g key={b.label}>
            <rect data-part="lane" className="fill-track" x="0" y={i * rowHeight} width="100" height={rowHeight - 4} />
            <rect data-part="band" data-label={b.label} className={b.label === '1080p' ? 'fill-kind-series' : 'fill-accent'} x={(b.min / scale) * 100} y={i * rowHeight} width={((b.max - b.min) / scale) * 100} height={rowHeight - 4} />
          </g>
        ))}
      </svg>
      <div className="mt-1 flex justify-between text-2xs text-text-dim tabular-nums" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t}>{formatNumber(t)}</span>
        ))}
      </div>
      <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground [&_b]:font-semibold [&_b]:text-foreground">
        {shown.map((b) => (
          <span key={b.label} data-label={b.label}>
            <b>{b.label}</b> {`${formatNumber(b.min)} – ${formatNumber(b.max)} GB per hour`}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}