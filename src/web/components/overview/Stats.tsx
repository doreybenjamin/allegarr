import { memo } from 'react';
import type { DiskSpaceResponse, OverviewResponse } from '../../../shared/types.js';
import { requestActivityTab } from '../../activity.js';
import { bytesParts, formatBytes, formatPercent, plural } from '../../format.js';
import { ChevronRightIcon } from '../icons.js';
import { Link } from '../Link.js';
import { Button } from '@/components/ui/button.js';
import { Meter } from '@/components/ui/meter.js';
import { cn } from '@/lib/utils.js';

/** A weight as a figure and its unit. The lead figure is larger and tighter; a gain takes the gain colour. */
export function Size({ bytes, lead = false, gain = false }: { bytes: number; lead?: boolean; gain?: boolean }) {
  const { value, unit } = bytesParts(bytes);
  return (
    <span
      className={cn(
        'text-[1.75rem] leading-[1.15] font-medium tracking-[-0.01em]',
        lead && 'text-5xl leading-none font-semibold tracking-[-0.04em] max-narrow:text-[2.5rem]',
        gain && 'text-role-gain',
      )}
    >
      {value}
      <small className="text-[0.6em] font-normal tracking-normal text-muted-foreground"> {unit}</small>
    </span>
  );
}

export const STAT = 'flex min-w-0 flex-col items-start gap-1 border-l border-line px-5 py-4 first:border-l-0 max-compact:nth-2:border-l-0 max-narrow:border-l-0 max-narrow:p-3 max-narrow:not-first:border-t';
export const STAT_LABEL = 'text-xs font-semibold tracking-normal text-foreground';
export const STAT_DETAIL = 'text-xs text-muted-foreground';
export const LEGEND = 'relative pl-3 before:absolute before:top-[0.45em] before:left-0 before:size-[7px] before:rounded-[1px] before:content-[""]';

/** The library as one bar, films then series. Drawn in SVG because the CSP forbids a width in a style attribute; the words beside it say the same. */
function SplitBar({ films, series }: { films: number; series: number }) {
  const total = films + series;
  const filmsWidth = (films / total) * 100;
  return (
    <svg className="mt-2 mb-1 block h-2 w-full overflow-hidden rounded-xs bg-track stroke-none" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <rect data-kind="film" className="fill-kind-film" x="0" y="0" width={filmsWidth} height="10" />
      <rect data-kind="series" className="fill-kind-series" x={filmsWidth} y="0" width={100 - filmsWidth} height="10" />
    </svg>
  );
}

/** A share of the library with one decimal when it is small, so that 4,6 % does not read as 5 %. */
const share = (part: number, total: number): string => formatPercent(total === 0 ? 0 : part >= total / 10 ? Math.round((part * 100) / total) : Math.round((part * 1000) / total) / 10);

/**
 * The summary: the space that can be recovered leads, with the way in to the replacements, then what already was and what the
 * library weighs. One bordered strip, not three cards. `disk` is what qBittorrent says is free; the cell exists only once
 * qBittorrent is connected, and says so when it could not be read.
 */
export const Stats = memo(function Stats({ data, disk }: { data: OverviewResponse; disk?: DiskSpaceResponse | null | undefined }) {
  const shownDisk = disk && (disk.status === 'ok' || disk.status === 'error') ? disk : null;
  const { films, series } = data.library;
  const total = films.bytes + series.bytes;
  const detail = (bytes: number, count: number, one: string, many: string) => {
    const { value, unit } = bytesParts(bytes);
    return `${value} ${unit}, ${plural(count, one, many)}, ${share(bytes, total)} of the size`;
  };
  return (
    <section
      className="mb-3 grid grid-cols-[minmax(0,1.7fr)_repeat(auto-fit,minmax(12rem,1fr))] rounded-lg border border-line bg-panel max-compact:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]"
      aria-label="Library summary"
    >
      <div data-slot="stat" className={cn(STAT, 'bg-[color-mix(in_srgb,var(--ok-fill)_7%,var(--panel))] max-compact:col-span-full max-compact:border-b max-compact:border-line')}>
        <span className={STAT_LABEL}>Space to save</span>
        <div className="flex flex-col items-stretch gap-2 self-stretch">
          <Size lead bytes={data.recoverableBytes} />
          {data.candidatesCount > 0 && (
            <Button asChild>
              <Link to="/remplacements">
                {`View ${plural(data.candidatesCount, 'replacement', 'replacements')}`}
              </Link>
            </Button>
          )}
        </div>
        {total > 0 && data.recoverableBytes > 0 && (
          <Meter tone="ok" className="mt-2 mb-1 h-2 [&::-webkit-meter-bar]:h-2" aria-label="Share of library to save" min={0} max={total} value={Math.min(data.recoverableBytes, total)} />
        )}
        <span className={STAT_DETAIL}>
          {plural(data.candidatesCount, 'title with a replacement', 'titles with a replacement')}
          {total > 0 && data.recoverableBytes > 0 ? `, ${share(data.recoverableBytes, total)} of the library` : ''}
        </span>
      </div>
      {/* What already came back is a gain like the others: it takes their colour once there is something to show. */}
      <div data-slot="stat" data-tone={data.gained.bytes > 0 ? 'gain' : undefined} className={STAT}>
        <span className={STAT_LABEL}>Space already saved</span>
        <Size bytes={data.gained.bytes} gain={data.gained.bytes > 0} />
        {data.gained.count === 0 ? (
          <span className={STAT_DETAIL}>No successful replacements yet</span>
        ) : (
          <>
            <span className={STAT_DETAIL}>{plural(data.gained.count, 'successful replacement', 'successful replacements')}</span>
            <Button
              asChild
              variant="secondary"
              className="mt-2 justify-between self-stretch border-transparent bg-role-gain-strong font-semibold text-role-gain-ink hover:not-disabled:bg-role-gain-strong hover:not-disabled:brightness-[1.08]"
            >
              <Link to="/activite" onClick={() => requestActivityTab('remplacements', 'replaced')}>
                View history
                <ChevronRightIcon className="size-3.5" />
              </Link>
            </Button>
          </>
        )}
      </div>
      <div data-slot="stat" className={STAT}>
        <span className={STAT_LABEL}>Library</span>
        <Size bytes={total} />
        {total > 0 && <SplitBar films={films.bytes} series={series.bytes} />}
        <span className={cn(STAT_DETAIL, LEGEND, 'before:bg-kind-film')}>{`Movies: ${detail(films.bytes, films.count, 'movie', 'movies')}`}</span>
        <span className={cn(STAT_DETAIL, LEGEND, 'before:bg-kind-series')}>{`Series: ${detail(series.bytes, series.count, 'series', 'series')}`}</span>
      </div>
      {shownDisk && (
        <div data-slot="stat" className={STAT}>
          <span className={STAT_LABEL}>Free space</span>
          {shownDisk.freeBytes !== null ? (
            <>
              <Size bytes={shownDisk.freeBytes} />
              <span className={STAT_DETAIL}>On the download disk, according to qBittorrent</span>
              {data.recoverableBytes > 0 && <span className={STAT_DETAIL}>{`${formatBytes(shownDisk.freeBytes + data.recoverableBytes)} after all suggested replacements`}</span>}
            </>
          ) : (
            <span className={cn(STAT_DETAIL, 'text-bad')}>{`qBittorrent did not respond: ${shownDisk.error ?? 'could not read'}.`}</span>
          )}
        </div>
      )}
    </section>
  );
});
