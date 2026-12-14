import { useId, useState, type FormEvent, type ReactNode } from 'react';
import type { LibraryCleanupResponse, LibraryCleanupTitleView, LibraryCleanupUserView, SettingsView } from '../../shared/types.js';
import { api, ApiError } from '../api.js';
import { Checkbox } from '../components/Checkbox.js';
import { ConfirmBlock } from '../components/ConfirmBlock.js';
import { Field } from '../components/Field.js';
import { FileTile } from '../components/FileTile.js';
import { ChevronDownIcon } from '../components/icons.js';
import { Link } from '../components/Link.js';
import { Loading } from '../components/Loading.js';
import { PageHeading } from '../components/PageHeading.js';
import { SearchField } from '../components/SearchField.js';
import { Tabs } from '../components/Tabs.js';
import { formatBytes, formatNumber, formatPercent, plural } from '../format.js';
import { messageOf, useLoad } from '../useLoad.js';
import { Button } from '@/components/ui/button.js';
import { Alert, AlertText } from '@/components/ui/alert.js';
import { Empty, EmptyTitle } from '@/components/ui/empty.js';
import { Label } from '@/components/ui/label.js';
import { Meter } from '@/components/ui/meter.js';
import { NativeSelect } from '@/components/ui/native-select.js';
import { Skeleton } from '@/components/ui/skeleton.js';
import { pageLead, warnText } from '@/lib/classes.js';
import { cn } from '@/lib/utils.js';

const TABS = [
  { id: 'watched', label: 'Almost everyone watched' },
  { id: 'rated', label: 'Poorly rated' },
] as const;

type TabId = (typeof TABS)[number]['id'];
type KindFilter = 'all' | 'movie' | 'series';

/** The rules beside the list on a wide screen, above it on a narrow one. */
const LAYOUT = 'grid items-start gap-3 compact:grid-cols-[var(--aside-width)_minmax(0,1fr)]';
const PANEL = 'rounded-lg border border-line bg-panel';
/** The columns of the table, once its panel is wide enough: kind, title, who or ratings, weight, action. */
const COLUMNS = '@3xl:grid-cols-[2rem_minmax(0,1fr)_minmax(10rem,0.8fr)_8rem_6.5rem]';

/** Empty stored ids mean every retained account, including ones that appear later. */
function chosenUsers(users: LibraryCleanupUserView[], selectedUserIds: number[]): LibraryCleanupUserView[] {
  if (selectedUserIds.length === 0) return users;
  const wanted = new Set(selectedUserIds);
  const chosen = users.filter((u) => wanted.has(u.id));
  return chosen.length === users.length ? users : chosen;
}

function collapsedWatchUserIds(users: LibraryCleanupUserView[], selectedUserIds: number[]): number[] {
  const chosen = chosenUsers(users, selectedUserIds);
  return chosen.length === users.length ? [] : chosen.map((u) => u.id);
}

/** `null` when nothing is checked: at least one account must count. */
function idsToSave(users: LibraryCleanupUserView[], checked: ReadonlySet<number>): number[] | null {
  if (users.length === 0) return [];
  if (checked.size === 0) return null;
  if (users.every((u) => checked.has(u.id))) return [];
  return users.filter((u) => checked.has(u.id)).map((u) => u.id);
}

function TitleRow({
  title,
  tab,
  accounts,
  heaviest,
  onRemoved,
}: {
  title: LibraryCleanupTitleView;
  tab: TabId;
  /** How many Tautulli accounts count. */
  accounts: number;
  /** The weight of the heaviest title proposed: the length of a full bar. */
  heaviest: number;
  onRemoved: (id: string, name: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [addImportExclusion, setAddImportExclusion] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const serviceName = title.service === 'radarr' ? 'Radarr' : 'Sonarr';

  async function remove() {
    setBusy(true);
    setProblem(null);
    try {
      await api(`/api/library-cleanup/${title.id}/remove`, { method: 'POST', body: { title: title.title, deleteFiles, addImportExclusion } });
      onRemoved(title.id, title.title);
    } catch (e) {
      setProblem(messageOf(e));
      setBusy(false);
      setConfirming(false);
    }
  }

  const ratings = [title.plexRating != null ? `Plex ${formatNumber(title.plexRating)}/10` : null, title.traktRating != null ? `Trakt ${formatNumber(title.traktRating)}/10` : null].filter((r): r is string => !!r);

  return (
    <li className={cn('grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 border-b border-row-line px-4 py-3 last:border-b-0 hover:bg-row-hover @3xl:py-2', COLUMNS)}>
      <div className="row-span-3 self-start @3xl:row-span-1 @3xl:self-center">
        <FileTile service={title.service} large />
      </div>
      <div className="col-span-2 flex min-w-0 flex-col @3xl:col-span-1">
        <span className="text-sm font-semibold [overflow-wrap:anywhere]" title={title.title}>
          {title.title}
        </span>
        <span className="text-hint text-text-dim">{title.kind === 'movie' ? 'Movie' : 'Series'}</span>
        {problem && (
          <AlertText variant="error" className="mt-1 mb-0" role="alert">
            {problem}
          </AlertText>
        )}
      </div>
      <div className="col-span-2 col-start-2 flex min-w-0 flex-col gap-0.5 text-hint @3xl:col-span-1 @3xl:col-start-auto">
        {tab === 'rated' && ratings.length > 0 && <span className="font-semibold text-foreground tabular-nums">{ratings.join(' · ')}</span>}
        {tab === 'watched' && accounts > 1 && <span className="font-semibold text-foreground tabular-nums">{`${title.watchers.length} of ${accounts} accounts`}</span>}
        {title.watchers.length > 0 && <span className="text-muted-foreground [overflow-wrap:anywhere]">{`watched by ${title.watchers.join(', ')}`}</span>}
      </div>
      <div className="col-start-2 flex min-w-0 items-center gap-3 @3xl:col-start-auto @3xl:flex-col @3xl:items-stretch @3xl:gap-1">
        <span className="text-lead font-semibold whitespace-nowrap tabular-nums @3xl:text-right">{formatBytes(title.sizeBytes)}</span>
        <Meter tone={title.kind === 'movie' ? 'film' : 'series'} className="h-1 w-24 [&::-webkit-meter-bar]:h-1 @3xl:w-full" min={0} max={Math.max(heaviest, 1)} value={title.sizeBytes} aria-hidden="true" />
      </div>
      <Button variant="secondary" className="col-start-3 justify-self-end @3xl:col-start-auto" type="button" disabled={busy || confirming} onClick={() => setConfirming(true)} aria-label={`Remove… ${title.title}`}>
        Remove…
      </Button>
      {confirming && (
        <div className="col-span-full">
          <ConfirmBlock
            className="mt-1"
            label={`Confirm removal of ${title.title}`}
            confirmLabel={`Remove from ${serviceName}`}
            busy={busy}
            onConfirm={() => void remove()}
            onCancel={() => setConfirming(false)}
          >
            <p>
              {title.kind === 'series'
                ? `${serviceName} removes the entire series “${title.title}”, not just one season.`
                : `${serviceName} removes “${title.title}” from the library.`}
            </p>
            <Checkbox
              label={`Also delete the files (${formatBytes(title.sizeBytes)})`}
              hint="Unchecked, the title leaves Radarr or Sonarr but the files stay on disk."
              checked={deleteFiles}
              onCheckedChange={(checked) => setDeleteFiles(checked)}
            />
            {deleteFiles && <p className={warnText}>Library files will be erased. This cannot be undone.</p>}
            <Checkbox
              label="Block re-import of this title"
              hint="Adds an import exclusion in Radarr or Sonarr so a list cannot bring it back."
              checked={addImportExclusion}
              onCheckedChange={(checked) => setAddImportExclusion(checked)}
            />
          </ConfirmBlock>
        </div>
      )}
    </li>
  );
}

function SettingsCluster({
  current,
  tab,
  onSaved,
}: {
  current: { watchPercent: number; ratingMax: number; users: LibraryCleanupUserView[]; selectedUserIds: number[] };
  tab: TabId;
  onSaved: (accountsChanged: boolean) => void;
}) {
  const [watchPercent, setWatchPercent] = useState(String(current.watchPercent));
  const [ratingMax, setRatingMax] = useState(String(current.ratingMax));
  const [checked, setChecked] = useState(() => {
    if (current.selectedUserIds.length === 0) return new Set(current.users.map((u) => u.id));
    return new Set(chosenUsers(current.users, current.selectedUserIds).map((u) => u.id));
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ field?: 'watchPercent' | 'ratingMax' | 'users'; message: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const nextIds = tab === 'watched' ? idsToSave(current.users, checked) : [];
  const storedIds = collapsedWatchUserIds(current.users, current.selectedUserIds);
  const emptyUsers = tab === 'watched' && current.users.length > 0 && nextIds === null;
  const dirty =
    watchPercent.trim() !== String(current.watchPercent) ||
    ratingMax.trim() !== String(current.ratingMax) ||
    (tab === 'watched' && (emptyUsers || (nextIds !== null && JSON.stringify(nextIds) !== JSON.stringify(storedIds))));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !dirty) return;
    if (emptyUsers) {
      setProblem({ field: 'users', message: 'Keep at least one account.' });
      return;
    }
    setProblem(null);
    setSaved(false);
    setBusy(true);
    try {
      const body: Partial<SettingsView> = { libraryWatchPercent: Number(watchPercent), libraryRatingMax: Number(ratingMax) };
      if (tab === 'watched' && current.users.length > 0) body.libraryWatchUserIds = nextIds ?? [];
      await api<SettingsView>('/api/settings', { method: 'PATCH', body });
      setSaved(true);
      onSaved(tab === 'watched' && nextIds !== null && JSON.stringify(nextIds) !== JSON.stringify(storedIds));
    } catch (e) {
      if (e instanceof ApiError && e.field === 'libraryWatchPercent') setProblem({ field: 'watchPercent', message: 'Between 1 and 100, no decimals.' });
      else if (e instanceof ApiError && e.field === 'libraryRatingMax') setProblem({ field: 'ratingMax', message: 'Between 1 and 9, no decimals.' });
      else if (e instanceof ApiError && e.field === 'libraryWatchUserIds') setProblem({ field: 'users', message: 'Keep at least one account.' });
      else setProblem({ message: messageOf(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-x-6 gap-y-4">
        {tab === 'watched' && current.users.length > 0 && (
          <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className="mb-1 text-xs font-semibold">Accounts that count</legend>
            <p className="mb-2 text-hint text-muted-foreground">
              Only these Tautulli accounts count as watched. With all checked, new accounts will count too.
            </p>
            <div className="flex flex-wrap gap-x-5">
              {current.users.map((u) => (
                <Checkbox
                  key={u.id}
                  className="mb-2"
                  label={u.name}
                  checked={checked.has(u.id)}
                  onCheckedChange={(on) => {
                    setSaved(false);
                    setProblem((p) => (p?.field === 'users' ? null : p));
                    setChecked((prev) => {
                      const next = new Set(prev);
                      if (on) next.add(u.id);
                      else next.delete(u.id);
                      return next;
                    });
                  }}
                />
              ))}
            </div>
            {problem?.field === 'users' && (
              <p className="text-hint font-semibold text-bad" role="alert">
                {problem.message}
              </p>
            )}
          </fieldset>
        )}
        {tab === 'watched' && (
          <Field
            label="Watched percent"
            hint="A watch counts if it reaches this percent, or if it is marked watched."
            type="number"
            inputMode="numeric"
            min={1}
            max={100}
            step={1}
            value={watchPercent}
            error={problem?.field === 'watchPercent' ? problem.message : undefined}
            onChange={(e) => {
              setSaved(false);
              setWatchPercent(e.target.value);
            }}
          />
        )}
        {tab === 'rated' && (
          <Field
            label="Maximum rating"
            hint="Personal ratings at or below this threshold, out of 10, are suggested."
            type="number"
            inputMode="numeric"
            min={1}
            max={9}
            step={1}
            value={ratingMax}
            error={problem?.field === 'ratingMax' ? problem.message : undefined}
            onChange={(e) => {
              setSaved(false);
              setRatingMax(e.target.value);
            }}
          />
        )}
      </div>
      {problem && !problem.field && (
        <AlertText variant="error" className="mb-3" role="alert">
          {problem.message}
        </AlertText>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button variant="secondary" type="submit" disabled={busy || !dirty}>
          Save
        </Button>
        {saved && !dirty && (
          <p className="text-ok" role="status">
            Saved.
          </p>
        )}
      </div>
    </form>
  );
}

function sourceLine(name: string, source: LibraryCleanupResponse['tautulli']): string | null {
  if (source.status === 'error' && source.error) return `${name} did not respond: ${source.error}.`;
  return null;
}

/** The rules that make the list. Always open beside it on a wide screen; folded behind its title on a narrow one, so that the list comes first. */
function RulesPanel({ summary, children }: { summary: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className={PANEL} aria-label="List rules">
      <h2 className="hidden border-b border-line px-4 py-3 compact:block">List rules</h2>
      <button
        type="button"
        className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg border-0 bg-transparent px-4 py-2 text-left text-foreground compact:hidden"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="text-body font-semibold">List rules</span>
        <span className="ml-auto text-hint text-muted-foreground">{summary}</span>
        <ChevronDownIcon className={cn('size-4 text-muted-foreground', open && 'rotate-180')} />
      </button>
      <div id={id} className={cn('p-4 max-compact:border-t max-compact:border-line', !open && 'max-compact:hidden')}>
        {children}
      </div>
    </section>
  );
}

/** The shape of the page while it loads: the rules, then rows with a weight. */
function LibrarySkeleton() {
  return (
    <div className={LAYOUT}>
      <div className={cn(PANEL, 'flex flex-col gap-3 p-4 max-compact:hidden')}>
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-2/3" />
        <Skeleton className="h-8 w-full" />
      </div>
      <div className={PANEL}>
        <div className="border-b border-line px-4 py-3">
          <Skeleton className="h-4 w-48" />
        </div>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="flex items-center gap-3 border-b border-row-line px-4 py-3 last:border-b-0">
            <Skeleton className="size-8" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-3.5 w-1/2" />
              <Skeleton className="h-3 w-1/5" />
            </div>
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-7 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Films and series already in Radarr and Sonarr that almost everyone watched, or that you rated poorly. One title per click. */
export function Library() {
  const [tab, setTab] = useState<TabId>('watched');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [watchers, setWatchers] = useState('');
  const load = useLoad<LibraryCleanupResponse>(
    tab === 'watched' && watchers ? `/api/library-cleanup?tab=${tab}&watchers=${watchers}` : `/api/library-cleanup?tab=${tab}`,
    tab,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const listId = useId();
  const { state } = load;

  let body;
  if (state.status === 'loading') {
    body = (
      <Loading>
        <LibrarySkeleton />
      </Loading>
    );
  } else if (state.status === 'error') {
    body = (
      <div className="flex flex-col items-start gap-2">
        <AlertText variant="error" role="alert">
          {state.message}
        </AlertText>
        <Button variant="secondary" type="button" onClick={load.retry}>
          Try again
        </Button>
      </div>
    );
  } else {
    const data = state.data;
    // A Trakt client that is saved but not linked is a warning on the list, not a missing connection.
    const missing =
      tab === 'watched'
        ? data.tautulli.status === 'unconfigured' || data.tautulli.status === 'disabled'
        : data.plex.status !== 'ok' && data.trakt.status !== 'ok' && data.plex.status !== 'error' && data.trakt.status !== 'error' && !data.trakt.error;
    const missingTitle =
      tab === 'watched'
        ? data.tautulli.status === 'disabled'
          ? 'Tautulli is disabled'
          : 'Tautulli is not connected'
        : 'Plex and Trakt are not connected';
    const missingHint =
      tab === 'watched' ? (
        <>
          To see titles almost everyone watched, <Link to="/reglages">connect Tautulli in Settings</Link>.
        </>
      ) : (
        <>
          To see poorly rated titles, <Link to="/reglages">connect Plex or Trakt in Settings</Link>.
        </>
      );

    if (missing) {
      body = (
        <Empty>
          <EmptyTitle>{missingTitle}</EmptyTitle>
          <p>{missingHint}</p>
        </Empty>
      );
    } else {
      const warnings = [
        sourceLine('Tautulli', data.tautulli),
        sourceLine('Plex', data.plex),
        sourceLine('Trakt', data.trakt),
        data.trakt.status === 'unconfigured' && data.trakt.error ? data.trakt.error : null,
      ].filter((line): line is string => !!line);
      const needle = q.trim().toLocaleLowerCase('en');
      const titles = data.titles.filter((t) => (kind === 'all' || t.kind === kind) && (!needle || t.title.toLocaleLowerCase('en').includes(needle)));
      const weight = (list: LibraryCleanupTitleView[]) => list.reduce((sum, t) => sum + t.sizeBytes, 0);
      const total = weight(titles);
      const heaviest = data.titles.reduce((max, t) => Math.max(max, t.sizeBytes), 0);
      const films = titles.filter((t) => t.kind === 'movie');
      const series = titles.filter((t) => t.kind === 'series');
      const counting = chosenUsers(data.users, data.selectedUserIds);
      const emptyBecauseQuery = data.titles.length > 0 && titles.length === 0;
      const emptyTitle =
        emptyBecauseQuery
          ? 'No matching title'
          : tab === 'watched'
            ? data.neededWatchers <= 1
              ? 'No title watched by the retained account'
              : `No title watched by at least ${plural(data.neededWatchers, 'account', 'accounts')}`
            : `No title rated ${data.ratingMax} or below`;
      const emptyHint =
        emptyBecauseQuery
          ? 'Clear the search or change the type.'
          : tab === 'watched' && data.neededWatchers > 1
            ? 'Lower the “Watched by” filter to see titles watched by fewer accounts. Nothing is removed without your click, one title at a time.'
            : 'Nothing is removed without your click, one title at a time.';
      const heading =
        titles.length === 0
          ? tab === 'watched' && data.neededWatchers > 1
            ? `No title at this threshold`
            : 'Nothing to remove'
          : `${plural(titles.length, 'suggested title', 'suggested titles')}, ${formatBytes(total)}`;
      body = (
        <div className={LAYOUT}>
          <RulesPanel summary={tab === 'watched' ? `watched at ${formatPercent(data.watchPercent)}` : `rating ${formatNumber(data.ratingMax)} or below`}>
            <SettingsCluster
              key={`${tab}|${data.users.map((u) => u.id).join(',')}`}
              current={data}
              tab={tab}
              onSaved={(accountsChanged) => {
                // "Watched by" counts accounts: a choice made for the old set may no longer exist.
                if (accountsChanged) setWatchers('');
                load.refresh();
              }}
            />
          </RulesPanel>
          <div className="flex min-w-0 flex-col gap-3">
            {warnings.map((line) => (
              <AlertText key={line} variant="error" className="m-0 max-w-none" role="alert">
                {line}
              </AlertText>
            ))}
            <section className={cn(PANEL, '@container overflow-hidden')} aria-labelledby={listId}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-3">
                <h2 id={listId} className="text-lead tabular-nums">
                  {heading}
                </h2>
                {films.length > 0 && series.length > 0 && (
                  <p className="text-hint text-muted-foreground tabular-nums">{`${plural(films.length, 'movie', 'movies')}: ${formatBytes(weight(films))} · ${plural(series.length, 'series', 'series')}: ${formatBytes(weight(series))}`}</p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-2">
                <SearchField className="flex-[1_1_14rem]" value={q} onChange={setQ} placeholder="Search for a movie or series" />
                {tab === 'watched' && counting.length > 0 && (
                  <div className="flex items-center gap-2 max-xs:flex-[1_1_100%]">
                    <Label htmlFor="library-watchers" className="whitespace-nowrap">
                      Watched by
                    </Label>
                    <NativeSelect id="library-watchers" className="h-8 min-w-0 border-line-strong max-xs:flex-1" value={watchers} onChange={(e) => setWatchers(e.target.value)}>
                      <option value="">{`Almost everyone (${plural(Math.max(1, counting.length - 1), 'account', 'accounts')})`}</option>
                      {counting.map((_, index) => {
                        const n = index + 1;
                        return (
                          <option key={n} value={String(n)}>
                            {n === counting.length ? 'All accounts' : `At least ${plural(n, 'account', 'accounts')}`}
                          </option>
                        );
                      })}
                    </NativeSelect>
                  </div>
                )}
                <div className="flex items-center gap-2 max-xs:flex-[1_1_100%]">
                  <Label htmlFor="library-kind">Type</Label>
                  <NativeSelect id="library-kind" className="h-8 min-w-0 border-line-strong max-xs:flex-1" value={kind} onChange={(e) => setKind(e.target.value as KindFilter)}>
                    <option value="all">Movies and series</option>
                    <option value="movie">Movies</option>
                    <option value="series">Series</option>
                  </NativeSelect>
                </div>
              </div>
              {titles.length === 0 ? (
                <Empty className="m-4 max-w-none">
                  <EmptyTitle>{emptyTitle}</EmptyTitle>
                  <p>{emptyHint}</p>
                </Empty>
              ) : (
                <>
                  <div aria-hidden="true" className={cn('hidden gap-x-3 border-b border-line bg-panel-head px-4 py-2 text-xs font-semibold text-muted-foreground @3xl:grid', COLUMNS)}>
                    <span className="col-start-2">Title</span>
                    <span>{tab === 'watched' ? 'Watched by' : 'Your ratings'}</span>
                    <span className="text-right">Weight</span>
                  </div>
                  <ul className="m-0 list-none p-0">
                    {titles.map((t) => (
                      <TitleRow
                        key={t.id}
                        title={t}
                        tab={tab}
                        accounts={counting.length}
                        heaviest={heaviest}
                        onRemoved={(id, name) => {
                          setNotice(`Removed from the library: ${name}`);
                          load.setData({ ...data, titles: data.titles.filter((x) => x.id !== id) });
                        }}
                      />
                    ))}
                  </ul>
                </>
              )}
              {data.unmatched > 0 && (
                <p className="max-w-none border-t border-line px-4 py-2 text-hint text-text-dim">{`${plural(data.unmatched, 'ignored title', 'ignored titles')}: no TMDB, TVDB or IMDb id.`}</p>
              )}
            </section>
          </div>
        </div>
      );
    }
  }

  return (
    <>
      <PageHeading>Library</PageHeading>
      <p className={pageLead}>Movies and series already in Radarr and Sonarr that almost everyone watched, or that you rated poorly. Nothing is removed without your click, one title at a time.</p>
      <Tabs label="Library lists" tabs={TABS} value={tab} onChange={setTab}>
        {notice && (
          <Alert className="px-4 py-3 [overflow-wrap:anywhere]" role="status">
            {notice}
          </Alert>
        )}
        {body}
      </Tabs>
    </>
  );
}