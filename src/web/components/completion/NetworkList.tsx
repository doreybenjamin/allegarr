import { useState } from 'react';
import type { CompletionNetworkView } from '../../../shared/types.js';
import { formatBytes, formatPercent, plural } from '../../format.js';
import { ChevronRightIcon, FilmIcon, SeriesIcon } from '../icons.js';
import { Link } from '../Link.js';
import { Meter } from '@/components/ui/meter.js';
import { cn } from '@/lib/utils.js';

/** The columns of the table, once its panel is wide enough: network, completion, films and series, held, to download, left, chevron. */
const COLUMNS = '@5xl:grid-cols-[minmax(10rem,1fr)_minmax(9rem,1fr)_minmax(9rem,1fr)_minmax(6rem,0.6fr)_minmax(14rem,1.5fr)_minmax(9rem,1fr)_1rem] @5xl:items-center';

const percentOf = (n: CompletionNetworkView) => {
  const total = n.movies.total + n.series.total;
  return total === 0 ? 0 : Math.floor(((n.movies.held + n.series.held) / total) * 100);
};

/** The name of a column, shown above its cells only while the rows are cards: in the table the header row says it. */
const CellLabel = ({ children }: { children: string }) => <span className="block text-hint text-text-dim @5xl:hidden">{children}</span>;

/** One kind of title of the network: its icon in the colour of its kind, a bar, and how many the library holds. */
function Kind({ kind, held, total }: { kind: 'film' | 'series'; held: number; total: number }) {
  const Icon = kind === 'film' ? FilmIcon : SeriesIcon;
  const label = kind === 'film' ? 'Movies' : 'Series';
  return (
    <span className="grid grid-cols-[auto_minmax(2rem,1fr)_auto] items-center gap-x-2">
      <span className="flex items-center">
        <Icon className={cn('size-3.5', kind === 'film' ? 'text-kind-film' : 'text-kind-series')} />
        <span className="sr-only">{label}</span>
      </span>
      <Meter tone={kind} min={0} max={Math.max(total, 1)} value={held} aria-label={`${label} from this network already in the library`} />
      <span className="min-w-14 text-right text-xs text-muted-foreground tabular-nums">{`${held}/${total}`}</span>
    </span>
  );
}

/** What the titles added from this network would download, and the copy that seeds beside it for a while. */
function Needed({ network }: { network: CompletionNetworkView }) {
  const queued = network.movies.queued + network.series.queued;
  const note = (text: string) => <span className="block text-hint text-muted-foreground">{text}</span>;
  const rest = (
    <>
      {network.unpricedTitles > 0 && note(`${plural(network.unpricedTitles, 'title', 'titles')} with no release`)}
      {network.airingTitles > 0 && note(`${plural(network.airingTitles, 'series', 'series')} airing, not estimated`)}
      {network.pendingTitles > 0 && note(`${plural(network.pendingTitles, 'title', 'titles')} to estimate`)}
    </>
  );
  if (network.estimatedTitles === 0 && network.estimatedBytes === 0) {
    return (
      <>
        <span className="block text-muted-foreground">{queued > 0 ? `${plural(queued, 'title added', 'titles added')} with no file` : 'Nothing estimated'}</span>
        {rest}
      </>
    );
  }
  return (
    <>
      <span className="block font-semibold tabular-nums">
        <span className="sr-only">You would need </span>
        {formatBytes(network.estimatedBytes)}
      </span>
      {note(`for ${plural(network.estimatedTitles, 'estimated title', 'estimated titles')}`)}
      {network.seedBytes > 0 && note(`+ ${formatBytes(network.seedBytes)} of copy seeding for ${plural(network.seedDays, 'day', 'days')}`)}
      {rest}
    </>
  );
}

/** One of the two moments of the free room, its figure at the end of the line. */
function Room({ label, left }: { label: string; left: number }) {
  return (
    <span className="flex flex-wrap items-baseline justify-between gap-x-2">
      <span className="text-hint whitespace-nowrap text-muted-foreground">{label}</span>{' '}
      <span className={cn('font-semibold whitespace-nowrap tabular-nums', left < 0 && 'text-bad')}>{left < 0 ? `short ${formatBytes(-left)}` : formatBytes(left)}</span>
    </span>
  );
}

/**
 * What would be left of the free room once everything added from this network is downloaded: while the torrents seed beside the
 * library copies, then once they are gone. This network alone, not the others.
 */
function Left({ network, freeBytes }: { network: CompletionNetworkView; freeBytes: number | null }) {
  if (freeBytes === null || network.estimatedBytes <= 0) {
    return (
      <span className="text-text-dim @max-5xl:hidden" aria-hidden="true">
        —
      </span>
    );
  }
  const needed = network.estimatedBytes + network.seedBytes;
  const left = freeBytes - needed;
  const meter = <Meter tone={left < 0 ? 'bad' : 'muted'} min={0} max={Math.max(freeBytes, 1)} value={Math.min(needed, freeBytes)} aria-label={`Share of free space ${network.name} would use`} />;
  if (network.seedBytes > 0) {
    return (
      <span className="flex flex-col gap-1">
        <Room label="While seeding" left={left} />
        {meter}
        <Room label="After seeding" left={freeBytes - network.estimatedBytes} />
      </span>
    );
  }
  return (
    <span className="flex flex-col gap-1">
      <span className={cn('font-semibold tabular-nums', left < 0 ? 'text-bad' : '')}>
        <span className="sr-only">{left < 0 ? 'You would be short ' : 'You would have left '}</span>
        {formatBytes(Math.abs(left))}
      </span>
      {meter}
      <span className={cn('text-hint', left < 0 ? 'text-bad' : 'text-muted-foreground')}>{left < 0 ? 'short on disk' : 'would stay free'}</span>
    </span>
  );
}

/** The network's logo, read through this server; its initial without one. The name sits next to it, so neither is read out. */
function NetworkMark({ network }: { network: CompletionNetworkView }) {
  const [broken, setBroken] = useState(false);
  if (!network.logo || broken) {
    return (
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-sm font-semibold text-accent group-hover:bg-panel-raised">
        {network.name.charAt(0)}
      </span>
    );
  }
  return <img src={`/api/sonder/poster?path=${encodeURIComponent(network.logo)}`} alt="" width={32} height={32} decoding="async" onError={() => setBroken(true)} className="size-8 shrink-0 rounded-md bg-muted object-cover" />;
}

/** One followed network. The whole row is the way to the page where its titles are chosen. */
function NetworkRow({ network, freeBytes }: { network: CompletionNetworkView; freeBytes: number | null }) {
  const total = network.movies.total + network.series.total;
  const held = network.movies.held + network.series.held;
  return (
    <Link
      to="/completion/selection"
      search={`reseau=${encodeURIComponent(network.id)}`}
      className={cn(
        'group grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-3 text-left text-foreground no-underline outline-none transition-colors hover:bg-row-hover focus-visible:outline-offset-[-2px]',
        COLUMNS,
      )}
    >
      <span className="col-span-full flex items-center gap-3 @5xl:col-span-1">
        <NetworkMark network={network} />
        <span className="min-w-0 flex-1 text-sm font-semibold [overflow-wrap:anywhere]">{network.name}</span>
        <ChevronRightIcon className="text-muted-foreground @5xl:hidden" />
      </span>
      {network.error ? (
        <span className="col-span-full text-bad @5xl:col-start-2 @5xl:col-end-7">{network.error}</span>
      ) : (
        <>
          <span className="col-span-full flex items-center gap-3 @5xl:col-span-1">
            <span className="w-13 shrink-0 text-lg font-semibold tracking-[-0.02em] tabular-nums">{formatPercent(percentOf(network))}</span>
            <Meter tone="ok" className="h-2 [&::-webkit-meter-bar]:h-2" min={0} max={Math.max(total, 1)} value={held} aria-label={`Completion of ${network.name}`} />
          </span>
          <span className="col-span-full flex flex-col gap-1 @5xl:col-span-1">
            <Kind kind="film" held={network.movies.held} total={network.movies.total} />
            <Kind kind="series" held={network.series.held} total={network.series.total} />
          </span>
          <span className="block">
            <CellLabel>In the library</CellLabel>
            <span className="font-medium tabular-nums">
              {formatBytes(network.movies.heldBytes + network.series.heldBytes)}
              <span className="sr-only"> in your library</span>
            </span>
          </span>
          <span className="block">
            <CellLabel>To download</CellLabel>
            <Needed network={network} />
          </span>
          <span className={cn('block', (freeBytes === null || network.estimatedBytes <= 0) && '@max-5xl:hidden')}>
            <CellLabel>Free space after</CellLabel>
            <Left network={network} freeBytes={freeBytes} />
          </span>
        </>
      )}
      <ChevronRightIcon className="hidden text-muted-foreground transition-transform group-hover:text-accent motion-safe:group-hover:translate-x-0.5 @5xl:col-start-7 @5xl:block" />
    </Link>
  );
}

/** The followed networks as a table to compare them: cards of the same facts when the page is narrow. */
export function NetworkList({ networks, freeBytes }: { networks: CompletionNetworkView[]; freeBytes: number | null }) {
  return (
    <section className="@container overflow-hidden rounded-lg border border-line bg-panel" aria-label="Followed networks">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-3">
        <h2>Followed networks</h2>
        <p className="text-hint text-muted-foreground">Open a network to choose titles that are missing.</p>
      </div>
      <div aria-hidden="true" className={cn('hidden gap-x-4 border-b border-line bg-panel-head px-4 py-2 text-xs font-semibold text-muted-foreground @5xl:grid', COLUMNS)}>
        <span>Network</span>
        <span>Completion</span>
        <span>Movies and series</span>
        <span>In the library</span>
        <span>To download</span>
        <span>Free space after</span>
      </div>
      <ul className="m-0 list-none p-0">
        {networks.map((n) => (
          <li key={n.id} className="border-b border-row-line last:border-b-0">
            <NetworkRow network={n} freeBytes={freeBytes} />
          </li>
        ))}
      </ul>
    </section>
  );
}