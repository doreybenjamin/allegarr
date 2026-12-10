import type { CompletionNetworkView, DiskSpaceResponse } from '../../../shared/types.js';
import { formatBytes, formatPercent, plural } from '../../format.js';
import { Size, STAT, STAT_DETAIL, STAT_LABEL, LEGEND } from '../overview/Stats.js';
import { Meter } from '@/components/ui/meter.js';
import { cn } from '@/lib/utils.js';

const sum = (networks: CompletionNetworkView[], pick: (n: CompletionNetworkView) => number) => networks.reduce((total, n) => total + pick(n), 0);

const room = (left: number) => (left < 0 ? `you would be short ${formatBytes(-left)}` : `${formatBytes(left)} free`);

/**
 * The followed networks added up, as one bordered strip like the overview's: how complete they are, what they weigh in the library,
 * what finishing them would weigh, and, once qBittorrent says how much room there is, what would be left.
 */
export function Summary({ networks, disk }: { networks: CompletionNetworkView[]; disk: DiskSpaceResponse | null }) {
  const ok = networks.filter((n) => !n.error);
  const total = sum(ok, (n) => n.movies.total + n.series.total);
  const held = sum(ok, (n) => n.movies.held + n.series.held);
  const percent = total === 0 ? 0 : Math.floor((held / total) * 100);
  const heldBytes = sum(ok, (n) => n.movies.heldBytes + n.series.heldBytes);
  const estimatedBytes = sum(ok, (n) => n.estimatedBytes);
  const seedBytes = sum(ok, (n) => n.seedBytes);
  const neededBytes = estimatedBytes + seedBytes;
  const estimatedTitles = sum(ok, (n) => n.estimatedTitles);
  const pendingTitles = sum(ok, (n) => n.pendingTitles);
  const unpricedTitles = sum(ok, (n) => n.unpricedTitles);
  const seedDays = Math.max(0, ...ok.map((n) => n.seedDays));
  const shownDisk = disk && (disk.status === 'ok' || disk.status === 'error') ? disk : null;
  const left = shownDisk?.freeBytes != null ? shownDisk.freeBytes - neededBytes : null;
  return (
    <section
      className="grid grid-cols-[minmax(0,1.4fr)_repeat(auto-fit,minmax(12rem,1fr))] rounded-lg border border-line bg-panel max-compact:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] max-narrow:grid-cols-2"
      aria-label="Completion summary"
    >
      <div data-slot="stat" className={cn(STAT, 'bg-[color-mix(in_srgb,var(--ok-fill)_7%,var(--panel))] max-compact:col-span-full max-compact:border-b max-compact:border-line')}>
        <span className={STAT_LABEL}>Followed networks completion</span>
        <span className="text-5xl leading-none font-semibold tracking-[-0.04em] max-narrow:text-[2.5rem]">{formatPercent(percent)}</span>
        <Meter tone="ok" className="mt-2 mb-1 h-2 [&::-webkit-meter-bar]:h-2" aria-label="Followed networks completion" min={0} max={Math.max(total, 1)} value={held} />
        <span className={cn(STAT_DETAIL, LEGEND, 'before:bg-kind-film')}>{`Movies: ${sum(ok, (n) => n.movies.held)} of ${sum(ok, (n) => n.movies.total)}`}</span>
        <span className={cn(STAT_DETAIL, LEGEND, 'before:bg-kind-series')}>{`Series: ${sum(ok, (n) => n.series.held)} of ${sum(ok, (n) => n.series.total)}`}</span>
      </div>
      <div data-slot="stat" className={STAT}>
        <span className={STAT_LABEL}>In your library</span>
        <Size bytes={heldBytes} />
        <span className={STAT_DETAIL}>{`${plural(held, 'title', 'titles')} from ${plural(ok.length, 'followed network', 'followed networks')}`}</span>
      </div>
      <div data-slot="stat" className={cn(STAT, 'max-narrow:border-l')}>
        <span className={STAT_LABEL}>To complete</span>
        <Size bytes={estimatedBytes} />
        <span className={STAT_DETAIL}>
          {estimatedTitles > 0 ? `${formatBytes(estimatedBytes)} estimated for ${plural(estimatedTitles, 'title', 'titles')}` : 'No titles added and estimated'}
        </span>
        {seedBytes > 0 && <span className={STAT_DETAIL}>{`+ ${formatBytes(seedBytes)} of copy seeding for ${plural(seedDays, 'day', 'days')}`}</span>}
        {unpricedTitles > 0 && <span className={STAT_DETAIL}>{`${plural(unpricedTitles, 'title', 'titles')} with no release`}</span>}
        {pendingTitles > 0 && <span className={STAT_DETAIL}>{`${plural(pendingTitles, 'title', 'titles')} to estimate`}</span>}
      </div>
      {shownDisk && (
        <div data-slot="stat" className={cn(STAT, 'max-narrow:col-span-full')}>
          <span className={STAT_LABEL}>Free space</span>
          {shownDisk.freeBytes !== null ? (
            <>
              <Size bytes={shownDisk.freeBytes} />
              {estimatedBytes > 0 && (
                <Meter
                  tone={left !== null && left < 0 ? 'bad' : 'muted'}
                  className="mt-2 mb-1 h-2 [&::-webkit-meter-bar]:h-2"
                  aria-label="Share of free space the estimates would use"
                  min={0}
                  max={Math.max(shownDisk.freeBytes, 1)}
                  value={Math.min(neededBytes, shownDisk.freeBytes)}
                />
              )}
              <span className={STAT_DETAIL}>On the download disk, per qBittorrent</span>
              {left !== null && estimatedBytes > 0 && seedBytes === 0 && (
                <span className={cn(STAT_DETAIL, left < 0 && 'text-bad')}>{left < 0 ? `You would be short ${formatBytes(-left)} to download everything` : `${formatBytes(left)} left once everything is downloaded`}</span>
              )}
              {left !== null && estimatedBytes > 0 && seedBytes > 0 && (
                <>
                  <span className={cn(STAT_DETAIL, left < 0 && 'text-bad')}>{`While seeding: ${room(left)}`}</span>
                  <span className={cn(STAT_DETAIL, shownDisk.freeBytes - estimatedBytes < 0 && 'text-bad')}>{`After seeding: ${room(shownDisk.freeBytes - estimatedBytes)}`}</span>
                </>
              )}
            </>
          ) : (
            <span className={cn(STAT_DETAIL, 'text-bad')}>{`qBittorrent did not respond: ${shownDisk.error ?? 'could not read'}.`}</span>
          )}
        </div>
      )}
    </section>
  );
}