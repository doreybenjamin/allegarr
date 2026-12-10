import type { CleanupTorrentView } from '../../shared/types.js';
import { formatBytes, plural } from '../format.js';
import { cn } from '@/lib/utils.js';

/** The four slots of the bar: films and series in their two hues, then the same two paler. */
const SLOT_FILL = ['fill-kind-film', 'fill-kind-series', 'fill-[color-mix(in_srgb,var(--kind-film)_45%,var(--track))]', 'fill-[color-mix(in_srgb,var(--kind-series)_45%,var(--track))]'];
const SLOT_SWATCH = ['before:bg-kind-film', 'before:bg-kind-series', 'before:bg-[color-mix(in_srgb,var(--kind-film)_45%,var(--track))]', 'before:bg-[color-mix(in_srgb,var(--kind-series)_45%,var(--track))]'];

const SLOTS = 4;

export interface CategoryShare {
  name: string;
  bytes: number;
  count: number;
  slot: number;
}

/** The weight of the torrents to clean, by category, the heaviest first. Beyond the colours there are, the lightest share one "Autres" part. */
export function categoryShares(torrents: CleanupTorrentView[]): CategoryShare[] {
  const byName = new Map<string, { bytes: number; count: number }>();
  for (const t of torrents) {
    const key = t.category.trim() === '' ? 'No category' : t.category;
    const entry = byName.get(key) ?? { bytes: 0, count: 0 };
    entry.bytes += t.sizeBytes;
    entry.count += 1;
    byName.set(key, entry);
  }
  const sorted = [...byName].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.bytes - a.bytes);
  const head = sorted.slice(0, sorted.length > SLOTS ? SLOTS - 1 : SLOTS);
  const rest = sorted.slice(head.length);
  const shares = head.map((s, slot) => ({ ...s, slot }));
  if (rest.length > 0) shares.push({ name: 'Autres', bytes: rest.reduce((n, s) => n + s.bytes, 0), count: rest.reduce((n, s) => n + s.count, 0), slot: SLOTS - 1 });
  return shares;
}

/** What is waiting in qBittorrent as one bar split by category, with the total in front. Drawn in SVG because the CSP forbids inline styles. */
export function CategoryBar({ torrents }: { torrents: CleanupTorrentView[] }) {
  const shares = categoryShares(torrents);
  const total = shares.reduce((n, s) => n + s.bytes, 0);
  if (total === 0) return null;
  let x = 0;
  return (
    <div className="border-b border-line px-4 py-3">
      <svg
        className="block h-3 w-full rounded-xs stroke-none"
        viewBox="0 0 100 10"
        preserveAspectRatio="none"
        role="img"
        aria-label={`Weight to clean by category: ${shares.map((s) => `${s.name} ${formatBytes(s.bytes)}`).join(', ')}`}
        focusable="false"
      >
        {shares.map((s) => {
          const width = (s.bytes / total) * 100;
          const rect = <rect key={s.name} className={SLOT_FILL[s.slot]} x={x} y="0" width={width} height="10" />;
          x += width;
          return rect;
        })}
      </svg>
      <ul className="mt-2 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs text-muted-foreground">
        {shares.map((s) => (
          <li key={s.name} className={cn('relative pl-3 before:absolute before:top-[0.4em] before:left-0 before:size-[7px] before:rounded-[1px] before:content-[""]', SLOT_SWATCH[s.slot])}>
            <b className="font-semibold text-foreground">{s.name}</b> {`${formatBytes(s.bytes)}, ${plural(s.count, 'torrent', 'torrents')}`}
          </li>
        ))}
      </ul>
    </div>
  );
}
