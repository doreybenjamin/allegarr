import { useState } from 'react';
import type { DiskSpaceResponse, OverviewResponse, ReplacementView, SettingsView } from '../../shared/types.js';
import { ActionNotice } from '../components/ActionNotice.js';
import { Await } from '../components/Await.js';
import { Link } from '../components/Link.js';
import { BestReplacements } from '../components/overview/BestReplacements.js';
import { ServiceAlerts } from '../components/overview/Connections.js';
import { LastReplacements } from '../components/overview/LastReplacements.js';
import { GainCurve } from '../components/GainCurve.js';
import { LibraryMap } from '../components/overview/LibraryMap.js';
import { ScanActivity } from '../components/overview/ScanActivity.js';
import { Stats } from '../components/overview/Stats.js';
import { ChevronRightIcon } from '../components/icons.js';
import { PageHeading } from '../components/PageHeading.js';
import { StateWithProgress } from '../components/ReplacementStatus.js';
import { formatNumber, plural } from '../format.js';
import { useLive } from '../live.js';
import { isActive, useActionNotice, useReplacements } from '../replacements.js';
import { useLoad, type Load } from '../useLoad.js';
import { usePolled } from '../usePolled.js';
import { Button } from '@/components/ui/button.js';
import { BlockHeader, Card } from '@/components/ui/card.js';
import { Empty, EmptyTitle } from '@/components/ui/empty.js';
import { titleName } from '@/lib/classes.js';
import { StatusLine, StatusList } from '../components/Status.js';

function FirstScan() {
  const settings = useLoad<SettingsView>('/api/settings');
  const known = settings.state.status === 'ready' ? settings.state.data : null;
  return (
    <Empty>
      <EmptyTitle>No scan yet</EmptyTitle>
      <p>
        Allegarr scans your library at night in small batches so your indexers are not overloaded. It only searches: nothing is downloaded or deleted without your click.
      </p>
      {known && (
        <p>{`Current window: between ${formatNumber(known.windowStartHour)}:00 and ${formatNumber(known.windowEndHour)}:00 server time, ${plural(known.batchSize, 'title', 'titles')} per night.`}</p>
      )}
      <p>Space to save and the best replacements will appear here over time.</p>
    </Empty>
  );
}

type ReplacementsLoad = { state: Load<ReplacementView[]>; retry: () => void };

/** Shown when a replacement is running, or when that read failed. A quiet load does not invent the section. */
function ActiveList({ load }: { load: ReplacementsLoad }) {
  if (load.state.status === 'loading' || (load.state.status === 'ready' && !load.state.data.some(isActive))) return null;
  return (
    <Card variant="block" className="max-w-none" aria-labelledby="overview-running">
      <BlockHeader>
        <h2 id="overview-running">Replacements in progress</h2>
        {load.state.status === 'ready' && (
          <Button asChild variant="secondary" size="sm">
            <Link to="/en-cours">
              View replacements
            </Link>
          </Button>
        )}
      </BlockHeader>
      <Await load={load}>
        {(list) => (
          <StatusList>
            {list.filter(isActive).map((item) => (
              <StatusLine key={item.id}>
                <span data-slot="title-name" className={titleName}>{item.title}</span>
                <StateWithProgress item={item} tone={item.state === 'needs_confirmation' ? 'warn' : 'running'} />
              </StatusLine>
            ))}
          </StatusList>
        )}
      </Await>
    </Card>
  );
}

/** The gain first: what can be recovered and what was, the state of the connections, then the replacements and the scan behind them. */
export function Overview() {
  const { progress, overview } = useLive();
  const refreshOverview = overview.refresh;
  // A title under replacement leaves the best replacements, and may come back when it ends: they are read again.
  const [bump, setBump] = useState(0);
  const replacements = useReplacements(() => {
    refreshOverview();
    setBump((n) => n + 1);
  });
  const actionNotice = useActionNotice();
  // Optional: the summary never waits for qBittorrent, and shows nothing of it until it is connected.
  const disk = useLoad<DiskSpaceResponse>('/api/disk');

  const neverScanned = progress.state.status === 'ready' && progress.state.data.scanned === 0 && progress.state.data.lastBatch === null;

  return (
    <div>
      <PageHeading ref={actionNotice.head}>Overview</PageHeading>
      <ActionNotice notice={actionNotice.notice} />
      {overview.state.status === 'ready' && <ServiceAlerts services={overview.state.data.services} />}
      <div>
        <div className="empty:hidden">
          <Await load={overview}>
            {(data) => data.library.films.count + data.library.series.count > 0 ? (
              <>
                <Stats data={data} disk={disk.state.status === 'ready' ? disk.state.data : null} />
                <LibraryMap data={data} />
              </>
            ) : null}
          </Await>
        </div>
        <div className="min-w-0">
          <ActiveList load={replacements} />
          <BestReplacements firstScan={neverScanned ? <FirstScan /> : <NothingToPropose />} readAgainOn={bump} />
          {replacements.state.status === 'ready' && <GainCurve list={replacements.state.data} />}
          <details className="group/log mt-3">
            <summary className="flex min-h-11 w-fit max-w-full cursor-pointer list-none items-center gap-2 text-body leading-[1.3] font-semibold [&::-webkit-details-marker]:hidden">
              <ChevronRightIcon className="text-muted-foreground group-open/log:rotate-90 motion-safe:transition-transform motion-safe:duration-[140ms]" />
              The scan and recent replacements
            </summary>
            <div className="mt-4">
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,26rem),1fr))] items-start gap-x-4">
                <ScanActivity />
                <LastReplacements load={replacements} />
              </div>
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}

function NothingToPropose() {
  return (
    <Empty>
      <EmptyTitle>No replacements to suggest</EmptyTitle>
      <p>No clearly lighter release matches your rules right now. The scan continues at night in batches.</p>
    </Empty>
  );
}
