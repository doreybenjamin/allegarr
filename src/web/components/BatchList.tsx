import { useId, useState } from 'react';
import type { ScanBatchDetailResponse, ScanBatchView } from '../../shared/types.js';
import { batchLabel, entrySentence } from '../activity.js';
import { formatTime, formatWhen, plural } from '../format.js';
import { useLoad } from '../useLoad.js';
import { Await } from './Await.js';
import { ChevronRightIcon } from './icons.js';
import { titleName } from '@/lib/classes.js';
import { cn } from '@/lib/utils.js';

function Entries({ id }: { id: number }) {
  const load = useLoad<ScanBatchDetailResponse>(`/api/activity/batches/${id}`);
  return (
    <Await load={load}>
      {(data) =>
        data.entries.length === 0 ? (
          <p className="pt-2 text-hint text-muted-foreground">Details are kept only for the last 30 batches, or this batch has not processed any titles yet.</p>
        ) : (
          <ul className="m-0 list-none border-t border-row-line p-0">
            {data.entries.map((entry) => (
              <li key={entry.id} className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.6fr)_auto] gap-x-4 gap-y-0.5 border-b border-row-line py-2 last:border-b-0 max-narrow:grid-cols-[minmax(0,1fr)_auto]">
                <span data-slot="title-name" className={titleName}>{entry.title}</span>
                <span className={cn('text-muted-foreground [overflow-wrap:anywhere] max-narrow:col-span-full max-narrow:row-start-2', entry.result === 'found' && 'font-medium text-ok', entry.result === 'error' && 'font-medium text-bad-text')}>{entrySentence(entry)}</span>
                <span className="text-hint whitespace-nowrap text-text-dim">{formatTime(entry.at)}</span>
              </li>
            ))}
          </ul>
        )
      }
    </Await>
  );
}

function BatchItem({ batch, quietErrors }: { batch: ScanBatchView; quietErrors: boolean }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  return (
    <li className="border-b border-row-line last:border-b-0">
      <button
        className="flex min-h-11 w-full cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 border-0 bg-transparent px-6 py-3 text-left text-foreground hover:bg-row-hover max-narrow:p-3"
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen((o) => !o)}
      >
        <ChevronRightIcon className={cn('text-muted-foreground', open && 'rotate-90')} />
        <span className="font-semibold">{formatWhen(batch.startedAt)}</span>
        <span className="rounded-sm bg-fill px-2 py-px text-body text-muted-foreground">{batch.finishedAt ? batchLabel(batch) : `${batchLabel(batch)}, in progress`}</span>
        <span className="text-muted-foreground">{plural(batch.processed, 'title scanned', 'titles scanned')}</span>
        <span className="text-muted-foreground">{plural(batch.found, 'title with suggestion', 'titles with suggestions')}</span>
        <span className={cn('text-muted-foreground', batch.errors > 0 && !quietErrors && 'font-medium text-bad-text')}>{batch.errors > 0 ? plural(batch.errors, 'error', 'errors') : 'no errors'}</span>
      </button>
      <div id={panel} className="px-4 pb-3" role="region" aria-label={`Details: ${batchLabel(batch)} on ${formatWhen(batch.startedAt)}`} hidden={!open}>
        {open && <Entries id={batch.id} />}
      </div>
    </li>
  );
}

/** Batches of the scan, each folding out to what it did with every title. */
/** `quietErrors` leaves the error count in the muted colour, where the list sits beside others on the overview. */
export function BatchList({ batches, quietErrors = false }: { batches: ScanBatchView[]; quietErrors?: boolean }) {
  return (
    <ul className="m-0 list-none overflow-hidden rounded-lg border border-line bg-panel p-0">
      {batches.map((batch) => (
        <BatchItem key={batch.id} batch={batch} quietErrors={quietErrors} />
      ))}
    </ul>
  );
}
