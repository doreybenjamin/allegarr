import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { CandidateChoiceView, CandidatesResponse, CandidateTitleView, IndexerRatioView, Service } from '../../shared/types.js';
import { ActionNotice } from '../components/ActionNotice.js';
import { Await } from '../components/Await.js';
import { Checkbox } from '../components/Checkbox.js';
import { CandidateTable } from '../components/CandidateTable.js';
import { ChevronDownIcon, FiltersIcon, SearchIcon } from '../components/icons.js';
import { ConnectionBanner } from '../components/overview/Connections.js';
import { PageHeading } from '../components/PageHeading.js';
import { ReplacementsTabs } from '../components/ReplacementsTabs.js';
import { Tabs } from '../components/Tabs.js';
import { formatNumber, formatTrackerRatio, plural } from '../format.js';
import { ANNOUNCED_SHORT, isActive, useActionNotice, useReplace, useReplacements, type ReplaceOptions } from '../replacements.js';
import { useDebounced } from '../useDebounced.js';
import { usePolled } from '../usePolled.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { Input } from '@/components/ui/input.js';
import { AlertText } from '@/components/ui/alert.js';
import { Card } from '@/components/ui/card.js';
import { Empty, EmptyTitle } from '@/components/ui/empty.js';
import { Label } from '@/components/ui/label.js';
import { NativeSelect } from '@/components/ui/native-select.js';
import { pageLead } from '@/lib/classes.js';
import { cn } from '@/lib/utils.js';

const PAGE_SIZE = 25;

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'radarr', label: 'Movies' },
  { id: 'sonarr', label: 'Series' },
] as const;

type Filter = 'all' | Service;

const SORTS = [
  { id: 'gain', label: 'Gain, largest first' },
  { id: 'size', label: 'Current size, heaviest first' },
  { id: 'title', label: 'Title, A to Z' },
] as const;
type Sort = (typeof SORTS)[number]['id'];

const MIN_GAINS = [0, 10, 25, 50, 100] as const;

/** An on/off filter is a switch in a box of the height of the selects, on their baseline, with the same outline. */
const FILTER_SWITCH =
  'm-0 min-h-9 grid-cols-[auto_auto] gap-x-2.5 self-end rounded-md border border-input px-3 hover:border-muted-foreground ' +
  'has-[[data-slot=switch]:focus-visible]:outline-2 has-[[data-slot=switch]:focus-visible]:outline-offset-2 has-[[data-slot=switch]:focus-visible]:outline-accent [&_[data-slot=switch]:focus-visible]:outline-none ' +
  '[&_label]:cursor-pointer [&_label]:text-body [&_label]:font-medium max-narrow:col-span-full max-narrow:min-h-11 max-narrow:grid-cols-[auto_auto]';

/** The title a link from the overview asked for (`?q=`), so that its choices are the first thing on the page. */
const requestedSearch = (): string => new URLSearchParams(window.location.search).get('q')?.slice(0, 100) ?? '';

/** What the filter says of the ratio of the tracker it is on: the figure the user entered, or that none was. */
function ratioText(indexer: string, ratio: IndexerRatioView | null): string {
  if (!ratio) return `No ratio entered for ${indexer}. You can enter it in Settings, Trackers.`;
  return `Your ratio on ${ratio.indexer}: ${formatTrackerRatio(ratio.ratio)} (minimum ${formatTrackerRatio(ratio.minRatio)})${ratio.stale ? ', to verify: your entry is old' : ''}.`;
}

export function Replacements() {
  const [filter, setFilter] = useState<Filter>('all');
  const [offset, setOffset] = useState(0);
  const [typed, setTyped] = useState(requestedSearch);
  const [sort, setSort] = useState<Sort>('gain');
  const [minGain, setMinGain] = useState<number>(0);
  const [hideLower, setHideLower] = useState(false);
  const [qualityMax, setQualityMax] = useState(false);
  const [freeleech, setFreeleech] = useState(false);
  const [indexer, setIndexer] = useState('');
  const [moreFilters, setMoreFilters] = useState(false);
  const searchId = useId();
  const sortId = useId();
  const minGainId = useId();
  const indexerId = useId();
  const filtersId = useId();
  const query = useDebounced(typed.trim());
  const listHead = useRef<HTMLHeadingElement>(null);

  // A new search starts again from the first page.
  useEffect(() => setOffset(0), [query, sort, minGain, hideLower, qualityMax, freeleech, indexer]);

  const path = `/api/candidates?limit=${PAGE_SIZE}&offset=${offset}${filter === 'all' ? '' : `&service=${filter}`}${query ? `&q=${encodeURIComponent(query)}` : ''}${sort === 'gain' ? '' : `&sort=${sort}`}${minGain ? `&minGain=${minGain}` : ''}${hideLower ? '&hideLower=1' : ''}${qualityMax ? '&qualityMax=1' : ''}${freeleech ? '&freeleech=1' : ''}${indexer ? `&indexer=${encodeURIComponent(indexer)}` : ''}`;
  // What the closed panel still has to say: how many of its filters narrow the list.
  const activeFilters = [indexer !== '', minGain > 0, hideLower, qualityMax, freeleech].filter(Boolean).length;
  const narrowed = query !== '' || minGain > 0 || hideLower || qualityMax || freeleech || indexer !== '';
  const list = usePolled<CandidatesResponse>(path);
  const listData = list.state.status === 'ready' ? list.state.data : null;
  const refreshList = list.refresh;
  const replacements = useReplacements(refreshList);
  const refreshReplacements = replacements.refresh;
  const actionNotice = useActionNotice();
  const { status, problem, replace, clearProblem } = useReplace(
    list.reads,
    () => {
      refreshList();
      refreshReplacements();
    },
    actionNotice,
  );
  const onReplace = useCallback((title: CandidateTitleView, choice: CandidateChoiceView, options: ReplaceOptions) => void replace(title, choice, options), [replace]);
  const onRescanned = useCallback(() => {
    clearProblem();
    refreshList();
  }, [clearProblem, refreshList]);
  const running = replacements.state.status === 'ready' ? replacements.state.data.filter(isActive) : [];

  // The last rows of the last page can go away: come back to a page that exists.
  useEffect(() => {
    if (listData && listData.titles.length === 0 && offset > 0) setOffset(Math.max(0, Math.floor((listData.total - 1) / PAGE_SIZE)) * PAGE_SIZE);
  }, [listData, offset]);

  function goTo(next: number) {
    setOffset(next);
    clearProblem();
    listHead.current?.focus();
    listHead.current?.scrollIntoView?.({ block: 'start' });
  }

  const orphanProblem = problem && !listData?.titles.some((t) => t.key === problem.titleKey) ? problem : null;

  return (
    <>
      <PageHeading ref={actionNotice.head}>Replacements</PageHeading>
      <p className={pageLead}>Replace opens a summary: nothing starts until you confirm, and the old file is only replaced once the new one is received and imported.</p>
      <ReplacementsTabs current="/remplacements" running={running.length} waiting={running.some((r) => r.state === 'needs_confirmation')} />
      <ConnectionBanner />
      <ActionNotice notice={actionNotice.notice} />
      <Card variant="block" className="max-w-none" aria-label="Possible replacements" ref={listHead} tabIndex={-1}>
        <div className="mb-4 grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 gap-y-2 [grid-template-areas:'search_sort_more'] max-narrow:mb-4 max-narrow:grid-cols-[minmax(0,1fr)] max-narrow:gap-y-4 max-narrow:[grid-template-areas:'search'_'sort'_'more']">
          <div className="m-0 flex max-w-[40rem] flex-col gap-1.5 [grid-area:search] max-narrow:max-w-none">
            <Label className="sr-only" htmlFor={searchId}>
              Search for a title
            </Label>
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-[15px] -translate-y-1/2 text-text-dim" />
              <Input className="h-8 border-line-strong pl-[34px] max-narrow:text-base" id={searchId} type="search" value={typed} maxLength={100} autoComplete="off" placeholder="Search for a movie or series" onChange={(e) => setTyped(e.target.value)} />
            </div>
          </div>
          <div className="mb-0 flex flex-row items-center gap-2 [grid-area:sort]">
            <Label htmlFor={sortId} className="font-medium whitespace-nowrap text-muted-foreground">Sort by</Label>
            <NativeSelect id={sortId} className="h-8 border-line-strong" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              {SORTS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <Button
            variant="secondary"
            className="[grid-area:more] max-narrow:w-full"
            aria-expanded={moreFilters}
            aria-controls={filtersId}
            onClick={() => setMoreFilters((open) => !open)}
          >
            <FiltersIcon className="size-4" />
            <span>More filters</span>
            {activeFilters > 0 && (
              <Badge variant="on" data-slot="filters-count">
                <span aria-hidden="true">{activeFilters}</span>
                <span className="sr-only">{plural(activeFilters, 'active filter', 'active filters')}</span>
              </Badge>
            )}
            <ChevronDownIcon className={cn('size-4 transition-transform', moreFilters && 'rotate-180')} />
          </Button>
        </div>
        {moreFilters && (
        <div id={filtersId} data-slot="more-filters" className="mb-3 flex flex-wrap items-end gap-x-4 gap-y-3 border-t border-row-line pt-3 max-narrow:mb-4 max-narrow:grid max-narrow:grid-cols-2 max-narrow:gap-3">
            <div className="m-0 flex flex-col gap-1.5 max-narrow:min-w-0">
              <Label htmlFor={indexerId}>Indexer</Label>
              <NativeSelect id={indexerId} className="max-narrow:w-full" value={indexer} onChange={(e) => setIndexer(e.target.value)}>
                <option value="">All</option>
                {/* The one chosen stays listed while it has no choice left, so that the filter can be undone. */}
                {[...new Set([...(listData?.indexers ?? []), ...(indexer ? [indexer] : [])])].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </NativeSelect>
              {indexer && listData && <p className="m-0 max-w-[16rem] text-hint text-muted-foreground" data-slot="indexer-ratio">{ratioText(indexer, listData.indexerRatio)}</p>}
            </div>
            <div className="m-0 flex flex-col gap-1.5 max-narrow:min-w-0">
              <Label htmlFor={minGainId}>Gain minimum</Label>
              <NativeSelect id={minGainId} className="max-narrow:w-full" value={minGain} onChange={(e) => setMinGain(Number(e.target.value))}>
                {MIN_GAINS.map((g) => (
                  <option key={g} value={g}>
                    {g === 0 ? 'All' : `At least ${formatNumber(g)} GB`}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <Checkbox className={FILTER_SWITCH} switch label="Hide lower scores" checked={hideLower} onCheckedChange={(checked) => setHideLower(checked)} />
            <Checkbox className={FILTER_SWITCH} switch label="Max quality only" checked={qualityMax} onCheckedChange={(checked) => setQualityMax(checked)} />
            <Checkbox className={FILTER_SWITCH} switch label="Freeleech only" checked={freeleech} onCheckedChange={(checked) => setFreeleech(checked)} />
          </div>
        )}
        <Tabs
          label="Filter by service"
          tabs={FILTERS}
          value={filter}
          onChange={(id) => {
            setFilter(id);
            setOffset(0);
            clearProblem();
          }}
        >
          {orphanProblem && (
            <AlertText variant="error" className="mb-3" role="alert">
              {`${orphanProblem.title} : ${orphanProblem.message}`}
            </AlertText>
          )}
          <Await load={list}>
            {(data) =>
              data.total === 0 ? (
                narrowed ? (
                  <Empty>
                    <EmptyTitle>No matching titles</EmptyTitle>
                    <p>{query ? `Nothing contains “${query}” among titles with a suggested replacement, with these filters.` : 'No titles match these filters. Relax them to see more.'}</p>
                  </Empty>
                ) : (
                  <Empty>
                    <EmptyTitle>No suggested replacements</EmptyTitle>
                    <p>The scan runs at night in small batches. A title appears here as soon as a clearly lighter release matches your rules in Radarr or Sonarr.</p>
                  </Empty>
                )
              ) : (
                <>
                  {narrowed && (
                    <p className="m-0 text-hint text-muted-foreground" role="status">
                      {plural(data.total, 'title found', 'titles found')}
                      {indexer && !moreFilters && data.indexerRatio && ` · ${ratioText(indexer, data.indexerRatio)}`}
                    </p>
                  )}
                  <CandidateTable
                    titles={data.titles}
                    trackerFilter={indexer !== ''}
                    status={status}
                    problem={problem}
                    onReplace={onReplace}
                    onRescanned={onRescanned}
                  />
                  <p className="mt-3 max-w-none text-hint text-text-dim">{ANNOUNCED_SHORT}</p>
                  <nav className="mt-4 flex flex-wrap items-center justify-end gap-2" aria-label="Replacements pages">
                    <span className="mr-auto text-body text-muted-foreground">{`${formatNumber(offset + 1)}–${formatNumber(Math.min(offset + PAGE_SIZE, data.total))} of ${formatNumber(data.total)}`}</span>
                    <Button variant="secondary" size="sm" type="button" disabled={offset === 0} onClick={() => goTo(Math.max(0, offset - PAGE_SIZE))}>
                      Previous
                    </Button>
                    <Button variant="secondary" size="sm" type="button" disabled={offset + PAGE_SIZE >= data.total} onClick={() => goTo(offset + PAGE_SIZE)}>
                      Next
                    </Button>
                  </nav>
                </>
              )
            }
          </Await>
        </Tabs>
      </Card>
    </>
  );
}
