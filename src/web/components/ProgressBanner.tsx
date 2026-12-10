import type { ScanProgress, Service } from '../../shared/types.js';
import { formatDateTime, formatNumber, formatPercent, formatTime, formatWhen, plural } from '../format.js';
import { useState } from 'react';
import { ConfirmBlock } from './ConfirmBlock.js';
import { PauseIcon, PlayIcon, StopIcon, WarnIcon } from './icons.js';
import { ScanNowButton } from './ScanNowButton.js';
import { Button } from '@/components/ui/button.js';
import { Progress } from '@/components/ui/progress.js';
import { cn } from '@/lib/utils.js';

const MANUAL_NAME: Record<Service, string> = { radarr: 'Manual movie scan', sonarr: 'Manual series scan' };

function stateText(state: ScanProgress['state']): string {
  switch (state.kind) {
    case 'scanning': {
      const at = formatTime(state.nextSearchAt);
      const name = state.manual ? (state.service ? MANUAL_NAME[state.service] : 'Manual movie and series scan') : 'Night scan';
      const progress = `${name} : ${formatNumber(state.processed)} / ${formatNumber(state.planned)} titles`;
      return at ? `${progress}. Next search at ${at}` : progress;
    }
    case 'waiting': {
      const when = formatWhen(state.nextWindowAt);
      return when ? `Next scan: ${when}` : 'Next scan: soon';
    }
    case 'running':
      return `Scan in progress: ${state.title}`;
    case 'paused':
      if (state.reason === 'errors') return state.detail ? `Scan paused after errors : ${state.detail}` : 'Scan paused after errors';
      return 'Scan paused';
  }
}

interface ProgressBannerProps {
  progress: ScanProgress;
  onPause: () => void;
  onResume: () => void;
  /** Ends the batch in progress for good (a pause only suspends it). Offered while a batch is open. */
  onStop?: () => void;
  /** Starts one manual batch now, on films, on series or (no service) on both. Offered only while the scan waits for its window. */
  onScanNow?: (service?: Service) => void;
  /** The connected services: they decide what the scan button offers. */
  scanServices?: Service[];
  busy: boolean;
  /** A short remark when the last read or action failed. */
  note?: string | null | undefined;
}

/**
 * Slim scan status shown above the pages. Only the state sentence is a live region: the rest changes too often to be read
 * out. Titles and details come from outside: they are rendered as text only.
 */
export function ProgressBanner({ progress, onPause, onResume, onStop, onScanNow, scanServices = [], busy, note }: ProgressBannerProps) {
  const { scanned, total, percent, lastBatch, state } = progress;
  const stalled = state.kind === 'paused' && state.reason === 'errors';
  const finished = lastBatch?.finishedAt ? formatDateTime(lastBatch.finishedAt) : '';
  const paused = state.kind === 'paused';
  const sentence = stateText(state);
  const [stopping, setStopping] = useState(false);
  const canStop = progress.stoppable && onStop !== undefined;
  return (
    <div className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border border-line bg-panel px-4 py-3 text-xs text-muted-foreground max-narrow:p-3">
      <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-2 max-narrow:flex-[1_1_200px]">
        <div className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-semibold text-foreground">{`${formatNumber(scanned)} / ${formatNumber(total)} titles scanned (${formatPercent(percent)})`}</span>
          <Progress className="w-40 flex-none max-narrow:w-auto max-narrow:flex-[1_1_80px]" aria-label="Scan progress" value={scanned} max={Math.max(total, 1)} />
          <span className={cn('min-w-0 text-foreground [overflow-wrap:anywhere] max-narrow:w-full', stalled && 'font-semibold text-bad')} role="status">
            {sentence}
          </span>
          {lastBatch && lastBatch.errors > 0 && (
            // On a phone the last batch is folded away: its errors stay in sight.
            <span data-slot="scan-errors" className="hidden items-center gap-1 font-semibold text-bad max-narrow:inline-flex" title="Errors in the last batch">
              <WarnIcon className="size-[13px]" />
              {plural(lastBatch.errors, 'error', 'errors')}
            </span>
          )}
        </div>
        {(lastBatch || note) && (
          <div className="flex flex-wrap gap-x-4 gap-y-0.5">
            {lastBatch && (
              <span>
                {`Last batch${finished ? ` (${finished})` : ''} : ${formatNumber(lastBatch.processed)} / ${formatNumber(lastBatch.planned)} titles, ${plural(lastBatch.found, 'replacement found', 'replacements found')}`}
                {lastBatch.errors > 0 && (
                  <>
                    {', '}
                    <span className="font-semibold text-bad">{plural(lastBatch.errors, 'error', 'errors')}</span>
                  </>
                )}
              </span>
            )}
            {note && <span className="text-warn">{note}</span>}
          </div>
        )}
      </div>
      <div className="ml-auto flex flex-none flex-wrap justify-end gap-2">
        {onScanNow && state.kind === 'waiting' && <ScanNowButton services={scanServices} busy={busy} onScanNow={onScanNow} />}
        <Button variant="secondary" size="sm" className="min-h-8 flex-none max-narrow:px-3 max-narrow:py-0" type="button" disabled={busy} aria-label={paused ? 'Resume' : 'Pause'} onClick={paused ? onResume : onPause}>
          {paused ? <PlayIcon /> : <PauseIcon />}
          <span className="max-narrow:hidden">{paused ? 'Resume' : 'Pause'}</span>
          <span className="hidden max-narrow:inline">{paused ? 'Resume' : 'Pause'}</span>
        </Button>
        {canStop && (
          <Button variant="secondary" size="sm" className="min-h-8 flex-none max-narrow:px-3 max-narrow:py-0" type="button" disabled={busy || stopping} aria-expanded={stopping} onClick={() => setStopping(true)}>
            <StopIcon />
            Stop
          </Button>
        )}
      </div>
      {canStop && stopping && (
        <div className="flex-[1_1_100%]">
          <ConfirmBlock
            label="Stop the scan?"
            confirmLabel="Stop the scan"
            busy={busy}
            onCancel={() => setStopping(false)}
            onConfirm={() => {
              setStopping(false);
              onStop();
            }}
          >
            <p>The current batch stops for good: remaining titles will not be scanned until the next batch. A search already started runs to completion.</p>
          </ConfirmBlock>
        </div>
      )}
    </div>
  );
}
