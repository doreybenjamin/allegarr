import { useMemo, useState, type ReactNode } from 'react';
import type { CompletionLibraryTitle, CompletionNetworkView, CompletionResponse, DiskSpaceResponse, SonderAddResult, SonderCatalog, SonderCatalogTitle, SonderChoiceView, SonderItemTags, SonderItemView, SonderOptions, SonderServiceOptions, SonderState } from '../../shared/types.js';
import { api } from '../api.js';
import { Await } from '../components/Await.js';
import { ArrLink } from '../components/completion/ArrLink.js';
import { ConfirmBlock } from '../components/ConfirmBlock.js';
import { ChevronDownIcon, FilmIcon, RescanIcon, SeriesIcon, StarIcon } from '../components/icons.js';
import { RatioImpact, ratioLevelText } from '../components/RatioImpact.js';
import { Role } from '../components/Role.js';
import { NetworkList } from '../components/completion/NetworkList.js';
import { SearchField } from '../components/SearchField.js';
import { StatusDot, type DotTone } from '../components/StatusDot.js';
import { Skeleton } from '@/components/ui/skeleton.js';
import { Summary } from '../components/completion/Summary.js';
import { Link } from '../components/Link.js';
import { Loading } from '../components/Loading.js';
import { PageHeading } from '../components/PageHeading.js';
import { Tabs as KindTabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs.js';
import { formatBytes, formatTrackerRatio, plural } from '../format.js';
import { navigate } from '../router.js';
import { messageOf, useLoad, type Load } from '../useLoad.js';
import { usePolled } from '../usePolled.js';
import { Alert, AlertText } from '@/components/ui/alert.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { Checkbox } from '@/components/ui/checkbox.js';
import { Empty, EmptyTitle } from '@/components/ui/empty.js';
import { Label } from '@/components/ui/label.js';
import { NativeSelect } from '@/components/ui/native-select.js';
import { Progress } from '@/components/ui/progress.js';
import { pageLead, releaseName } from '@/lib/classes.js';
import { cn } from '@/lib/utils.js';

const LEAD = 'What your library holds from each followed network, and the space it would take to complete them. Nothing is downloaded until you click a release.';

const KIND_CHIP = {
  movie: 'border-transparent bg-[color-mix(in_srgb,var(--kind-film)_16%,var(--panel))] text-foreground',
  series: 'border-transparent bg-[color-mix(in_srgb,var(--kind-series)_18%,var(--panel))] text-foreground',
} as const;

/** The bordered panel of this screen: a head, then tools and rows separated by hairlines. */
const PANEL = '@container rounded-lg border border-line bg-panel';
const PANEL_HEAD = 'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-3';

/** How complete the followed networks are, what they weigh, and what a network would still weigh to finish. */
export function Completion() {
  const overview = usePolled<CompletionResponse>('/api/sonder/completion', (data) => (data && data.networks.some((n) => n.pendingTitles > 0) ? 5000 : 30000));
  const state = usePolled<SonderState>('/api/sonder', (data) => (data && data.pendingTitles > 0 ? 5000 : 20000));
  const disk = useLoad<DiskSpaceResponse>('/api/disk');
  const refresh = () => {
    overview.refresh();
    state.refresh();
  };
  return (
    <>
      <PageHeading>Completion</PageHeading>
      <p className={pageLead}>{LEAD}</p>
      <Await load={overview} fallback={<OverviewSkeleton />}>
        {(data) =>
          data.tmdb !== 'ok' ? (
            <TmdbMissing status={data.tmdb} />
          ) : data.networks.length === 0 ? (
            <NoNetwork />
          ) : (
            <Workspace networks={data.networks} state={state} disk={disk.state.status === 'ready' ? disk.state.data : null} refresh={refresh} />
          )
        }
      </Await>
    </>
  );
}

const requestedNetwork = (): string => new URLSearchParams(window.location.search).get('reseau') ?? '';

const SELECTION_LEAD = 'Check titles to add: Allegarr puts them in Radarr or Sonarr without search or monitoring, then estimates their lightest release. Nothing is downloaded until you click a release.';

/** The titles of one followed network, to check. Adding them goes back to Completion, where the estimates build up. */
export function CompletionSelection() {
  const [networkId] = useState(requestedNetwork);
  const overview = useLoad<CompletionResponse>('/api/sonder/completion');
  return (
    <>
      <p className="mb-2">
        <Link to="/completion">← Completion</Link>
      </p>
      <Await load={overview} fallback={<SelectionSkeleton />}>
        {(data) => {
          const network = data.networks.find((n) => n.id === networkId);
          if (data.tmdb !== 'ok') return <TmdbMissing status={data.tmdb} />;
          if (!network) {
            return (
              <Empty>
                <EmptyTitle>This network is not followed</EmptyTitle>
                <p>
                  Pick a network on the <Link to="/completion">Completion page</Link>, or follow one in <Link to="/reglages">Settings</Link>.
                </p>
              </Empty>
            );
          }
          return (
            <>
              <PageHeading>{network.name}</PageHeading>
              <p className={pageLead}>{SELECTION_LEAD}</p>
              <Catalog networkId={network.id} onAdded={() => navigate('/completion')} />
            </>
          );
        }}
      </Await>
    </>
  );
}

/** The shape of the overview while it loads: the strip of figures, then the rows of the networks. */
function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] rounded-lg border border-line bg-panel">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex flex-col gap-2 border-l border-line p-4 first:border-l-0">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-8 w-28" />
            <Skeleton className="h-3 w-32" />
          </div>
        ))}
      </div>
      <div className="rounded-lg border border-line bg-panel">
        <div className="border-b border-line px-4 py-3">
          <Skeleton className="h-3.5 w-32" />
        </div>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex items-center gap-4 border-b border-row-line px-4 py-4 last:border-b-0">
            <Skeleton className="size-8" />
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-2 flex-1" />
            <Skeleton className="h-3.5 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** The shape of rows with a cover, for the lists of titles while they load. */
function RowsSkeleton({ count }: { count: number }) {
  return (
    <div>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex items-center gap-3 border-b border-row-line px-4 py-2 last:border-b-0">
          <Skeleton className="h-12 w-8" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3 w-1/5" />
          </div>
          <Skeleton className="h-7 w-24" />
        </div>
      ))}
    </div>
  );
}

/** The shape of the selection page while it loads: a bar of tools, then rows with a cover. */
function SelectionSkeleton() {
  return (
    <div className="rounded-lg border border-line bg-panel">
      <div className="flex gap-3 border-b border-line px-4 py-3">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="ml-auto h-8 w-64 max-xs:hidden" />
      </div>
      <RowsSkeleton count={6} />
    </div>
  );
}

function TmdbMissing({ status }: { status: 'unconfigured' | 'disabled' }) {
  return (
    <Empty>
      <EmptyTitle>{status === 'disabled' ? 'TMDB is disabled.' : 'TMDB is not connected.'}</EmptyTitle>
      <p>
        Completion reads a network catalog from TMDB. Connect it in <Link to="/reglages">Settings</Link>.
      </p>
    </Empty>
  );
}

function NoNetwork() {
  return (
    <Empty>
      <EmptyTitle>No followed network</EmptyTitle>
      <p>
        Choose networks to follow (Netflix, Apple TV+…) in <Link to="/reglages">Settings</Link>, Completion tab.
      </p>
    </Empty>
  );
}

function Workspace({ networks, state, disk, refresh }: { networks: CompletionNetworkView[]; state: ItemsLoad; disk: DiskSpaceResponse | null; refresh: () => void }) {
  return (
    <div className="flex flex-col gap-3">
      <Summary networks={networks} disk={disk} />
      <NetworkList networks={networks} freeBytes={disk && disk.status === 'ok' ? disk.freeBytes : null} />
      <Items load={state} networks={networks} refresh={refresh} />
    </div>
  );
}

function Catalog({ networkId, onAdded }: { networkId: string; onAdded: () => void }) {
  const path = `/api/sonder/catalog?network=${encodeURIComponent(networkId)}`;
  const catalog = useLoad<SonderCatalog>(path);
  const options = useLoad<SonderOptions>('/api/sonder/options');
  const [refreshing, setRefreshing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // TMDB is asked again, past the few minutes the server keeps its last read. The list on screen stays until the answer comes.
  async function refreshCatalog() {
    setRefreshing(true);
    setProblem(null);
    try {
      catalog.setData(await api<SonderCatalog>(`${path}&fresh=1`));
    } catch (e) {
      setProblem(messageOf(e));
    } finally {
      setRefreshing(false);
    }
  }
  if (catalog.state.status !== 'ready') return <Await load={catalog} fallback={<SelectionSkeleton />}>{() => null}</Await>;
  const titles = catalog.state.data;
  return <Await load={options} fallback={<SelectionSkeleton />}>{(opts) => <Picker catalog={titles} options={opts} onAdded={onAdded} onReload={catalog.refresh} onRefresh={() => void refreshCatalog()} refreshing={refreshing} refreshError={problem} />}</Await>;
}

type Kind = 'movies' | 'series';

/** What is checked on one side: a profile for each title, and the defaults for the next ones. */
interface Side {
  picks: ReadonlyMap<number, number>;
  profile: number;
  root: string;
  /** Tags of the service, put on every title sent to it. */
  tags: readonly number[];
}

const initialSide = (options: SonderServiceOptions | null): Side => ({ picks: new Map(), profile: options?.profiles[0]?.id ?? 0, root: options?.rootFolders[0]?.path ?? '', tags: [] });

type Order = 'title' | 'popularity' | 'rating' | 'newest' | 'oldest';

const ORDERS: { id: Order; label: string }[] = [
  { id: 'title', label: 'Title (A to Z)' },
  { id: 'popularity', label: 'Most popular' },
  { id: 'rating', label: 'Highest rated' },
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
];

/** A copy in the chosen order. The list arrives sorted by title and the sort is stable, so ties stay A to Z. Titles without the figure go last. */
function sortTitles(titles: SonderCatalogTitle[], order: Order): SonderCatalogTitle[] {
  const copy = [...titles];
  if (order === 'popularity') return copy.sort((a, b) => b.popularity - a.popularity);
  // A rating from a handful of votes means little: a title nobody has rated goes last, not first.
  if (order === 'rating') return copy.sort((a, b) => (b.votes > 0 ? b.rating : -1) - (a.votes > 0 ? a.rating : -1));
  if (order === 'newest') return copy.sort((a, b) => (b.year ?? -Infinity) - (a.year ?? -Infinity));
  if (order === 'oldest') return copy.sort((a, b) => (a.year ?? Infinity) - (b.year ?? Infinity));
  return copy;
}

const NO_YEAR = 'none';
const LAST = 'last:';
const decadeOf = (year: number) => Math.floor(year / 10) * 10;
const thisYear = () => new Date().getFullYear();

/** How recent first, then the decades the list covers, newest first, then "No year" if some titles have none. */
function releasesOf(titles: SonderCatalogTitle[]): { id: string; label: string }[] {
  const decades = [...new Set(titles.filter((t) => t.year != null).map((t) => decadeOf(t.year!)))].sort((a, b) => b - a);
  const recent = decades.length === 0 ? [] : [{ id: `${LAST}1`, label: 'This year' }, { id: `${LAST}2`, label: 'Last 2 years' }, { id: `${LAST}5`, label: 'Last 5 years' }];
  const list = [...recent, ...decades.map((d) => ({ id: String(d), label: `${d}s` }))];
  if (titles.some((t) => t.year == null)) list.push({ id: NO_YEAR, label: 'No year' });
  return list;
}

/** "Last N years" counts this one and takes what is announced for later too. */
function releasedIn(title: SonderCatalogTitle, release: string): boolean {
  if (release === 'all') return true;
  if (release === NO_YEAR) return title.year == null;
  if (title.year == null) return false;
  if (release.startsWith(LAST)) return title.year > thisYear() - Number(release.slice(LAST.length));
  return decadeOf(title.year) === Number(release);
}

const RATINGS = [6, 7, 8];
const POPULARITIES = [5, 10, 20, 50];

const formatRating = (rating: number) => rating.toFixed(1);

const titleLabel = (title: { title: string; year: number | null }) => `${title.title}${title.year != null ? ` (${title.year})` : ''}`;

function selectionSummary(movies: number, series: number): string {
  const parts = [movies > 0 ? plural(movies, 'movie', 'movies') : null, series > 0 ? plural(series, 'series', 'series') : null].filter(Boolean);
  return `${parts.join(' and ')} selected`;
}

interface PickerProps {
  catalog: SonderCatalog;
  options: SonderOptions;
  onAdded: () => void;
  /** A quiet read of the same list, to show what was just added as already in the library. */
  onReload: () => void;
  /** Asks TMDB again. */
  onRefresh: () => void;
  refreshing: boolean;
  refreshError: string | null;
}

function Picker({ catalog, options, onAdded, onReload, onRefresh, refreshing, refreshError }: PickerProps) {
  const [kind, setKind] = useState<Kind>('movies');
  const [query, setQuery] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [order, setOrder] = useState<Order>('title');
  const [release, setRelease] = useState('all');
  const [minRating, setMinRating] = useState(0);
  const [minPopularity, setMinPopularity] = useState(0);
  const [movies, setMovies] = useState<Side>(() => initialSide(options.radarr));
  const [series, setSeries] = useState<Side>(() => initialSide(options.sonarr));
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<SonderAddResult | null>(null);

  const sides = {
    movies: { state: movies, set: setMovies, titles: catalog.movies, options: options.radarr, error: options.radarrError, service: 'Radarr', noun: 'movie', nouns: 'movies', heading: 'Movies' },
    series: { state: series, set: setSeries, titles: catalog.series, options: options.sonarr, error: options.sonarrError, service: 'Sonarr', noun: 'series', nouns: 'series', heading: 'Series' },
  } as const;
  const active = sides[kind];
  const count = movies.picks.size + series.picks.size;
  const ready = (['movies', 'series'] as const).every((k) => sides[k].state.picks.size === 0 || (sides[k].state.profile > 0 && sides[k].state.root !== ''));
  const needle = query.trim().toLocaleLowerCase('en');
  const held = active.titles.filter((t) => t.inLibrary).length;
  const releases = useMemo(() => releasesOf(active.titles), [active.titles]);
  // The decade chosen for Movies may not exist in Series: the list then shows everything rather than nothing.
  const activeRelease = releases.some((r) => r.id === release) ? release : 'all';
  const shown = useMemo(
    () =>
      sortTitles(active.titles, order).filter(
        (t) =>
          !(onlyMissing && t.inLibrary) &&
          releasedIn(t, activeRelease) &&
          // A rating nobody voted for says nothing.
          (minRating === 0 || (t.votes > 0 && t.rating >= minRating)) &&
          t.popularity >= minPopularity &&
          (!needle || t.title.toLocaleLowerCase('en').includes(needle)),
      ),
    [active.titles, order, onlyMissing, activeRelease, minRating, minPopularity, needle],
  );
  const clearFilters = () => {
    setQuery('');
    setOnlyMissing(false);
    setRelease('all');
    setMinRating(0);
    setMinPopularity(0);
  };
  const serviceMissing = active.error ?? (active.options ? null : `${active.service} is not connected.`);

  function toggle(title: SonderCatalogTitle, on: boolean) {
    active.set((side) => {
      const picks = new Map(side.picks);
      if (on) picks.set(title.tmdbId, side.profile);
      else picks.delete(title.tmdbId);
      return { ...side, picks };
    });
  }

  function setProfileOf(title: SonderCatalogTitle, profile: number) {
    active.set((side) => ({ ...side, picks: new Map(side.picks).set(title.tmdbId, profile) }));
  }

  async function add() {
    setBusy(true);
    setProblem(null);
    setOutcome(null);
    const bodyOf = (side: Side) => ({
      rootFolder: side.root,
      ...(side.tags.length > 0 ? { tags: [...side.tags] } : {}),
      items: [...side.picks].map(([tmdbId, qualityProfileId]) => ({ tmdbId, qualityProfileId })),
    });
    try {
      const result = await api<SonderAddResult>('/api/sonder/add', {
        method: 'POST',
        body: { networkId: catalog.networkId, ...(movies.picks.size > 0 ? { movies: bodyOf(movies) } : {}), ...(series.picks.size > 0 ? { series: bodyOf(series) } : {}) },
      });
      setConfirming(false);
      if (result.skipped.length === 0) {
        setMovies((side) => ({ ...side, picks: new Map() }));
        setSeries((side) => ({ ...side, picks: new Map() }));
        onAdded();
        return;
      }
      // Some titles were left out: the page stays, with the ones added unchecked and the others still checked, and says why.
      const done = (kind: 'movie' | 'series') => new Set(result.added.filter((a) => a.kind === kind).map((a) => a.tmdbId));
      const without = (side: Side, ids: Set<number>): Side => ({ ...side, picks: new Map([...side.picks].filter(([id]) => !ids.has(id))) });
      setMovies((side) => without(side, done('movie')));
      setSeries((side) => without(side, done('series')));
      setOutcome(result);
      onReload();
    } catch (e) {
      setProblem(messageOf(e));
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  if (catalog.movies.length === 0 && catalog.series.length === 0) {
    return (
      <Empty>
        <EmptyTitle>No title on this network.</EmptyTitle>
        <p>TMDB returned no movies or series.</p>
        <Button type="button" variant="secondary" size="sm" disabled={refreshing} onClick={onRefresh}>
          {refreshing ? 'Refreshing…' : 'Refresh catalog'}
        </Button>
        {refreshError && <AlertText variant="error" role="alert">{refreshError}</AlertText>}
      </Empty>
    );
  }

  const kinds = [
    { id: 'movies', label: `Movies · ${catalog.movies.length}` },
    { id: 'series', label: `Series · ${catalog.series.length}` },
  ] as const;

  return (
    <KindTabs value={kind} onValueChange={(id) => setKind(id as Kind)} className="gap-3">
      <section className={PANEL} aria-label="Network catalog">
        <div className={PANEL_HEAD}>
          <TabsList aria-label="Title type">
            {kinds.map((k) => (
              <TabsTrigger key={k.id} value={k.id}>
                {k.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="flex flex-[1_1_18rem] flex-wrap items-center justify-end gap-2">
            <SearchField className="flex-[1_1_12rem] @3xl:max-w-80" value={query} onChange={setQuery} placeholder="Search for a title" />
            <Button type="button" variant="ghost" size="sm" disabled={refreshing} onClick={onRefresh}>
              <RescanIcon className={cn('size-3.5', refreshing && 'motion-safe:animate-rescan-turn')} />
              {refreshing ? 'Refreshing…' : 'Refresh catalog'}
            </Button>
          </div>
        </div>

        {(catalog.truncated || refreshError || serviceMissing) && (
          <div className="flex flex-col gap-2 border-b border-line px-4 py-3">
            {catalog.truncated && <p className="text-muted-foreground">The list is incomplete: this network has too many titles to read in full.</p>}
            {refreshError && (
              <AlertText variant="error" role="alert">
                {refreshError}
              </AlertText>
            )}
            {serviceMissing && (
              <Alert variant="warn">
                <AlertText>{serviceMissing}</AlertText>
              </Alert>
            )}
          </div>
        )}

        {active.options && <Defaults options={active.options} side={active.state} onChange={active.set} service={active.service} />}

        {active.titles.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line px-4 py-2">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <div className="flex flex-col gap-1">
                <p className="text-hint text-muted-foreground tabular-nums">{`${held} of ${plural(active.titles.length, active.noun, active.nouns)} already in the library`}</p>
                <Progress className="h-1 w-48 max-w-full" max={active.titles.length} value={held} aria-label={`${active.heading} already in the library`} />
              </div>
              {held > 0 && (
                <div className="flex items-center gap-2 max-narrow:min-h-11">
                  <Checkbox id="sonder-manquants" checked={onlyMissing} onCheckedChange={(on) => setOnlyMissing(on === true)} />
                  <Label htmlFor="sonder-manquants" className="font-normal">
                    Only missing ones
                  </Label>
                </div>
              )}
            </div>
            {active.titles.length > 1 && (
              <div className="grid w-full grid-cols-2 gap-2 @3xl:flex @3xl:w-auto @3xl:flex-wrap @3xl:items-center @3xl:gap-x-4">
                <Filter id="sonder-tri" label="Sort by" value={order} onChange={(v) => setOrder(v as Order)}>
                  {ORDERS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </Filter>
                {releases.length > 0 && (
                  <Filter id="sonder-sortie" label="Release" value={activeRelease} onChange={setRelease}>
                    <option value="all">All years</option>
                    {releases.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </Filter>
                )}
                <Filter id="sonder-note" label="TMDB rating" value={String(minRating)} onChange={(v) => setMinRating(Number(v))}>
                  <option value="0">All ratings</option>
                  {RATINGS.map((r) => (
                    <option key={r} value={r}>{`${r} and up`}</option>
                  ))}
                </Filter>
                <Filter id="sonder-popularite" label="Popularity" value={String(minPopularity)} onChange={(v) => setMinPopularity(Number(v))}>
                  <option value="0">All</option>
                  {POPULARITIES.map((n) => (
                    <option key={n} value={n}>{`${n} and up`}</option>
                  ))}
                </Filter>
              </div>
            )}
          </div>
        )}

        <TabsContent value={kind} className="gap-0">
          {active.titles.length === 0 ? (
            <Empty className="m-4 max-w-none">
              <EmptyTitle>{`No ${active.noun} on this network.`}</EmptyTitle>
              <p>TMDB returned none.</p>
            </Empty>
          ) : shown.length === 0 ? (
            <Empty className="m-4 max-w-none">
              <EmptyTitle>No matching title</EmptyTitle>
              <p>Clear the search or filters to see the list again.</p>
              <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            </Empty>
          ) : (
            <>
              <div aria-hidden="true" className={cn('hidden gap-x-3 border-b border-line bg-panel-head px-4 py-2 text-xs font-semibold text-muted-foreground @3xl:grid', TITLE_COLUMNS)}>
                <span className="col-start-3">Title</span>
                <span className="text-right">TMDB rating</span>
                <span className="text-right">Popularity</span>
                <span>Profile or status</span>
              </div>
              <ul className="m-0 list-none p-0">
                {shown.map((title) => (
                  <TitleRow
                    key={title.tmdbId}
                    title={title}
                    kind={kind === 'movies' ? 'movie' : 'series'}
                    profile={active.state.picks.get(title.tmdbId) ?? null}
                    profiles={active.options?.profiles ?? []}
                    disabled={(title.inLibrary && !active.state.picks.has(title.tmdbId)) || !!serviceMissing}
                    onToggle={(on) => toggle(title, on)}
                    onProfile={(id) => setProfileOf(title, id)}
                  />
                ))}
              </ul>
            </>
          )}
        </TabsContent>
      </section>

      {problem && (
        <AlertText variant="error" role="alert">
          {problem}
        </AlertText>
      )}
      {outcome && (
        <Alert variant="warn" role="alert">
          <div className="flex flex-col gap-1">
            <p className="font-medium">{`${plural(outcome.added.length, 'title added', 'titles added')}, ${plural(outcome.skipped.length, 'title not added', 'titles not added')}.`}</p>
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {outcome.skipped.map((s) => (
                <li key={`${s.kind}-${s.tmdbId}`} className="[overflow-wrap:anywhere]">
                  <span className="font-medium">{s.title}</span>
                  {` : ${s.reason}`}
                </li>
              ))}
            </ul>
            <p>
              Titles not added stay checked. <Link to="/completion">View estimates</Link>
            </p>
          </div>
        </Alert>
      )}

      {count > 0 && (
        <div className="sticky bottom-3 z-10 max-h-[70vh] overflow-y-auto rounded-lg border border-accent bg-panel-raised px-4 py-3 [box-shadow:var(--shadow-raised)] max-narrow:bottom-20 max-[32em]:bottom-[calc(7rem+env(safe-area-inset-bottom))]" role="region" aria-label="Selection">
          {confirming ? (
            <ConfirmBlock label="Confirm add" confirmLabel={busy ? 'Adding…' : `Add ${plural(count, 'title', 'titles')}`} busy={busy} onConfirm={() => void add()} onCancel={() => setConfirming(false)} className="mt-0">
              <p>
                {plural(count, 'title will be added', 'titles will be added')} without search or monitoring. Nothing is downloaded.
              </p>
              {(['movies', 'series'] as const).map((k) => (
                <Recap key={k} service={sides[k].service} side={sides[k].state} titles={sides[k].titles} options={sides[k].options} onRemove={(id) => sides[k].set((side) => { const picks = new Map(side.picks); picks.delete(id); return { ...side, picks }; })} />
              ))}
            </ConfirmBlock>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="font-semibold">{selectionSummary(movies.picks.size, series.picks.size)}</p>
              <Button type="button" disabled={!ready || busy} onClick={() => setConfirming(true)}>
                Add selection
              </Button>
            </div>
          )}
        </div>
      )}
    </KindTabs>
  );
}

/** One select of the list's tools: its label above it on a phone, beside it once the panel is wide. */
function Filter({ id, label, value, onChange, children }: { id: string; label: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 @3xl:flex-row @3xl:items-center @3xl:gap-2">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} className="h-8 w-full min-w-0 max-narrow:h-11 @3xl:w-40" value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </NativeSelect>
    </div>
  );
}

/** Where the checked titles go in one service: the profile of the next ones, the folder and the tags. A strip above the list, folded on a phone so that the titles come first. */
function Defaults({ options, side, onChange, service }: { options: SonderServiceOptions; side: Side; onChange: (update: (side: Side) => Side) => void; service: string }) {
  const [open, setOpen] = useState(false);
  const bodyId = `sonder-envoi-${service}`;
  const profileName = options.profiles.find((p) => p.id === side.profile)?.name;
  return (
    <div className="border-b border-line bg-panel-head">
      <button type="button" className="flex min-h-11 w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-4 py-2 text-left text-foreground narrow:hidden" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((value) => !value)}>
        <span className="text-body font-semibold">{`Send to ${service}`}</span>
        <span className="ml-auto min-w-0 truncate text-hint text-muted-foreground">{[profileName, side.root].filter(Boolean).join(' · ')}</span>
        <ChevronDownIcon className={cn('size-4 text-muted-foreground', open && 'rotate-180')} />
      </button>
      <div id={bodyId} className={cn('flex flex-col gap-2 px-4 py-3', !open && 'max-narrow:hidden')}>
        <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
          <div className="flex flex-[0_1_16rem] flex-col gap-1 max-xs:flex-[1_1_100%]">
            <Label htmlFor={`sonder-defaut-${service}`}>Default profile</Label>
            {options.profiles.length === 0 ? (
              <p className="text-muted-foreground">No quality profile.</p>
            ) : (
              <NativeSelect id={`sonder-defaut-${service}`} className="h-8" value={String(side.profile)} onChange={(e) => onChange((s) => ({ ...s, profile: Number(e.target.value) }))}>
                {options.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </div>
          <div className="flex flex-[0_1_20rem] flex-col gap-1 max-xs:flex-[1_1_100%]">
            <Label htmlFor={`sonder-dossier-${service}`}>Root folder</Label>
            {options.rootFolders.length === 0 ? (
              <p className="text-muted-foreground">No root folder.</p>
            ) : (
              <NativeSelect id={`sonder-dossier-${service}`} className="h-8" value={side.root} onChange={(e) => onChange((s) => ({ ...s, root: e.target.value }))}>
                {options.rootFolders.map((folder) => (
                  <option key={folder.path} value={folder.path}>
                    {folder.path}
                  </option>
                ))}
              </NativeSelect>
            )}
          </div>
          {options.tags.length > 0 && (
            <div role="group" aria-label={`Tags for ${service}`} className="flex min-w-0 flex-[1_1_12rem] flex-col gap-1">
              <p className="text-xs font-semibold">Tags</p>
              <div className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2">
                {options.tags.map((tag) => {
                  const id = `sonder-tag-${service}-${tag.id}`;
                  return (
                    <div key={tag.id} className="flex items-center gap-2 max-narrow:min-h-11">
                      <Checkbox
                        id={id}
                        checked={side.tags.includes(tag.id)}
                        onCheckedChange={(on) => onChange((s) => ({ ...s, tags: on === true ? [...s.tags, tag.id] : s.tags.filter((t) => t !== tag.id) }))}
                      />
                      <Label htmlFor={id} className="font-normal [overflow-wrap:anywhere]">
                        {tag.label}
                      </Label>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        <p className="max-w-none text-hint text-muted-foreground">{`Send to ${service}: the profile applies to the next titles you check (each keeps its own), the folder${options.tags.length > 0 ? ' and tags' : ''} for all.`}</p>
      </div>
    </div>
  );
}

/** The columns of the catalogue once its panel is wide enough: box, cover, title, rating, popularity, profile or state. */
const TITLE_COLUMNS = '@3xl:grid-cols-[1.5rem_2rem_minmax(0,1fr)_6rem_6rem_13rem]';

function TitleRow({
  title,
  kind,
  profile,
  profiles,
  disabled,
  onToggle,
  onProfile,
}: {
  title: SonderCatalogTitle;
  kind: 'movie' | 'series';
  profile: number | null;
  profiles: SonderServiceOptions['profiles'];
  disabled: boolean;
  onToggle: (on: boolean) => void;
  onProfile: (id: number) => void;
}) {
  const id = `sonder-titre-${title.tmdbId}`;
  const checked = profile != null;
  return (
    <li
      data-checked={checked}
      className={cn(
        'grid grid-cols-[1.5rem_2rem_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 border-b border-row-line px-4 py-2 [contain-intrinsic-size:auto_4rem] [content-visibility:auto] last:border-b-0 hover:bg-row-hover data-[checked=true]:bg-accent-wash',
        TITLE_COLUMNS,
      )}
    >
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(on) => onToggle(on === true)} className="row-span-3 max-narrow:size-6 @3xl:row-span-1" />
      <div className="row-span-3 @3xl:row-span-1">
        <Cover poster={title.poster} kind={kind} />
      </div>
      <Label htmlFor={id} className={cn('min-w-0 [overflow-wrap:anywhere] max-narrow:flex max-narrow:min-h-11 max-narrow:items-end @3xl:py-1', title.inLibrary ? 'font-normal text-muted-foreground' : 'font-medium')}>
        {titleLabel(title)}
      </Label>
      <div className="col-start-3 flex flex-wrap gap-x-3 text-hint text-muted-foreground tabular-nums @3xl:contents">
        <span className="@3xl:text-right" title={title.votes > 0 ? `TMDB rating out of 10, ${plural(title.votes, 'vote', 'votes')}` : undefined}>
          {title.votes > 0 && (
            <>
              <span className="@3xl:sr-only">Rating </span>
              <span>{formatRating(title.rating)}</span>
            </>
          )}
        </span>
        <span className="@3xl:text-right" title={title.popularity > 0 ? 'TMDB popularity' : undefined}>
          {title.popularity > 0 && (
            <>
              <span className="@3xl:sr-only">Popularity </span>
              <span>{Math.round(title.popularity)}</span>
            </>
          )}
        </span>
      </div>
      <div className="col-start-3 flex min-w-0 flex-wrap items-center gap-2 empty:hidden @3xl:col-start-auto @3xl:empty:flex">
        {title.inLibrary && <Badge>already in the library</Badge>}
        {title.inLibrary && title.arrId != null && <ArrLink kind={kind} arrId={title.arrId} label={titleLabel(title)} className="max-narrow:min-h-11" />}
        {checked && !title.tracked && (
          <NativeSelect aria-label={`Profile for ${titleLabel(title)}`} className="h-8 w-full min-w-0" value={String(profile)} onChange={(e) => onProfile(Number(e.target.value))}>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
        )}
      </div>
    </li>
  );
}

/** How TMDB rates a title, and how much it is talked about. Nothing when TMDB has said neither. */
function Figures({ rating, votes, popularity }: { rating: number; votes: number; popularity: number }) {
  return (
    <>
      {votes > 0 && (
        <span className="inline-flex items-center gap-1" title={`TMDB rating out of 10, ${plural(votes, 'vote', 'votes')}`}>
          <StarIcon className="size-3" />
          <span className="sr-only">Rating </span>
          <span>{formatRating(rating)}</span>
        </span>
      )}
      {popularity > 0 && <span title="TMDB popularity">{`Popularity ${Math.round(popularity)}`}</span>}
    </>
  );
}

/** A cover, asked of this server: the page's policy allows images from nowhere else. Without one, a quiet block keeps the rows aligned. */
function Cover({ poster, kind }: { poster: string | null; kind: 'movie' | 'series' }) {
  const size = 'h-12 w-8';
  const [broken, setBroken] = useState(false);
  if (!poster || broken) {
    const Glyph = kind === 'movie' ? FilmIcon : SeriesIcon;
    return (
      <div aria-hidden="true" className={cn('grid shrink-0 place-items-center rounded bg-muted', size)}>
        <Glyph className={cn('size-4', kind === 'movie' ? 'text-kind-film' : 'text-kind-series')} />
      </div>
    );
  }
  return <img src={`/api/sonder/poster?path=${encodeURIComponent(poster)}`} alt="" width={32} height={48} loading="lazy" decoding="async" onError={() => setBroken(true)} className={cn('shrink-0 rounded bg-muted object-cover', size)} />;
}

/** What one side will send: its folder and each title with its profile. */
function Recap({ service, side, titles, options, onRemove }: { service: string; side: Side; titles: SonderCatalogTitle[]; options: SonderServiceOptions | null; onRemove: (tmdbId: number) => void }) {
  if (side.picks.size === 0) return null;
  const byId = new Map(titles.map((t) => [t.tmdbId, t]));
  const profileName = (id: number) => options?.profiles.find((p) => p.id === id)?.name ?? '';
  return (
    <div className="mb-3">
      <p className="mb-1 font-medium">{`${service} · folder ${side.root}`}</p>
      <ul className="m-0 flex max-h-48 list-none flex-col gap-0.5 overflow-y-auto p-0">
        {[...side.picks].map(([tmdbId, profile]) => {
          const title = byId.get(tmdbId);
          return (
            <li key={tmdbId} className="flex items-center gap-3">
              <span className="min-w-0 [overflow-wrap:anywhere]">{title ? titleLabel(title) : String(tmdbId)}</span>
              <span className="ml-auto shrink-0 text-muted-foreground">{profileName(profile)}</span>
              <Button type="button" variant="ghost" size="sm" className="h-6 shrink-0 px-2" aria-label={`Remove ${title ? titleLabel(title) : String(tmdbId)} from selection`} onClick={() => onRemove(tmdbId)}>
                Remove
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Nothing to price because what is missing is not over. */
const onAirOnly = (item: SonderItemView) => item.status === 'estimated' && !((item.sizeBytes ?? 0) > 0) && item.airingSeasons.length > 0;

/** "Season 2 airing", or "Seasons 2 and 3 airing or upcoming". */
function airingLabel(seasons: number[]): string {
  if (seasons.length === 1) return `Season ${seasons[0]} airing`;
  return `Seasons ${seasons.slice(0, -1).join(', ')} and ${seasons.at(-1)} airing or upcoming`;
}

/** Who takes the episodes of what is not over. */
const airingNote = (item: SonderItemView) => `${airingLabel(item.airingSeasons)}, ${item.followed ? 'followed by Sonarr' : 'left to Sonarr'}`;

/** What the titles added from one network (or all of them) are estimated to weigh. Each title counts in one group only. */
function totalsOf(items: SonderItemView[]) {
  const missing = items.filter((i) => !i.held);
  const waiting = missing.filter((i) => i.status === 'added' || i.status === 'scanning');
  const priced = missing.filter((i) => i.status === 'estimated' && (i.sizeBytes ?? 0) > 0);
  const airing = missing.filter((i) => onAirOnly(i)).length;
  return {
    bytes: priced.reduce((sum, i) => sum + (i.sizeBytes ?? 0), 0),
    priced: priced.length,
    waiting: waiting.length,
    airing,
    unpriced: missing.length - waiting.length - priced.length - airing,
    held: items.length - missing.length,
  };
}

type ItemsLoad = { state: Load<SonderState>; retry: () => void };

/** The columns of the added titles once their panel is wide enough: cover, title, state, weight, actions. */
const ITEM_COLUMNS = '@5xl:grid-cols-[2rem_minmax(0,1fr)_13rem_6rem_25rem]';

const serviceKey = (title: { kind: 'movie' | 'series'; arrId: number }) => `${title.kind}:${title.arrId}`;

/** The library titles of these networks, A to Z: one row each, and none for a title that already has a row among the added ones. */
function libraryRows(networks: CompletionNetworkView[], added: SonderItemView[]): CompletionLibraryTitle[] {
  const taken = new Set(added.map(serviceKey));
  const rows: CompletionLibraryTitle[] = [];
  for (const title of networks.flatMap((n) => n.library)) {
    if (taken.has(serviceKey(title))) continue;
    taken.add(serviceKey(title));
    rows.push(title);
  }
  return rows.sort((a, b) => a.title.localeCompare(b.title, 'en'));
}

/** The titles of the followed networks, one row each, a network at a time: those added first, then those the library holds. */
function Items({ load, networks, refresh }: { load: ItemsLoad; networks: CompletionNetworkView[]; refresh: () => void }) {
  const [network, setNetwork] = useState('all');
  const state = load.state.status === 'ready' ? load.state.data : null;
  const names = new Map([...(state?.networks ?? []), ...networks].map((n) => [n.id, n.name]));
  const items = state?.items ?? [];
  const rowsOf = (id: string) => {
    const added = id === 'all' ? items : items.filter((i) => i.networkId === id);
    return { added, library: libraryRows(id === 'all' ? networks : networks.filter((n) => n.id === id), added) };
  };
  const countOf = (id: string) => rowsOf(id).added.length + rowsOf(id).library.length;
  const present = [...new Set([...items.map((i) => i.networkId), ...networks.filter((n) => n.library.length > 0).map((n) => n.id)])].sort((a, b) =>
    (names.get(a) ?? a).localeCompare(names.get(b) ?? b, 'en'),
  );
  const current = network === 'all' || present.includes(network) ? network : 'all';
  const shown = rowsOf(current);
  const total = countOf('all');
  const totals = totalsOf(shown.added);
  const held = totals.held + shown.library.length;
  return (
    <section aria-labelledby="sonder-ajoutes" className={cn(PANEL, 'overflow-hidden')}>
      <div className={PANEL_HEAD}>
        <h2 id="sonder-ajoutes">Added titles and in the library</h2>
        {state && total > 0 && (
          <p aria-live="polite" className="text-muted-foreground">
            <span className="text-lead font-semibold text-foreground tabular-nums">{formatBytes(totals.bytes)}</span>
            {` estimated for ${plural(totals.priced, 'title', 'titles')}`}
            {totals.waiting > 0 ? ` · ${plural(totals.waiting, 'title', 'titles')} to estimate` : ''}
            {totals.airing > 0 ? ` · ${plural(totals.airing, 'series', 'series')} airing` : ''}
            {totals.unpriced > 0 ? ` · ${totals.unpriced} with no release` : ''}
            {held > 0 ? ` · ${held} already in the library` : ''}
          </p>
        )}
      </div>
      {load.state.status === 'loading' ? (
        <Loading>
          <RowsSkeleton count={3} />
        </Loading>
      ) : load.state.status === 'error' ? (
        <div className="flex flex-col items-start gap-2 p-4">
          <AlertText variant="error" role="alert">
            {load.state.message}
          </AlertText>
          <Button variant="secondary" size="sm" type="button" onClick={load.retry}>
            Try again
          </Button>
        </div>
      ) : total === 0 ? (
        <Empty className="m-4 max-w-none">
          <EmptyTitle>No title added</EmptyTitle>
          <p>Open a network above and check titles: their estimated size will appear here.</p>
        </Empty>
      ) : (
        <KindTabs value={current} onValueChange={setNetwork} className="gap-0">
          <TabsList aria-label="Title network" className="px-4 py-2">
            <TabsTrigger value="all">{`All · ${total}`}</TabsTrigger>
            {present.map((id) => (
              <TabsTrigger key={id} value={id}>{`${names.get(id) ?? id} · ${countOf(id)}`}</TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value={current} className="gap-0 border-t border-line">
            <div aria-hidden="true" className={cn('hidden gap-x-3 border-b border-line bg-panel-head px-4 py-2 text-xs font-semibold text-muted-foreground @5xl:grid', ITEM_COLUMNS)}>
              <span className="col-start-2">Title</span>
              <span>Status</span>
              <span className="text-right">Estimated size</span>
            </div>
            <TitleRows added={shown.added} library={shown.library} refresh={refresh} />
          </TabsContent>
        </KindTabs>
      )}
    </section>
  );
}

/** The rows, and the profiles Radarr and Sonarr offer, asked once for all of them. */
function TitleRows({ added, library, refresh }: { added: SonderItemView[]; library: CompletionLibraryTitle[]; refresh: () => void }) {
  const options = useLoad<SonderOptions>('/api/sonder/options');
  return (
    <ul className="m-0 list-none p-0">
      {added.map((item) => (
        <ItemRow key={item.id} item={item} options={options.state} refresh={refresh} />
      ))}
      {library.map((title) => (
        <LibraryRow key={serviceKey(title)} title={title} options={options.state} />
      ))}
    </ul>
  );
}

/** A title the library holds that Completion does not follow: nothing to estimate, only where it stands and the way to its service. */
function LibraryRow({ title, options }: { title: CompletionLibraryTitle; options: Load<SonderOptions> }) {
  const side = options.status === 'ready' ? (title.kind === 'movie' ? options.data.radarr : options.data.sonarr) : null;
  const profile = side?.profiles.find((p) => p.id === title.profileId);
  return (
    <li className="border-b border-row-line [contain-intrinsic-size:auto_5rem] [content-visibility:auto] last:border-b-0">
      <div className={cn('grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-2 hover:bg-row-hover', ITEM_COLUMNS)}>
        <div className="row-span-2 self-start @5xl:row-span-1 @5xl:self-center">
          <Cover poster={title.poster} kind={title.kind} />
        </div>
        <div className="col-span-2 flex min-w-0 flex-col gap-1 @5xl:col-span-1">
          <TitleHead title={title} />
          {options.status === 'loading' ? <Skeleton className="h-3 w-24" /> : <p className="m-0 text-hint text-muted-foreground">{`Profile: ${profile?.name ?? 'unknown'}`}</p>}
        </div>
        <p className="col-span-2 col-start-2 m-0 flex items-center gap-2 text-xs text-muted-foreground @5xl:col-span-1 @5xl:col-start-auto">
          <StatusDot tone="ok" />
          <span>In the library</span>
        </p>
        <span aria-hidden="true" className="hidden text-right text-lead text-text-dim @5xl:block">
          —
        </span>
        <div className="col-span-full flex flex-wrap items-center gap-2 @5xl:col-span-1 @5xl:justify-end">
          <ArrLink kind={title.kind} arrId={title.arrId} label={titleLabel(title)} />
        </div>
      </div>
    </li>
  );
}

/** The name of a title, its kind and what TMDB says of it. */
function TitleHead({ title }: { title: Pick<SonderItemView, 'kind' | 'title' | 'year' | 'rating' | 'votes' | 'popularity'> }) {
  return (
    <>
      <h3 className="text-sm font-semibold [overflow-wrap:anywhere]">{titleLabel(title)}</h3>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-hint text-muted-foreground">
        <Badge className={cn('w-fit px-1.5 py-0', KIND_CHIP[title.kind])}>{title.kind === 'movie' ? 'Movie' : 'Series'}</Badge>
        <Figures rating={title.rating} votes={title.votes} popularity={title.popularity} />
      </div>
    </>
  );
}

type Panel = 'releases' | 'tags' | 'follow' | 'remove' | null;

/** Where a title stands, in words beside a dot. */
function itemState(item: SonderItemView): { tone: DotTone; text: string | null } {
  if (item.held) return { tone: 'ok', text: 'In the library' };
  if (item.status === 'error') return { tone: 'bad', text: item.error };
  if (item.status === 'scanning') return { tone: 'busy', text: 'Estimating' };
  if (item.status === 'added') return { tone: 'idle', text: 'Waiting to estimate' };
  if (onAirOnly(item)) return { tone: item.followed ? 'ok' : 'paused', text: airingNote(item) };
  if (item.sizeBytes == null) return { tone: 'paused', text: 'No release' };
  if (item.sizeBytes === 0) return { tone: 'paused', text: 'No release found' };
  const grabbed = item.choices.filter((c) => c.grabbed).length;
  if (grabbed > 0) return { tone: 'ok', text: plural(grabbed, 'download started', 'downloads started') };
  return { tone: 'idle', text: 'Estimated, nothing started' };
}

function ItemRow({ item, options, refresh }: { item: SonderItemView; options: Load<SonderOptions>; refresh: () => void }) {
  const seasons = useMemo(() => {
    const groups = new Map<number | null, SonderChoiceView[]>();
    for (const choice of item.choices) {
      const list = groups.get(choice.seasonNumber) ?? [];
      list.push(choice);
      groups.set(choice.seasonNumber, list);
    }
    return [...groups.entries()];
  }, [item.choices]);
  const [panel, setPanel] = useState<Panel>(null);
  const [retrying, setRetrying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function retry() {
    setRetrying(true);
    setProblem(null);
    try {
      await api(`/api/sonder/items/${item.id}/retry`, { method: 'POST', body: {} });
      refresh();
    } catch (e) {
      setProblem(messageOf(e));
    } finally {
      setRetrying(false);
    }
  }
  const status = itemState(item);
  const searchAgain = !item.held && !item.followed && !onAirOnly(item) && (item.status === 'error' || (item.status === 'estimated' && item.sizeBytes === 0));
  const service = item.kind === 'movie' ? 'Radarr' : 'Sonarr';
  const label = `${item.title}${item.year != null ? ` (${item.year})` : ''}`;
  const launched = item.choices.some((c) => c.grabbed);
  const locked = item.held || launched || item.followed;
  // Not over, or one of its seasons was downloaded and the follow did not go through.
  const followable = item.kind === 'series' && !item.followed && (item.airingSeasons.length > 0 || launched);
  const reasonId = `sonder-verrou-${item.id}`;
  const toggle = (next: Exclude<Panel, null>) => setPanel((current) => (current === next ? null : next));
  const panelId = `sonder-panneau-${item.id}`;
  const open = 'aria-expanded:border-accent aria-expanded:text-accent';
  return (
    <li className="border-b border-row-line last:border-b-0">
      <div className={cn('grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-2 hover:bg-row-hover', ITEM_COLUMNS)}>
        <div className="row-span-2 self-start @5xl:row-span-1 @5xl:self-center">
          <Cover poster={item.poster} kind={item.kind} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <TitleHead title={item} />
          <ProfileControl item={item} label={label} options={options} locked={locked} refresh={refresh} />
        </div>
        <div className="col-span-2 col-start-2 flex min-w-0 flex-col gap-1 @5xl:col-span-1 @5xl:col-start-auto">
          {status.text && (
            <p className={cn('m-0 flex items-center gap-2 text-xs', item.status === 'error' ? 'text-bad' : 'text-muted-foreground')}>
              <StatusDot tone={status.tone} />
              <span className="[overflow-wrap:anywhere]">{status.text}</span>
            </p>
          )}
          {item.airingSeasons.length > 0 && !(onAirOnly(item) && status.text === airingNote(item)) && <p className="m-0 text-hint text-muted-foreground">{airingNote(item)}</p>}
          {item.followed && item.airingSeasons.length === 0 && <p className="m-0 text-hint text-muted-foreground">Followed by Sonarr</p>}
          {problem && (
            <AlertText className="mb-0" variant="error" role="alert">
              {problem}
            </AlertText>
          )}
        </div>
        <p className="col-start-3 row-start-1 m-0 self-start text-right text-lead font-semibold whitespace-nowrap tabular-nums @5xl:col-start-auto @5xl:row-start-auto @5xl:self-center">
          {!item.held && item.sizeBytes != null && item.sizeBytes > 0 ? (
            formatBytes(item.sizeBytes)
          ) : (
            <span aria-hidden="true" className="font-normal text-text-dim">
              —
            </span>
          )}
        </p>
        <div className="col-span-full flex flex-wrap items-center gap-2 @5xl:col-span-1 @5xl:justify-end">
          {searchAgain && (
            <Button variant="secondary" size="sm" type="button" disabled={retrying} onClick={() => void retry()}>
              <RescanIcon className={cn('size-3.5', retrying && 'motion-safe:animate-rescan-turn')} />
              {item.status === 'error' ? 'Try again' : 'Search again'}
            </Button>
          )}
          {item.choices.length > 0 && (
            <Button variant="secondary" size="sm" className={open} type="button" aria-expanded={panel === 'releases'} aria-controls={panelId} onClick={() => toggle('releases')}>
              {`Releases (${item.choices.length})`}
              <ChevronDownIcon className={cn('size-3.5', panel === 'releases' && 'rotate-180')} />
            </Button>
          )}
          {followable && (
            <Button variant="secondary" size="sm" className={open} type="button" aria-expanded={panel === 'follow'} aria-controls={panelId} onClick={() => toggle('follow')}>
              Follow in Sonarr…
            </Button>
          )}
          <Button variant="ghost" size="sm" className={open} type="button" aria-expanded={panel === 'tags'} aria-controls={panelId} onClick={() => toggle('tags')}>
            Tags
          </Button>
          <ArrLink kind={item.kind} arrId={item.arrId} label={label} />
          <Button variant="ghost" size="sm" className={open} type="button" disabled={locked} aria-describedby={locked ? reasonId : undefined} aria-expanded={panel === 'remove'} aria-controls={panelId} onClick={() => toggle('remove')}>
            Remove…
          </Button>
          {locked && (
            <p id={reasonId} className="m-0 basis-full text-hint text-muted-foreground @5xl:text-right">
              {item.held ? (
                <>
                  In the library: remove it from <Link to="/bibliotheque">Library</Link>.
                </>
              ) : launched ? (
                `Download started: remove it in ${service}.`
              ) : (
                'Followed in Sonarr: remove it in Sonarr.'
              )}
            </p>
          )}
        </div>
      </div>
      {panel && (
        <div id={panelId} className="border-t border-row-line bg-panel-head px-4 py-3 @5xl:pl-15">
          {panel === 'releases' &&
            seasons.map(([season, choices]) => (
              <div key={season ?? 'film'} className="@container not-first:mt-3">
                {season != null && <p className="mb-1 text-xs font-semibold">Season {season}</p>}
                <ul className="m-0 list-none rounded-md border border-line bg-panel p-0">
                  {choices.map((choice) => (
                    <Choice key={choice.id} choice={choice} follows={item.kind === 'series' && !item.followed} refresh={refresh} />
                  ))}
                </ul>
              </div>
            ))}
          {panel === 'tags' && <TagsEditor item={item} />}
          {panel === 'follow' && followable && <FollowSeries item={item} label={label} refresh={refresh} onDone={() => setPanel(null)} />}
          {panel === 'remove' && !locked && <RemoveItem item={item} label={label} service={service} refresh={refresh} onCancel={() => setPanel(null)} />}
        </div>
      )}
    </li>
  );
}

/** The quality profile of one added title. A new one is written to its service only on "Apply". */
function ProfileControl({ item, label, options, locked, refresh }: { item: SonderItemView; label: string; options: Load<SonderOptions>; locked: boolean; refresh: () => void }) {
  const [chosen, setChosen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (options.status === 'loading') return <Skeleton className="h-3 w-24" />;
  const side = options.status === 'ready' ? (item.kind === 'movie' ? options.data.radarr : options.data.sonarr) : null;
  if (!side) return <p className="m-0 text-hint text-muted-foreground">Quality profile unreadable for now.</p>;
  const service = item.kind === 'movie' ? 'Radarr' : 'Sonarr';
  const current = side.profiles.find((p) => p.id === item.qualityProfileId);
  if (locked) return <p className="m-0 text-hint text-muted-foreground">{`Profile: ${current?.name ?? 'unknown'}`}</p>;
  const value = chosen ?? item.qualityProfileId;
  const dirty = chosen !== null && chosen !== item.qualityProfileId;
  async function apply() {
    setBusy(true);
    setProblem(null);
    try {
      await api(`/api/sonder/items/${item.id}/profile`, { method: 'PUT', body: { qualityProfileId: value } });
      refresh();
    } catch (e) {
      setProblem(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <span aria-hidden="true" className="text-hint text-muted-foreground">
          Profile
        </span>
        <NativeSelect aria-label={`Quality profile of ${label}`} className="h-8 w-44 max-w-full min-w-0 max-narrow:h-11" value={String(value)} disabled={busy} onChange={(e) => setChosen(Number(e.target.value))}>
          {!current && <option value={item.qualityProfileId}>Unknown profile</option>}
          {side.profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </NativeSelect>
        {dirty && (
          <Button size="sm" type="button" disabled={busy} onClick={() => void apply()}>
            {busy ? 'Sending…' : 'Apply'}
          </Button>
        )}
      </div>
      {dirty && <p className="m-0 text-hint text-muted-foreground">{`The profile is written in ${service} and estimation restarts. Nothing is downloaded.`}</p>}
      {problem && (
        <AlertText className="mb-0" variant="error" role="alert">
          {problem}
        </AlertText>
      )}
    </div>
  );
}

/** Turns monitoring on in Sonarr for what is not over of one series. Sonarr may download at once: said before the click. */
function FollowSeries({ item, label, refresh, onDone }: { item: SonderItemView; label: string; refresh: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function follow() {
    setBusy(true);
    setProblem(null);
    try {
      await api(`/api/sonder/items/${item.id}/follow`, { method: 'POST', body: {} });
      onDone();
      refresh();
    } catch (e) {
      setProblem(messageOf(e));
      setBusy(false);
    }
  }
  return (
    <>
      <ConfirmBlock className="mt-0" label="Confirm follow" confirmLabel={busy ? 'Sending…' : 'Follow in Sonarr'} busy={busy} onConfirm={() => void follow()} onCancel={onDone}>
        <p className="[overflow-wrap:anywhere]">{`Sonarr will monitor airing and upcoming seasons of “${label}”. Already aired missing episodes are searched immediately: Sonarr may download them. Finished seasons keep their setting.`}</p>
      </ConfirmBlock>
      {problem && (
        <AlertText className="mt-2 mb-0" variant="error" role="alert">
          {problem}
        </AlertText>
      )}
    </>
  );
}

/** Takes one title with nothing downloaded off the list and out of its service. */
function RemoveItem({ item, label, service, refresh, onCancel }: { item: SonderItemView; label: string; service: string; refresh: () => void; onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function remove() {
    setBusy(true);
    setProblem(null);
    try {
      await api(`/api/sonder/items/${item.id}`, { method: 'DELETE' });
      refresh();
    } catch (e) {
      setProblem(messageOf(e));
      setBusy(false);
    }
  }
  return (
    <>
      <ConfirmBlock className="mt-0" label="Confirm removal" confirmLabel={busy ? 'Removing…' : `Remove from ${service}`} busy={busy} onConfirm={() => void remove()} onCancel={onCancel}>
        <p className="[overflow-wrap:anywhere]">{`“${label}” will leave this list and ${service}. No file is deleted: only a title with nothing downloaded can be removed. It stays in the network catalog.`}</p>
      </ConfirmBlock>
      {problem && (
        <AlertText className="mt-2 mb-0" variant="error" role="alert">
          {problem}
        </AlertText>
      )}
    </>
  );
}

/** The tags the title has in Radarr or Sonarr, read when the panel opens, and saved for this title only. */
function TagsEditor({ item }: { item: SonderItemView }) {
  const loaded = useLoad<SonderItemTags>(`/api/sonder/items/${item.id}/tags`);
  const service = item.kind === 'movie' ? 'Radarr' : 'Sonarr';
  return <Await load={loaded}>{(data) => <TagsForm itemId={item.id} service={service} data={data} />}</Await>;
}

function TagsForm({ itemId, service, data }: { itemId: number; service: string; data: SonderItemTags }) {
  const [saved, setSaved] = useState(data.current);
  const [chosen, setChosen] = useState<number[]>(data.current);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (data.available.length === 0) return <p className="text-muted-foreground">{`No tags in ${service}. Create one there to choose it here.`}</p>;
  const dirty = chosen.length !== saved.length || chosen.some((id) => !saved.includes(id));
  async function save() {
    setBusy(true);
    setProblem(null);
    setDone(false);
    try {
      const next = await api<SonderItemTags>(`/api/sonder/items/${itemId}/tags`, { method: 'PUT', body: { tags: [...chosen].sort((a, b) => a - b) } });
      setSaved(next.current);
      setChosen(next.current);
      setDone(true);
    } catch (e) {
      setProblem(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <div role="group" aria-label={`Tags in ${service}`} className="flex flex-wrap gap-x-4 gap-y-2">
        {data.available.map((tag) => {
          const id = `sonder-tags-${itemId}-${tag.id}`;
          return (
            <div key={tag.id} className="flex items-center gap-2">
              <Checkbox
                id={id}
                checked={chosen.includes(tag.id)}
                onCheckedChange={(on) => {
                  setChosen((list) => (on === true ? [...list, tag.id] : list.filter((t) => t !== tag.id)));
                  setDone(false);
                }}
              />
              <Label htmlFor={id} className="font-normal [overflow-wrap:anywhere]">
                {tag.label}
              </Label>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" type="button" disabled={busy || !dirty} onClick={() => void save()}>
          Save tags
        </Button>
        {done && (
          <p className="m-0 text-ok" role="status">
            Tags saved.
          </p>
        )}
        {problem && (
          <AlertText className="mb-0" variant="error" role="alert">
            {problem}
          </AlertText>
        )}
      </div>
    </div>
  );
}

function Choice({ choice, follows, refresh }: { choice: SonderChoiceView; follows: boolean; refresh: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Said only when the tracker is known: a free download, or one the tracker counts (with its effect when a ratio was entered).
  const counted = choice.freeleech || (choice.downloadCostBytes !== null && choice.downloadCostBytes > 0);
  async function grab() {
    setBusy(true);
    setProblem(null);
    try {
      await api(`/api/sonder/choices/${choice.id}/grab`, { method: 'POST', body: { releaseTitle: choice.title, sizeBytes: choice.sizeBytes } });
      setConfirming(false);
      refresh();
    } catch (e) {
      setProblem(messageOf(e));
      setConfirming(false);
      // The download may be gone through even so (the follow in Sonarr failed): the row says where it stands.
      refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-row-line px-3 py-2 last:border-b-0 @2xl:grid-cols-[5.5rem_minmax(0,1fr)_auto]">
      <p className="m-0 text-lead font-semibold whitespace-nowrap tabular-nums">{formatBytes(choice.sizeBytes)}</p>
      <div className="col-span-full row-start-2 flex min-w-0 flex-col gap-1 @2xl:col-span-1 @2xl:col-start-2 @2xl:row-start-1">
        <span className={releaseName} title={choice.title}>
          {choice.title}
        </span>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <Role kind={choice.qualityName.includes('1080') ? 'quality-1080' : 'quality'}>{choice.qualityName}</Role>
          <Role kind="indexer" className="max-w-full whitespace-normal [overflow-wrap:anywhere]">
            {choice.indexer}
          </Role>
          {choice.seeders != null && <Role>{plural(choice.seeders, 'seeder', 'seeders')}</Role>}
          {choice.fullSeason && <Role>season pack</Role>}
          {counted &&
            (choice.freeleech ? (
              <Role kind="free">Freeleech</Role>
            ) : choice.ratioImpact ? (
              <Role plain className="whitespace-normal text-muted-foreground" title={`What the tracker counts as downloaded: ${formatBytes(choice.downloadCostBytes ?? 0)}. Ratio computed from what you entered.`}>
                <RatioImpact impact={choice.ratioImpact} />
              </Role>
            ) : (
              <Role plain className="text-muted-foreground" title="What the tracker counts as downloaded, against your ratio">{`${formatBytes(choice.downloadCostBytes ?? 0)} on your ratio`}</Role>
            ))}
        </div>
      </div>
      <div className="col-start-2 row-start-1 justify-self-end @2xl:col-start-3">
        {choice.grabbed ? (
          <Badge variant="on">Download started</Badge>
        ) : (
          !confirming && (
            <Button variant="secondary" size="sm" type="button" onClick={() => setConfirming(true)}>
              Download…
            </Button>
          )
        )}
      </div>
      {confirming && !choice.grabbed && (
        <ConfirmBlock className="col-span-full mt-1" label="Confirm download" confirmLabel={busy ? 'Sending…' : 'Start download'} busy={busy} onConfirm={() => void grab()} onCancel={() => setConfirming(false)}>
          <p>One release, for this title. It is checked again just before sending.</p>
          {follows && <p>If the series is not finished, Sonarr will then monitor its airing and upcoming seasons, and search right away for aired episodes that are missing.</p>}
          {choice.freeleech && <p>{`Freeleech: this download does not count toward your ratio on ${choice.indexer}.`}</p>}
          {!choice.freeleech && choice.ratioImpact && (
            <p className={choice.ratioImpact.level === 'below' ? 'text-warn' : undefined}>
              {`Your ratio on ${choice.indexer} would go from ${formatTrackerRatio(choice.ratioImpact.before)} to ${formatTrackerRatio(choice.ratioImpact.after)} (${ratioLevelText(choice.ratioImpact)}${choice.ratioImpact.stale ? ', check: your entry is old' : ''}).`}
            </p>
          )}
        </ConfirmBlock>
      )}
      {problem && (
        <AlertText className="col-span-full" variant="error" role="alert">
          {problem}
        </AlertText>
      )}
    </li>
  );
}
