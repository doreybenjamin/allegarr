import { useId, useRef, useState } from 'react';
import type { ReplacementView, ScanBatchesResponse } from '../../shared/types.js';
import { takeRequestedActivityResult, takeRequestedActivityTab } from '../activity.js';
import { Await } from '../components/Await.js';
import { BatchList } from '../components/BatchList.js';
import { Pager } from '../components/Pager.js';
import { PageHeading } from '../components/PageHeading.js';
import { ScanStrip } from '../components/ScanStrip.js';
import { ScanBanner } from '../components/ScanBanner.js';
import { FinishedLine, StateWithProgress } from '../components/ReplacementStatus.js';
import { Tabs } from '../components/Tabs.js';
import { isActive } from '../replacements.js';
import { usePolled } from '../usePolled.js';
import { Empty, EmptyTitle } from '@/components/ui/empty.js';
import { Label } from '@/components/ui/label.js';
import { NativeSelect } from '@/components/ui/native-select.js';
import { titleName } from '@/lib/classes.js';
import { StatusLine, StatusList } from '../components/Status.js';

const PAGE_SIZE = 20;

const TABS = [
  { id: 'scans', label: 'Scans' },
  { id: 'remplacements', label: 'Replacements' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const RESULTS = [
  { id: 'all', label: 'All results' },
  { id: 'replaced', label: 'Replaced' },
  { id: 'failed', label: 'Failures' },
  { id: 'abandoned', label: 'Abandoned' },
  { id: 'active', label: 'In progress' },
] as const;
type Result = (typeof RESULTS)[number]['id'];

/** A page of a list: moving on puts the focus back on the heading of the list, so the keyboard starts at the top of it. */
function usePaging() {
  const [offset, setOffset] = useState(0);
  const head = useRef<HTMLHeadingElement>(null);
  const go = (next: number) => {
    setOffset(next);
    head.current?.focus();
    head.current?.scrollIntoView?.({ block: 'start' });
  };
  return { offset, setOffset, go, head };
}

function Scans() {
  const { offset, go, head } = usePaging();
  const load = usePolled<ScanBatchesResponse>(`/api/activity/batches?limit=${PAGE_SIZE}&offset=${offset}`);
  return (
    <section aria-labelledby="scans-title">
      <h2 id="scans-title" ref={head} tabIndex={-1}>
        Scan batches
      </h2>
      <p className="mb-2 max-w-none text-body text-muted-foreground">Each batch keeps title details for the last 30 batches.</p>
      <Await load={load}>
        {(data) =>
          data.total === 0 ? (
            <Empty>
              <EmptyTitle>No scan batches</EmptyTitle>
              <p>The scan runs at night, or on demand with “Scan movies” and “Scan series”. Each batch will appear here.</p>
            </Empty>
          ) : (
            <>
              {offset === 0 && <ScanStrip batches={data.batches} />}
              <BatchList batches={data.batches} />
              <Pager
                label="Scan batch pages"
                from={offset + 1}
                to={offset + data.batches.length}
                total={data.total}
                canPrev={offset > 0}
                canNext={offset + PAGE_SIZE < data.total}
                onPrev={() => go(Math.max(0, offset - PAGE_SIZE))}
                onNext={() => go(offset + PAGE_SIZE)}
              />
            </>
          )
        }
      </Await>
    </section>
  );
}

function History() {
  const { offset, setOffset, go, head } = usePaging();
  const [result, setResult] = useState<Result>(() => takeRequestedActivityResult() ?? 'all');
  const selectId = useId();
  // One line more than the page tells whether there is a next one.
  const load = usePolled<ReplacementView[]>(`/api/replacements?limit=${PAGE_SIZE + 1}&offset=${offset}${result === 'all' ? '' : `&result=${result}`}`);
  return (
    <section aria-labelledby="history-title">
      <h2 id="history-title" ref={head} tabIndex={-1}>
        Replacement history
      </h2>
      <div className="mt-3 mb-4 flex max-w-none items-center gap-2">
        <Label htmlFor={selectId} className="font-medium text-muted-foreground">Result</Label>
        <NativeSelect
          id={selectId}
          className="min-h-10 border-line-strong"
          value={result}
          onChange={(e) => {
            setResult(e.target.value as Result);
            setOffset(0);
          }}
        >
          {RESULTS.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </NativeSelect>
      </div>
      <Await load={load}>
        {(all) => {
          const page = all.slice(0, PAGE_SIZE);
          if (page.length === 0) {
            return (
              <Empty>
                <EmptyTitle>{result === 'all' ? 'No replacements' : 'No replacements in this result'}</EmptyTitle>
                <p>{result === 'all' ? 'Every replacement started, successful or not, stays listed here.' : 'Change the result to see others.'}</p>
              </Empty>
            );
          }
          return (
            <>
              <StatusList>
                {page.map((item) =>
                  isActive(item) ? (
                    <StatusLine key={item.id}>
                      <span data-slot="title-name" className={titleName}>{item.title}</span>
                      <StateWithProgress item={item} tone={item.state === 'needs_confirmation' ? 'warn' : 'running'} />
                    </StatusLine>
                  ) : (
                    <FinishedLine key={item.id} item={item} />
                  ),
                )}
              </StatusList>
              <Pager
                label="Pages de l’historique"
                from={offset + 1}
                to={offset + page.length}
                canPrev={offset > 0}
                canNext={all.length > PAGE_SIZE}
                onPrev={() => go(Math.max(0, offset - PAGE_SIZE))}
                onNext={() => go(offset + PAGE_SIZE)}
              />
            </>
          );
        }}
      </Await>
    </section>
  );
}

/** What the scan did, batch by batch, and every replacement ever started. */
export function Activity() {
  const [tab, setTab] = useState<TabId>(() => takeRequestedActivityTab() ?? 'scans');
  return (
    <>
      <PageHeading>Activity</PageHeading>
      <ScanBanner />
      <Tabs label="Activity type" tabs={TABS} value={tab} onChange={setTab}>
        {tab === 'scans' ? <Scans /> : <History />}
      </Tabs>
    </>
  );
}
