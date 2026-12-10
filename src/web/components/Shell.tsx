import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import type { ConnectionView } from '../../shared/types.js';
import { useRoute, type Route } from '../router.js';
import { Link } from './Link.js';
import { ActivityIcon, BrandIcon, CleanupIcon, JournalIcon, LibraryIcon, LogoutIcon, OverviewIcon, ReplacementsIcon, SettingsIcon, CompletionIcon, StorageIcon } from './icons.js';
import { bytesParts, formatNumber, plural } from '../format.js';
import { LiveProvider, useLive } from '../live.js';
import { PAGE_TITLE_ID } from './PageHeading.js';
import { ServiceList } from './overview/Connections.js';
import { ScanChip } from './ScanChip.js';
import { AlertText } from '@/components/ui/alert.js';
import { Button } from '@/components/ui/button.js';
import { Meter } from '@/components/ui/meter.js';
import { cn } from '@/lib/utils.js';

interface NavItem {
  to: Route;
  label: string;
  short?: string;
  Icon: (props: { className?: string }) => ReactNode;
  /** A small heading above this item, on the wide sidebar only. */
  group?: string;
}

const NAV: NavItem[] = [
  { to: '/', label: 'Overview', short: 'Overview', Icon: OverviewIcon },
  { to: '/remplacements', label: 'Replacements', short: 'Replace', Icon: ReplacementsIcon },
  { to: '/nettoyage', label: 'Cleanup', Icon: CleanupIcon },
  { to: '/bibliotheque', label: 'Library', short: 'Library', Icon: LibraryIcon },
  { to: '/completion', label: 'Completion', Icon: CompletionIcon },
  { to: '/activite', label: 'Activity', Icon: ActivityIcon, group: 'Tracking' },
  { to: '/journal', label: 'Log', Icon: JournalIcon },
  { to: '/reglages', label: 'Settings', Icon: SettingsIcon, group: 'System' },
];

interface ShellProps {
  username: string;
  onLogout: () => void;
  /** A failure to report above the page, such as a logout that did not go through. */
  error?: string | null | undefined;
  /** The connections the sign-in check already read, so that they are not read again at once. */
  connections?: ConnectionView[] | null | undefined;
  children: ReactNode;
}

/** A left rail with the brand, the pages, the scan state and the account, and the page in a centred column. */
export function Shell({ connections, ...props }: ShellProps) {
  return (
    <LiveProvider initialConnections={connections}>
      <Frame {...props} />
    </LiveProvider>
  );
}

/** What the library weighs and how much of it can come back, in the top bar the way a router shows its CPU and memory. Read from the shell's own overview read. */
function Storage() {
  const { overview } = useLive();
  if (overview.state.status !== 'ready') return null;
  const { library, recoverableBytes } = overview.state.data;
  const total = library.films.bytes + library.series.bytes;
  if (total === 0) return null;
  const size = (bytes: number) => {
    const { value, unit } = bytesParts(bytes);
    return `${value} ${unit}`;
  };
  return (
    <section className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground" aria-labelledby="rail-storage-title">
      <h2 id="rail-storage-title" className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <StorageIcon className="size-3.5 text-muted-foreground" />
        Storage
      </h2>
      <Meter
        tone="ok"
        aria-label="Share of the library that can be recovered"
        min={0}
        max={total}
        value={Math.min(recoverableBytes, total)}
        className="w-20 max-narrow:w-14"
      />
      <p className="overflow-hidden text-ellipsis whitespace-nowrap max-narrow:hidden">
        <b className="font-semibold text-foreground">{size(recoverableBytes)}</b> recoverable of {size(total)}
      </p>
    </section>
  );
}

/** A "!" beside the version: a newer image is published. The words show on hover and on focus (a tap on a phone). */
function UpdateMark({ version }: { version: string }) {
  const message = `Update available: version ${version}`;
  return (
    <span
      role="img"
      aria-label={message}
      tabIndex={0}
      className="group/update relative grid size-4 cursor-default place-items-center rounded-full border border-warn-line bg-warn-wash text-2xs leading-none font-bold text-warn"
    >
      !
      <span
        className="pointer-events-none absolute top-[calc(100%+6px)] left-1/2 z-[8] -translate-x-1/2 rounded-md border border-line-strong bg-panel-raised px-2 py-1 text-xs font-medium whitespace-nowrap text-foreground opacity-0 [box-shadow:var(--shadow-raised)] group-hover/update:opacity-100 group-focus/update:opacity-100 max-narrow:left-0 max-narrow:translate-x-0"
        aria-hidden="true"
      >
        {message}
      </span>
    </span>
  );
}

function Frame({ username, onLogout, error, children }: Omit<ShellProps, 'connections'>) {
  const route = useRoute();
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);
  const { candidatesCount: count, overview } = useLive();

  // After a route change, keyboard and screen reader users start at the new page rather than in the rail.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    main.current?.focus();
  }, [route]);

  return (
    // On a phone the rail's row holds nothing but the fixed bottom bar: a short page must not stretch it above the top bar.
    <div className="grid min-h-screen grid-cols-[var(--rail-width)_minmax(0,1fr)] max-narrow:grid-cols-[minmax(0,1fr)] max-narrow:content-start">
      <a
        className="absolute top-2 left-2 z-10 -translate-y-[200%] rounded-md bg-primary px-3 py-2 text-body font-semibold text-primary-foreground no-underline focus:translate-y-0"
        href="#contenu"
      >
        Skip to content
      </a>
      <aside className="sticky top-0 z-[6] flex h-screen flex-col border-r border-line bg-sidebar max-narrow:static max-narrow:h-auto max-narrow:border-r-0">
        <Link className="grid min-h-(--topbar-height) place-items-center bg-primary text-primary-foreground no-underline hover:bg-primary-hover max-narrow:hidden" to="/">
          <span className="grid place-items-center">
            <BrandIcon className="size-5 stroke-[2.2]" />
          </span>
          <span className="sr-only">Allegarr</span>
        </Link>
        {/* Eight words do not fit side by side on a phone: under 32em the bottom bar takes two rows of four. */}
        <nav
          className="flex flex-col max-narrow:fixed max-narrow:inset-x-0 max-narrow:bottom-0 max-narrow:z-[5] max-narrow:flex-row max-[32em]:grid max-[32em]:grid-cols-4 max-narrow:border-t max-narrow:border-line max-narrow:bg-sidebar max-narrow:pr-[env(safe-area-inset-right)] max-narrow:pb-[env(safe-area-inset-bottom)] max-narrow:pl-[env(safe-area-inset-left)]"
          aria-label="Main navigation"
        >
          {NAV.map(({ to, label, short, Icon, group }) => (
            <Fragment key={to}>
              {group && <span className="mx-3 my-2 block border-t border-line max-narrow:hidden" aria-hidden="true" />}
              <Link
                className="group/nav relative grid min-h-11 place-items-center text-muted-foreground no-underline hover:bg-fill hover:text-foreground aria-[current=page]:bg-nav-current aria-[current=page]:text-accent aria-[current=page]:shadow-[inset_2px_0_0_var(--accent)] max-narrow:min-h-15 max-[32em]:min-h-13 max-[32em]:focus-visible:-outline-offset-2 max-narrow:min-w-0 max-narrow:flex-1 max-narrow:grid-flow-row max-narrow:content-center max-narrow:justify-items-center max-narrow:gap-0.5 max-narrow:px-0.5 max-narrow:pt-2 max-narrow:pb-1.5 max-narrow:text-center max-narrow:text-2xs max-narrow:leading-[1.2] max-narrow:aria-[current=page]:shadow-[inset_0_2px_0_var(--accent)] forced-colors:aria-[current=page]:underline forced-colors:aria-[current=page]:decoration-2 forced-colors:aria-[current=page]:underline-offset-4"
                to={to}
                {...(route === to || (to === '/completion' && route === '/completion/selection') || (to === '/remplacements' && (route === '/en-cours' || route === '/termines')) ? { 'aria-current': 'page' as const } : {})}
              >
                <Icon className="size-[18px]" />
                <span
                  className={cn(
                    'pointer-events-none absolute top-1/2 left-[calc(100%+6px)] z-[8] -translate-y-1/2 rounded-md border border-line-strong bg-panel-raised px-2 py-1 text-xs font-medium whitespace-nowrap text-foreground opacity-0 [box-shadow:var(--shadow-raised)] group-hover/nav:opacity-100 group-focus-visible/nav:opacity-100',
                    short ? 'max-narrow:sr-only' : 'max-narrow:static max-narrow:translate-y-0 max-narrow:rounded-none max-narrow:border-0 max-narrow:bg-transparent max-narrow:p-0 max-narrow:text-[length:inherit] max-narrow:font-[weight:inherit] max-narrow:leading-[inherit] max-narrow:text-inherit max-narrow:opacity-100 max-narrow:shadow-none',
                  )}
                >
                  {label}
                </span>
                {short && (
                  <span className="hidden max-narrow:inline" aria-hidden="true">
                    {short}
                  </span>
                )}
                {to === '/remplacements' && count > 0 && (
                  <>
                    <span
                      className="absolute top-1.5 right-1 rounded-sm bg-primary px-1 text-[0.625rem] leading-[1.6] font-semibold text-primary-foreground max-narrow:top-1 max-narrow:right-auto max-narrow:left-[calc(50%+6px)]"
                      aria-hidden="true"
                    >
                      {formatNumber(count)}
                    </span>
                    <span className="sr-only">{plural(count, 'possible replacement', 'possible replacements')}</span>
                  </>
                )}
              </Link>
            </Fragment>
          ))}
        </nav>
        <div data-slot="rail-foot" className="mt-auto max-narrow:hidden">
          <p className="sr-only">Allegarr v{__APP_VERSION__}</p>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-[4] flex min-h-(--topbar-height) items-center justify-between gap-4 border-b border-line bg-panel px-4 narrow:max-mid:static narrow:max-mid:flex-wrap narrow:max-mid:gap-x-4 narrow:max-mid:gap-y-0 narrow:max-mid:py-2 max-narrow:static max-narrow:min-h-0 max-narrow:flex-wrap max-narrow:gap-x-3 max-narrow:gap-y-2 max-narrow:py-2">
          <div className="flex flex-none items-center gap-1.5">
            <p className="text-lead font-medium whitespace-nowrap text-foreground" aria-hidden="true">
              Allegarr <small className="ml-0.5 text-2xs font-normal text-text-dim">v{__APP_VERSION__}</small>
            </p>
            {overview.state.status === 'ready' && overview.state.data.newerVersion && <UpdateMark version={overview.state.data.newerVersion} />}
          </div>
          <div className="flex min-w-0 flex-1 items-center justify-center gap-5 self-stretch border-l border-line pl-4 *:min-w-0 narrow:max-mid:order-3 narrow:max-mid:flex-[1_1_100%] narrow:max-mid:justify-start narrow:max-mid:border-l-0 narrow:max-mid:pt-2 narrow:max-mid:pl-0 max-narrow:order-3 max-narrow:flex-[1_1_100%] max-narrow:justify-start max-narrow:gap-3 max-narrow:border-l-0 max-narrow:pl-0">
            <Storage />
            <ScanChip />
          </div>
          <div className="flex flex-none items-center gap-4 narrow:max-mid:ml-auto max-narrow:ml-auto max-narrow:gap-3">
            {overview.state.status === 'ready' && <ServiceList services={overview.state.data.services} />}
            <div className="flex items-center gap-2 self-stretch border-l border-line pl-4 max-narrow:border-l-0 max-narrow:pl-0">
              <span className="min-w-0 text-xs break-words text-foreground max-wide:hidden">{username}</span>
              <Button
                variant="ghost"
                size="sm"
                className="min-h-[26px] border-transparent bg-transparent text-accent hover:not-disabled:bg-fill hover:not-disabled:text-accent max-narrow:min-h-11 max-narrow:min-w-11"
                type="button"
                onClick={onLogout}
              >
                <LogoutIcon className="hidden max-narrow:block" />
                <span className="max-narrow:sr-only">Sign out</span>
              </Button>
            </div>
          </div>
        </header>
        {error && (
          <AlertText variant="error" className="mt-4 max-w-page max-narrow:mx-4 max-narrow:mt-3" role="alert">
            {error}
          </AlertText>
        )}
        <main
          id="contenu"
          ref={main}
          tabIndex={-1}
          aria-labelledby={PAGE_TITLE_ID}
          className="mx-auto w-full max-w-page px-4 pt-4 pb-8 focus:outline-none max-narrow:px-3 max-narrow:pb-[calc(88px+var(--space-6)+env(safe-area-inset-bottom))]"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
