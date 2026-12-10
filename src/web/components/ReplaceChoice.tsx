import { useRef, useState, type ReactNode } from 'react';
import type { CandidateChoiceView, CandidateTitleView } from '../../shared/types.js';
import { formatBytes, formatTrackerRatio, formatScore, formatScoreRange, SERVICE_NAME } from '../format.js';
import { redownloadWarning, stopMonitoringHint, stopMonitoringLabel, type ChoiceStatus, type ReplaceOptions } from '../replacements.js';
import { Checkbox } from './Checkbox.js';
import { ConfirmBlock } from './ConfirmBlock.js';
import { ReplacementsIcon, WarnIcon } from './icons.js';
import { ratioLevelText } from './RatioImpact.js';
import { Button } from '@/components/ui/button.js';
import { warnText } from '@/lib/classes.js';
import { cn } from '@/lib/utils.js';
import { Role } from './Role.js';

/**
 * The announced score of a choice. The current one is in the card header, said once; the accessible name still pairs them,
 * since a screen reader does not see the header beside each choice. "Announced score" stays out of the text: the page explains it once.
 */
export function ScoreCell({ title, choice }: { title: CandidateTitleView; choice: CandidateChoiceView }) {
  const { min, max } = title.currentScore;
  const range = min !== null && max !== null && min !== max;
  const label = `Announced score ${formatScore(choice.score)}, current ${formatScoreRange(title.currentScore)}${range ? ', depending on episodes' : ''}${choice.lowerScore ? ', lower score' : ''}`;
  return (
    <span data-slot="score" className="inline-flex items-center" aria-label={label}>
      <Role kind="note" plain>
        Score <b className={cn('font-semibold', choice.lowerScore ? 'text-bad' : 'text-foreground')}>{formatScore(choice.score)}</b>
      </Role>
      {choice.lowerScore && (
        <Role kind="warn" plain>
          <WarnIcon />
          Lower score
        </Role>
      )}
    </span>
  );
}

const statusText: Record<ChoiceStatus, string> = { sending: 'Checking…', started: 'Started' };

interface ConfirmReplaceProps {
  title: CandidateTitleView;
  choice: CandidateChoiceView;
  onConfirm: (options: ReplaceOptions) => void;
  onCancel: () => void;
}

/** The confirmation every replacement asks before anything starts: what is downloaded, what is replaced, and what a lower score risks. */
function ConfirmReplace({ title, choice, onConfirm, onCancel }: ConfirmReplaceProps) {
  // Offered where the service could download a heavier version later, and checked: that is what the user wants from a lighter file.
  const [stopMonitoring, setStopMonitoring] = useState(true);
  // A freeleech download costs no ratio: the old torrent need not keep seeding. Offered, checked; its files only when asked.
  const [removeOldTorrent, setRemoveOldTorrent] = useState(true);
  const [removeOldFiles, setRemoveOldFiles] = useState(false);
  return (
    <ConfirmBlock
      label={`Confirm replacement of ${title.title}`}
      confirmLabel={choice.lowerScore ? 'Replace anyway' : 'Start replacement'}
      onConfirm={() =>
        onConfirm({ stopMonitoring: choice.redownloadRisk && stopMonitoring, removeOldTorrent: choice.freeleech && removeOldTorrent, removeOldFiles: choice.freeleech && removeOldTorrent && removeOldFiles })
      }
      onCancel={onCancel}
    >
      <p>
        {`Allegarr downloads “${choice.releaseTitle}” (${formatBytes(choice.sizeBytes)}) via ${SERVICE_NAME[title.service]}. The current file (${formatBytes(title.sizeBytes)}) is only replaced once the new one is received and imported: ${choice.gainBytes < 0 ? `expected extra weight ${formatBytes(-choice.gainBytes)}` : `expected savings ${formatBytes(choice.gainBytes)}`}.`}
      </p>
      {choice.freeleech && <p>{`Freeleech: this download does not count toward your ratio on ${choice.indexer}.`}</p>}
      {!choice.freeleech && choice.downloadCostBytes !== null && choice.downloadCostBytes > 0 && choice.ratioImpact && (
        <p className={choice.ratioImpact.level === 'below' ? warnText : undefined}>
          {`Your ratio on ${choice.indexer} would go from ${formatTrackerRatio(choice.ratioImpact.before)} to ${formatTrackerRatio(choice.ratioImpact.after)} (${ratioLevelText(choice.ratioImpact)}${choice.ratioImpact.stale ? ', to verify: your entry is old' : ''}).`}
        </p>
      )}
      {!choice.freeleech && choice.downloadCostBytes !== null && choice.downloadCostBytes > 0 && !choice.ratioImpact && (
        <p>{`On ${choice.indexer}, this download counts as ${formatBytes(choice.downloadCostBytes)} downloaded toward your ratio.`}</p>
      )}
      {choice.lowerScore && (
        <p className={warnText}>{`The announced score of this release (${formatScore(choice.score)}) is lower than the current score (${formatScoreRange(title.currentScore)}).`}</p>
      )}
      {choice.freeleech && (
        <div className="my-3">
          <Checkbox
            label="Remove the old torrent from qBittorrent when done"
            hint="Only once the new file is imported, and only the torrent that brought the current file, within cleanup categories."
            checked={removeOldTorrent}
            onCheckedChange={(checked) => setRemoveOldTorrent(checked)}
          />
          {removeOldTorrent && (
            <Checkbox
              label="Also delete its downloaded files"
              hint="Frees space in the download folder. Leave unchecked if Radarr or Sonarr import by move rather than hard link."
              checked={removeOldFiles}
              onCheckedChange={(checked) => setRemoveOldFiles(checked)}
            />
          )}
        </div>
      )}
      {choice.redownloadRisk && (
        <>
          <p className={warnText}>{redownloadWarning(title.service)}</p>
          <Checkbox label={stopMonitoringLabel(title.service)} hint={stopMonitoringHint(title.service)} checked={stopMonitoring} onCheckedChange={(checked) => setStopMonitoring(checked)} />
        </>
      )}
    </ConfirmBlock>
  );
}

interface ReplaceRowProps {
  title: CandidateTitleView;
  choice: CandidateChoiceView;
  status: ChoiceStatus | undefined;
  onReplace: (title: CandidateTitleView, choice: CandidateChoiceView, options: ReplaceOptions) => void;
  /** The table row, given its action button. */
  children: (button: ReactNode) => ReactNode;
  /** The confirmation held by a parent, so that it outlives this row: a folded title and its opened choices share it. */
  confirmation?: { open: boolean; set: (open: boolean) => void };
  /** Filled orange only when this choice is the one that frees space. A heavier or out-of-range pick stays an outline. */
  primary?: boolean;
  /** A further choice stays the small control. The lead choice takes the full pill. */
  compact?: boolean;
}

/**
 * A row with its Replace… button, disabled once started. The button only opens a confirmation in a row of its own; nothing
 * starts before it is confirmed.
 */
export function ReplaceRow({ title, choice, status, onReplace, children, confirmation, primary = true, compact = true }: ReplaceRowProps) {
  const [own, setOwn] = useState(false);
  const confirming = confirmation ? confirmation.open : own;
  const setConfirming = confirmation ? confirmation.set : setOwn;
  const button = useRef<HTMLButtonElement>(null);
  const text = status ? statusText[status] : 'Replace…';
  const weight = choice.gainBytes < 0 ? `${formatBytes(-choice.gainBytes)} heavier` : `${formatBytes(choice.gainBytes)} saved`;
  const marks = [choice.outOfRange ? 'out of range' : '', choice.lowerScore ? 'lower score' : ''].filter(Boolean);
  const close = () => {
    setConfirming(false);
    button.current?.focus();
  };
  return (
    <>
      {children(
        <Button
          ref={button}
          variant={choice.lowerScore || !primary ? 'secondary' : 'default'}
          size={compact ? 'sm' : 'default'}
          className="min-w-24 max-narrow:w-full"
          type="button"
          disabled={status !== undefined}
          aria-label={`${text} ${title.title}, ${weight}${marks.length ? `, ${marks.join(', ')}` : ''}, ${choice.indexer}, ${choice.releaseTitle}`}
          onClick={() => {
            setConfirming(true);
          }}
        >
          {status === undefined && <ReplacementsIcon />}
          {text}
        </Button>,
      )}
      {confirming && (
        <div className="mt-3 grid grid-cols-1 grid-rows-[1fr] motion-safe:animate-confirm-open">
          <div className="min-h-0 overflow-hidden">
            <ConfirmReplace
              title={title}
              choice={choice}
              onConfirm={(options) => {
                close();
                onReplace(title, choice, options);
              }}
              onCancel={close}
            />
          </div>
        </div>
      )}
    </>
  );
}
