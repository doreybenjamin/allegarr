import { useRef, useState } from 'react';
import type { ReplacementView } from '../../shared/types.js';
import { api } from '../api.js';
import { formatBytes, formatDateTime, formatPercent, formatScore, SERVICE_NAME } from '../format.js';
import { abandonNote, isActive, monitoringNote, oldTorrentNote, redownloadWarning, stateSentence } from '../replacements.js';
import { messageOf } from '../useLoad.js';
import { Breakable } from './Breakable.js';
import { ConfirmBlock } from './ConfirmBlock.js';
import { Button } from '@/components/ui/button.js';
import { Card } from '@/components/ui/card.js';
import { Progress } from '@/components/ui/progress.js';
import { AlertText } from '@/components/ui/alert.js';
import { hint, releaseName, titleName, warnText } from '@/lib/classes.js';
import { cn } from '@/lib/utils.js';
import { StatusDetail, StatusLine, StatusList, StatusState, type StatusTone } from './Status.js';

/** How many finished replacements the Finished page shows. */
export const FINISHED_SHOWN = 20;

/** A text of the service, quoted as it came and said to be its words. */
export const serviceQuote = (item: ReplacementView): string | null => (item.serviceMessage ? `Message from ${SERVICE_NAME[item.service]}: ${item.serviceMessage}` : null);

/** What a line says after its state: a text of the service, shown as it came, or what an abandon leaves behind. */
function Extra({ item, showQuote = true }: { item: ReplacementView; showQuote?: boolean }) {
  const quote = showQuote ? serviceQuote(item) : null;
  const monitoring = monitoringNote(item);
  const oldTorrent = oldTorrentNote(item);
  return (
    <>
      {monitoring && <StatusDetail className={item.monitoring === 'failed' ? warnText : undefined}>{monitoring}</StatusDetail>}
      {oldTorrent && <StatusDetail className={item.oldTorrent === 'failed' ? warnText : undefined}>{oldTorrent}</StatusDetail>}
      {item.state === 'abandoned' && <StatusDetail>{abandonNote(item.service)}</StatusDetail>}
      {quote && (
        <details className="mt-1 flex-[1_1_100%]">
          <summary className="w-fit cursor-pointer text-xs text-muted-foreground">Details</summary>
          <p className="mt-1 text-xs text-text-dim">{quote}</p>
        </details>
      )}
    </>
  );
}

/** The state of a line, with the bar of its download when the service gives its size. */
export function StateWithProgress({ item, tone }: { item: ReplacementView; tone: StatusTone }) {
  const progress = item.state === 'downloading' ? item.progress : null;
  return (
    <StatusState tone={tone}>
      {stateSentence(item)}
      {progress !== null && (
        <Progress className="mt-2 h-1 w-40 max-w-full" max={1} value={progress} aria-label={`Downloading ${item.title}, ${formatPercent(Math.floor(progress * 100))}`} />
      )}
    </StatusState>
  );
}

function ActiveLine({ item }: { item: ReplacementView }) {
  const tone: StatusTone = item.state === 'replaced' ? 'ok' : item.state === 'failed' ? 'bad' : item.state === 'abandoned' ? '' : 'running';
  return (
    <StatusLine>
      <span data-slot="title-name" className={titleName}>{item.title}</span>
      <StateWithProgress item={item} tone={tone} />
      {item.releaseTitle && (
        <span className={releaseName} data-slot="release-name" title={item.releaseTitle}>
          <Breakable text={item.releaseTitle} />
        </span>
      )}
      <Extra item={item} />
    </StatusLine>
  );
}

function NeedsConfirmation({ item, onChanged, onDone }: { item: ReplacementView; onChanged: () => void; onDone: (message: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const force = useRef<HTMLButtonElement>(null);

  async function send(action: 'force' | 'abandon') {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/replacements/${item.id}/${action}`, { method: 'POST' });
      // The panel goes at the next read.
      onDone(`${action === 'force' ? 'Forced import started' : 'Abandon recorded'} : ${item.title}`);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
      setAsking(false);
      onChanged();
    }
  }

  return (
    <article data-slot="to-confirm" className="mb-3 flex flex-col gap-2 rounded-lg border border-warn-line bg-panel p-4">
      <h3 className={cn(titleName, 'text-lead')}>{item.title}</h3>
      <p>
        <StatusState tone="warn">
        {item.canForce
          ? 'Your decision is needed: Allegarr did not force the import on its own.'
          : 'This download cannot be imported: only abandoning is possible.'}
        </StatusState>
      </p>
      {item.reason && <p>{item.reason}</p>}
      <dl className="my-1 flex flex-wrap gap-x-8 gap-y-2">
        {[
          ['Announced score', item.announcedScore],
          ['Actual score', item.realScore],
          ['Profile minimum', item.minScore],
        ].map(([label, score]) => (
          <div key={label as string}>
            <dt className="text-hint text-muted-foreground">{label}</dt>
            <dd className="m-0 text-[1.125rem] font-bold">{formatScore(score as number | null)}</dd>
          </div>
        ))}
      </dl>
      {item.receivedFiles.length > 0 && (
        <ul className="m-0 list-none p-0">
          {item.receivedFiles.map((file) => (
            <li key={file.name} className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 border-t border-row-line py-1.5">
              <span className={cn(releaseName, 'min-w-0 flex-[1_1_280px]')} title={file.name}>
                <Breakable text={file.name} />
              </span>
              {/* One file: its score is the real score above. Several: each says its own, the real one being the lowest. */}
              <span className={cn(hint, 'whitespace-nowrap')}>{item.receivedFiles.length > 1 ? `${formatBytes(file.sizeBytes)} · score ${formatScore(file.score)}` : formatBytes(file.sizeBytes)}</span>
              {file.excludedReason ? <span className={cn(warnText, 'basis-full text-muted-foreground')}>{file.excludedReason}</span> : <span className={cn(hint, 'basis-full')}>Imported if you force import</span>}
            </li>
          ))}
        </ul>
      )}
      {item.redownloadRisk && <p className={warnText}>{redownloadWarning(item.service)}</p>}
      {error && (
        <AlertText variant="error" className="mb-3" role="alert">
          {error}
        </AlertText>
      )}
      <div data-slot="actions" className="flex flex-wrap items-center gap-3">
        {item.canForce && (
          <Button ref={force} size="sm" type="button" disabled={busy || asking} onClick={() => setAsking(true)}>
            Force import
          </Button>
        )}
        <Button variant="secondary" size="sm" type="button" disabled={busy || asking} onClick={() => void send('abandon')}>
          Abandon, keep the old file
        </Button>
      </div>
      <p className={hint}>{`Abandoning leaves the old file in place. ${abandonNote(item.service)}`}</p>
      {/* The service's own words, as they came: after the choice, for whoever wants the detail. */}
      {item.serviceMessage && <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-hint text-muted-foreground">{serviceQuote(item)}</p>}
      {asking && (
        <ConfirmBlock
          className="mt-2 rounded-none border-0 border-t border-line bg-transparent px-0 pt-4 pb-0"
          label={`Confirm forced import of ${item.title}`}
          confirmLabel="Yes, force import"
          busy={busy}
          onConfirm={() => void send('force')}
          onCancel={() => {
            setAsking(false);
            // Enabled again only once this render is done.
            queueMicrotask(() => force.current?.focus());
          }}
        >
          <p>The old file will be replaced by received files that are not excluded, despite their score. Excluded files are not imported. This action cannot be undone.</p>
        </ConfirmBlock>
      )}
    </article>
  );
}

interface ReplacementStatusProps {
  list: ReplacementView[];
  /** Finished replacements that were followed here keep their place until the page is left. */
  followed: ReadonlySet<number>;
  stale: boolean;
  onChanged: () => void;
  /** An action went through. */
  onDone: (message: string) => void;
}

/** Replacements under way, the ones that wait for the user first. The ended ones are on their own page. */
export function ReplacementStatus({ list, followed, stale, onChanged, onDone }: ReplacementStatusProps) {
  const current = list.filter((r) => isActive(r) || followed.has(r.id));
  const toConfirm = current.filter((r) => r.state === 'needs_confirmation');
  const others = current.filter((r) => r.state !== 'needs_confirmation');

  return (
    <Card variant="block" className="max-w-none" aria-labelledby="running-title">
      <h2 id="running-title" className="mb-4">Replacements in progress</h2>
      {stale && <p className="text-warn">Could not refresh: last known data.</p>}
      {current.length === 0 && <p className={hint}>No replacements in progress.</p>}
      {toConfirm.map((item) => (
        <NeedsConfirmation key={item.id} item={item} onChanged={onChanged} onDone={onDone} />
      ))}
      {others.length > 0 && (
        <StatusList>
          {others.map((item) => (
            <ActiveLine key={item.id} item={item} />
          ))}
        </StatusList>
      )}
    </Card>
  );
}

export function FinishedLine({ item, showQuote = true }: { item: ReplacementView; showQuote?: boolean }) {
  const tone: StatusTone = item.state === 'replaced' ? 'ok' : item.state === 'failed' ? 'bad' : '';
  const old = item.oldSizeBytes !== null && item.newSizeBytes !== null ? `${formatBytes(item.oldSizeBytes)} → ${formatBytes(item.newSizeBytes)}` : null;
  return (
    <StatusLine>
      <span data-slot="title-name" className={titleName}>{item.title}</span>
      <StatusState tone={tone}>{stateSentence(item)}</StatusState>
      <StatusDetail>
        <span>{formatDateTime(item.updatedAt)}</span>
        {item.indexer && <span>{item.indexer}</span>}
        {old && <span>{old}</span>}
      </StatusDetail>
      <Extra item={item} showQuote={showQuote} />
    </StatusLine>
  );
}
