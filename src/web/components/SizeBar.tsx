import type { Service } from '../../shared/types.js';
import { cn } from '@/lib/utils.js';

interface SizeBarProps {
  /** The file as it is. */
  before: number;
  /** The file it would become. */
  after: number;
  service: Service;
  /** The size that fills the bar. Choices of one title share it, so that their bars compare. Defaults to the larger of the two. */
  scale?: number | undefined;
  className?: string | undefined;
}

/**
 * What a file keeps and what it gives back, on one scale: the new size in the colour of its kind, the gain in the gain colour, and
 * any extra weight in the warning colour. Drawn in SVG because the CSP forbids a width in a style attribute; the words beside it say the same.
 */
export function SizeBar({ before, after, service, scale, className }: SizeBarProps) {
  const full = Math.max(scale ?? 0, before, after);
  if (before <= 0 || full <= 0) return null;
  const now = (before / full) * 100;
  const next = (after / full) * 100;
  const kept = Math.min(now, next);
  return (
    <svg className={cn('block h-2.5 w-full overflow-hidden rounded-xs bg-track stroke-none', className)} viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <rect data-part="kept" data-service={service} className={service === 'sonarr' ? 'fill-kind-series' : 'fill-kind-film'} x="0" y="0" width={kept} height="8" />
      {next < now && <rect data-part="gain" className="fill-ok-fill" x={next} y="0" width={now - next} height="8" />}
      {next > now && <rect data-part="extra" className="fill-warn-fill" x={now} y="0" width={next - now} height="8" />}
    </svg>
  );
}
