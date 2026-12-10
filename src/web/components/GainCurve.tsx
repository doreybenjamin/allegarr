import type { ReplacementView } from '../../shared/types.js';
import { formatBytes, plural } from '../format.js';
import { BlockHeader, Card } from '@/components/ui/card.js';

const dayKey = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export interface GainPoint {
  day: string;
  total: number;
}

/** The space recovered so far at the end of each day that saw a replacement succeed, oldest first. */
export function cumulativeGain(list: ReplacementView[]): GainPoint[] {
  const perDay = new Map<string, number>();
  for (const r of list) {
    if (r.state !== 'replaced' || (r.gainBytes ?? 0) <= 0) continue;
    const key = dayKey(new Date(r.updatedAt));
    perDay.set(key, (perDay.get(key) ?? 0) + (r.gainBytes ?? 0));
  }
  let total = 0;
  return [...perDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, bytes]) => ({ day, total: (total += bytes) }));
}

const W = 100;
const H = 30;
const DAY = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' });

/** The recovered space over time, a rising line: what the replacements brought back, day after day. Needs two days to draw anything. */
export function GainCurve({ list }: { list: ReplacementView[] }) {
  const points = cumulativeGain(list);
  if (points.length < 2) return null;
  const last = points[points.length - 1]!;
  const first = new Date(points[0]!.day);
  const span = Math.max(1, (new Date(last.day).getTime() - first.getTime()) / 86_400_000);
  const at = (p: GainPoint) => ((new Date(p.day).getTime() - first.getTime()) / 86_400_000 / span) * W;
  const y = (total: number) => H - (total / last.total) * (H - 2) - 1;
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${at(p).toFixed(2)} ${y(p.total).toFixed(2)}`).join(' ');
  return (
    <Card variant="block" className="max-w-none" aria-labelledby="gain-curve-title">
      <BlockHeader>
        <h2 id="gain-curve-title">Space saved over time</h2>
        <p className="m-0 text-xs text-muted-foreground">{`${formatBytes(last.total)} en ${plural(points.length, 'jour', 'jours')} de remplacement`}</p>
      </BlockHeader>
      <div className="px-4 pt-3 pb-4">
        <svg
          className="block h-24 w-full"
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`Space saved: ${formatBytes(last.total)} au ${DAY.format(new Date(last.day))}, depuis le ${DAY.format(first)}`}
          focusable="false"
        >
          <path className="fill-[color-mix(in_srgb,var(--ok-fill)_18%,transparent)] stroke-none" d={`${line} L${W} ${H} L0 ${H} Z`} />
          <path className="fill-none stroke-ok-fill stroke-2 [stroke-linejoin:round] [vector-effect:non-scaling-stroke]" d={line} />
        </svg>
        <p className="mt-1 flex justify-between text-2xs text-text-dim" aria-hidden="true">
          <span>{DAY.format(first)}</span>
          <span>{DAY.format(new Date(last.day))}</span>
        </p>
      </div>
    </Card>
  );
}
