import type { ReactNode } from 'react';
import type { CandidatesResponse, CandidateTitleView, Service } from '../../../shared/types.js';
import { formatBytes, formatGain, formatNumber, plural } from '../../format.js';
import { usePolled } from '../../usePolled.js';
import { Await } from '../Await.js';
import { ChevronRightIcon, WarnIcon } from '../icons.js';
import { FileTile } from '../FileTile.js';
import { Link } from '../Link.js';
import { SizeBar } from '../SizeBar.js';
import { Button } from '@/components/ui/button.js';
import { BlockHeader, Card } from '@/components/ui/card.js';
import { hint } from '@/lib/classes.js';
import { cn } from '@/lib/utils.js';

/** Enough of each category that the heavier series cannot hide every film. */
const PER_SERVICE = 3;
/** The colour of each kind: its header band and its swatch. Films and series take a blue and a violet that never mean a state. */
const BAND = {
  radarr: 'bg-[color-mix(in_srgb,var(--kind-film)_16%,var(--panel))]',
  sonarr: 'bg-[color-mix(in_srgb,var(--kind-series)_18%,var(--panel))]',
} as const;
const SWATCH = { radarr: 'before:bg-kind-film', sonarr: 'before:bg-kind-series' } as const;

const KIND_WORD = {
  radarr: ['movie', 'movies'],
  sonarr: ['series', 'series'],
} as const;

/**
 * A glance: the title, what the file becomes, and the gain. The release, the scores, the quality and the indexer are compared on
 * Remplacements; only a lower score is worth saying here, since it is a reason not to go.
 */
function Row({ title }: { title: CandidateTitleView }) {
  const best = title.choices[0]!;
  return (
    <tr className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-t border-row-line px-4 py-3">
      <td className="col-start-1 row-start-1 flex min-w-0 items-center gap-2" data-label="Title">
        <FileTile service={title.service} large />
        <span className="flex min-w-0 flex-col items-start gap-1">
          <span data-slot="title-name" className="text-lead font-semibold tracking-[-0.01em] [overflow-wrap:break-word]">{title.title}</span>
          {best.lowerScore && (
            <span className="mt-[3px] flex w-fit items-center gap-1 rounded-sm border border-bad-line bg-bad-wash px-1.5 py-px text-xs font-medium text-bad-text">
              <WarnIcon className="size-[11px]" />
              Lower score
            </span>
          )}
        </span>
      </td>
      <td className="col-start-1 row-start-2 min-w-0 text-left whitespace-nowrap text-muted-foreground" data-label="Taille">
        <SizeBar before={title.sizeBytes} after={best.sizeBytes} service={title.service} />
        <span className="mt-[5px] flex gap-1 text-xs">
          {formatBytes(title.sizeBytes)} <span className="text-text-dim" aria-hidden="true">→</span>
          <span className="sr-only"> replaced by </span> {formatBytes(best.sizeBytes)}
        </span>
      </td>
      <td data-tone={best.gainBytes > 0 ? 'gain' : undefined} className={cn('col-start-2 row-start-1 text-right text-[1.125rem] font-[650] tracking-[-0.01em] whitespace-nowrap', best.gainBytes > 0 && 'text-ok')} data-label="Gain">
        {formatGain(best.gainBytes)}
      </td>
      <td className="col-start-2 row-start-2 text-right whitespace-nowrap">
        <Button asChild variant="secondary" size="sm">
          <Link
            to="/remplacements"
            search={`q=${encodeURIComponent(title.title)}`}
            aria-label={`View ${plural(title.choices.length, 'choice', 'choices')} for ${title.title}`}
          >
            {plural(title.choices.length, 'choice', 'choices')}
            <ChevronRightIcon className="size-3.5 text-text-dim" />
          </Link>
        </Button>
      </td>
    </tr>
  );
}

const savesSpace = (title: CandidateTitleView): boolean => (title.choices[0]?.gainBytes ?? 0) > 0;

function Group({ service, load }: { service: Service; load: ReturnType<typeof usePolled<CandidatesResponse>> }) {
  const [one, many] = KIND_WORD[service];
  const caption = service === 'sonarr' ? 'Best series, sorted by savings' : 'Best movies, sorted by savings';
  return (
    <Await load={load}>
      {(data) => {
        const listed = data.titles.filter(savesSpace);
        const total = listed.reduce((sum, title) => sum + title.choices[0]!.gainBytes, 0);
        return listed.length === 0 ? (
          <p className={cn(hint, 'col-span-full m-0 px-4 py-3')}>{service === 'radarr' ? 'No movies to suggest for now.' : 'No series to suggest for now.'}</p>
        ) : (
          <>
            {listed.length > 1 && (
              <p className={cn('row-start-1 m-0 flex max-w-none flex-col items-end justify-center gap-0.5 px-4 py-3 text-right text-xs text-muted-foreground', BAND[service])}>
                <b className="text-[1.625rem] leading-none font-[650] tracking-[-0.02em] text-role-gain">{formatGain(total)}</b>
                <span>{`on these ${listed.length} titles`}</span>
              </p>
            )}
            <div className="col-span-full">
              <table className="grid w-full border-collapse text-xs">
                <caption className="sr-only">{caption}</caption>
                <thead className="sr-only">
                  <tr>
                    <th scope="col">Title</th>
                    <th scope="col">Size</th>
                    <th scope="col" aria-sort="descending">
                      Gain
                    </th>
                    <th scope="col">
                      <span className="sr-only">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="grid">
                  {listed.map((title) => (
                    <Row key={title.key} title={title} />
                  ))}
                </tbody>
              </table>
            </div>
            {data.total > listed.length && <p className="col-span-full m-0 max-w-none border-t border-row-line pt-3 pb-3 px-4 text-hint text-text-dim">{`${formatNumber(listed.length)} of ${plural(data.total, one, many)} with a replacement.`}</p>}
          </>
        );
      }}
    </Await>
  );
}

function KindGroup({ service, title, load }: { service: Service; title: string; load: ReturnType<typeof usePolled<CandidatesResponse>> }) {
  return (
    <div data-slot="best-group" data-service={service} className="grid grid-cols-[minmax(0,1fr)_auto] overflow-hidden rounded-lg border border-line bg-panel">
      <h3 className={cn('row-start-1 m-0 flex items-center gap-3 p-4 text-[1.375rem] leading-none font-[650] tracking-[-0.02em] text-foreground before:min-h-3 before:w-3 before:rounded-[2px] before:content-[""]', BAND[service], SWATCH[service])}>
        {title}
      </h3>
      <Group service={service} load={load} />
    </div>
  );
}

/**
 * The titles with the most to gain, films and series apart, read only: nothing here starts anything. A row leads to the
 * Remplacements page, where its choices are compared and a replacement is started on purpose. `readAgainOn` reads the lists again when it changes.
 */
export function BestReplacements({ firstScan, readAgainOn }: { firstScan: ReactNode; readAgainOn: number }) {
  const films = usePolled<CandidatesResponse>(`/api/candidates?limit=${PER_SERVICE}&service=radarr`, () => null, readAgainOn);
  const series = usePolled<CandidatesResponse>(`/api/candidates?limit=${PER_SERVICE}&service=sonarr`, () => null, readAgainOn);
  const ready = (load: ReturnType<typeof usePolled<CandidatesResponse>>) => load.state.status === 'ready' && load.state.data.titles.some(savesSpace);
  const none = films.state.status === 'ready' && series.state.status === 'ready' && !ready(films) && !ready(series);
  return (
    <Card variant="block" className="max-w-none border-0 bg-transparent p-0" aria-labelledby="best-title">
      <BlockHeader>
        <div>
          <h2 id="best-title">Best replacements</h2>
          <p className="mt-0.5 text-body text-muted-foreground">The biggest savings, movies and series separately.</p>
        </div>
        <Button asChild variant="secondary" size="sm">
          <Link to="/remplacements">
            View all
          </Link>
        </Button>
      </BlockHeader>
      {none ? (
        firstScan
      ) : (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,30rem),1fr))] items-start gap-3">
          <KindGroup service="radarr" title="Movies" load={films} />
          <KindGroup service="sonarr" title="Series" load={series} />
        </div>
      )}
    </Card>
  );
}
