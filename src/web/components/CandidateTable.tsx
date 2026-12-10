import { memo, useState, type ClipboardEvent } from 'react';
import type { CandidateChoiceView, CandidateTitleView } from '../../shared/types.js';
import { api, ApiError } from '../api.js';
import { bytesParts, formatAge, formatBytes, formatDateTime, formatGain, formatNumber, formatScore, formatScoreRange, plural, SERVICE_KIND } from '../format.js';
import { redownloadWarning, type ChoiceStatus, type ReplaceOptions, type ReplaceProblem } from '../replacements.js';
import { messageOf } from '../useLoad.js';
import { Checkbox } from './Checkbox.js';
import { FilmIcon, RescanIcon, SeriesIcon, WarnIcon } from './icons.js';
import { FileTile } from './FileTile.js';
import { RatioImpact } from './RatioImpact.js';
import { Role, type RoleKind } from './Role.js';
import { ReplaceRow, ScoreCell } from './ReplaceChoice.js';
import { SizeBar } from './SizeBar.js';
import { AlertText } from '@/components/ui/alert.js';
import { Button } from '@/components/ui/button.js';
import { releaseName } from '@/lib/classes.js';
import { cn } from '@/lib/utils.js';

/** A line of facts split by a middle dot, the way a sentence reads: a dot after each part but the last. */
const SEPARATED = '[&>:not(:last-child)]:after:mx-[0.45em] [&>:not(:last-child)]:after:text-text-dim [&>:not(:last-child)]:after:content-["·"]';

/** "Max quality": on a wide card it runs on one line with its explanation after it; on a phone it is a pill, or a box when it has an explanation. */
const TOOL_CHECK =
  'mb-0 narrow:min-w-0 narrow:flex-[1_1_0] narrow:grid-cols-[auto_auto_minmax(0,1fr)] narrow:gap-x-3 narrow:[&_p]:col-start-3 narrow:[&_p]:row-start-1 ' +
  'max-narrow:flex max-narrow:min-h-11 max-narrow:items-center max-narrow:gap-x-2 max-narrow:rounded-full max-narrow:border max-narrow:border-line-strong max-narrow:pr-3.5 max-narrow:pl-3 ' +
  'max-narrow:[&_[data-slot=checkbox]]:size-[18px] max-narrow:[&_label]:min-h-0 max-narrow:[&_label]:text-[0.875rem] max-narrow:[&_label]:leading-[1.2] max-narrow:[&_label]:font-medium ' +
  'max-narrow:has-[p]:flex-[1_1_100%] max-narrow:has-[p]:flex-wrap max-narrow:has-[p]:gap-y-0.5 max-narrow:has-[p]:rounded-md max-narrow:has-[p]:px-4 max-narrow:has-[p]:py-3 ' +
  'max-narrow:[&_p]:m-0 max-narrow:[&_p]:basis-full max-narrow:[&_p]:pl-[26px]';

interface CandidateTableProps {
  titles: CandidateTitleView[];
  /** The list is filtered on a tracker: each title says whether the choice shown is its best. */
  trackerFilter?: boolean;
  status: ReadonlyMap<number, ChoiceStatus>;
  problem: ReplaceProblem | null;
  onReplace: (title: CandidateTitleView, choice: CandidateChoiceView, options: ReplaceOptions) => void;
  onRescanned: () => void;
}

/** One card per title: the file as it is, then up to three choices compared by the space they free. */
export function CandidateTable({ titles, trackerFilter = false, status, problem, onReplace, onRescanned }: CandidateTableProps) {
  return (
    <ul className="@container m-0 flex list-none flex-col gap-3 p-0 max-narrow:gap-6">
      {titles.map((title) => (
        <TitleCard key={title.key} title={title} trackerFilter={trackerFilter} status={status} message={problem?.titleKey === title.key ? problem.message : null} onReplace={onReplace} onRescanned={onRescanned} />
      ))}
    </ul>
  );
}

interface TitleCardProps {
  title: CandidateTitleView;
  trackerFilter: boolean;
  status: ReadonlyMap<number, ChoiceStatus>;
  message: string | null;
  onReplace: CandidateTableProps['onReplace'];
  onRescanned: () => void;
}

const TitleCard = memo(function TitleCard({ title, trackerFilter, status, message, onReplace, onRescanned }: TitleCardProps) {
  const [rescanning, setRescanning] = useState(false);
  const [rescanError, setRescanError] = useState<string | null>(null);
  const scanned = title.lastScannedAt ? formatDateTime(title.lastScannedAt) : '';
  const { min, max } = title.currentScore;
  const range = min !== null && max !== null && min !== max;
  const hasChoices = title.choices.length > 0;
  const outOfRange = title.qualityHunt && title.choices.every((c) => c.outOfRange);
  const redownload = title.choices.some((c) => c.redownloadRisk && !c.lowerScore);

  async function rescan(quality?: boolean) {
    setRescanning(true);
    setRescanError(null);
    try {
      const url = `/api/titles/${encodeURIComponent(title.key)}`;
      if (quality === undefined) await api(`${url}/rescan`, { method: 'POST' });
      else await api(`${url}/quality`, { method: 'PUT', body: { enabled: quality } });
      onRescanned();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'TOO_SOON' && e.retryAfterSeconds) setRescanError(`Try again in ${formatNumber(e.retryAfterSeconds)} s.`);
      else setRescanError(messageOf(e));
    } finally {
      setRescanning(false);
    }
  }

  const titleBlock = (
    <h3 className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1">
      <FileTile service={title.service} />
      <span className="text-[1.0625rem] leading-[1.25] font-[650] tracking-[-0.015em] [overflow-wrap:break-word]">{title.title}</span>
      <span data-slot="kind" className="inline-flex min-h-[22px] items-center gap-1 rounded-sm bg-fill px-2 text-xs font-medium text-foreground">
        {title.service === 'radarr' ? <FilmIcon className="size-3.5" /> : <SeriesIcon className="size-3.5" />}
        {SERVICE_KIND[title.service]}
      </span>
    </h3>
  );
  const note = (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
      <p data-slot="candidate-now" className="m-0 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span className={cn('flex flex-wrap items-center text-muted-foreground', SEPARATED)}>
          {/* With a choice, the current size is under the figure ("before → after"); without one, it is said here. */}
          {title.choices.length === 0 && <span>{`${formatBytes(title.sizeBytes)} current`}</span>}
          <CurrentNote score={title.currentScore} range={range} />
          {title.qualityName && (
            <Role kind={qualityRole(title.qualityName)} plain>
              {title.qualityName}
            </Role>
          )}
        </span>
        <span className="text-text-dim">{scanned ? `Scanned on ${scanned}` : 'Never scanned'}</span>
      </p>
      {trackerFilter && (
        <p data-slot="best-on-tracker" className={cn('m-0 basis-full text-xs leading-[1.4]', title.betterElsewhere ? 'text-warn' : 'text-role-gain')}>
          {title.betterElsewhere
            ? `A better choice exists on ${title.betterElsewhere.indexer} (${formatBytes(title.betterElsewhere.gainBytes)} saved).`
            : 'Best choice for the title across all trackers.'}
        </p>
      )}
      {outOfRange && (
        <p className="m-0 basis-full text-xs leading-[1.4] text-muted-foreground" role="status">
          {outOfRangeStatus(title.choices.length)}
        </p>
      )}
      {redownload && (
        <p className="m-0 flex basis-full items-start gap-2 text-xs leading-[1.4] text-muted-foreground">
          <WarnIcon className="mt-px size-3.5 text-warn" />
          {redownloadWarning(title.service)}
        </p>
      )}
      {rescanError && (
        <AlertText variant="error" className="m-0 basis-full" role="alert">
          {rescanError}
        </AlertText>
      )}
      {message && (
        <AlertText variant="error" className="m-0 basis-full" role="alert">
          {message}
        </AlertText>
      )}
    </div>
  );
  const tools = (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 narrow:justify-between', hasChoices ? 'justify-start border-t border-line bg-panel-head px-4 py-2 max-narrow:gap-2 max-narrow:p-4' : 'justify-end')}>
      {title.service === 'radarr' && (
        <Checkbox
          className={TOOL_CHECK}
          label="Max quality"
          hint="Look for good quality for this movie, even if it weighs more."
          checked={title.qualityHunt}
          disabled={rescanning}
          onCheckedChange={(checked) => void rescan(checked)}
        />
      )}
      <Button
        variant="ghost"
        className={cn('narrow:ml-auto max-narrow:border-line-strong max-narrow:px-3.5', rescanning && 'motion-safe:[&_svg]:animate-rescan-turn motion-reduce:text-primary')}
        type="button" disabled={rescanning} aria-label={rescanning ? `Scan in progress for ${title.title}` : `Rescan ${title.title}`} onClick={() => void rescan()}>
        <RescanIcon />
        {rescanning ? 'Scan in progress…' : 'Rescan'}
      </Button>
    </div>
  );

  // The choices of a title share one scale, so that their bars read against each other and against the file as it is.
  const scale = Math.max(title.sizeBytes, ...title.choices.map((c) => c.sizeBytes));

  return (
    <li data-slot="candidate" className="overflow-hidden rounded-lg border border-line bg-panel">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-panel-head px-4 py-3">
        <div className="flex min-w-0 flex-[1_1_24rem] flex-wrap items-center gap-x-4 gap-y-1">
          {titleBlock}
          {note}
        </div>
        {!hasChoices && tools}
      </header>
      {hasChoices && (
        <>
          <ol className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),1fr))] gap-px border-t border-line bg-line p-0">
            {title.choices.map((choice, index) => (
              <ChoiceRow key={choice.id} title={title} choice={choice} rank={index + 1} single={title.choices.length === 1} scale={scale} status={status.get(choice.id)} onReplace={onReplace} />
            ))}
          </ol>
          {tools}
        </>
      )}
    </li>
  );
});

/** How many near misses are actually on the card. The list never holds more than three. */
function outOfRangeStatus(count: number): string {
  const which = count === 1 ? 'the closest release' : `the ${formatNumber(count)} closest releases`;
  return `Max quality: nothing fits this movie's weight range. Showing ${which}, out of range.`;
}

/** The file's current score. A range paints its floor and its ceiling apart. */
function CurrentNote({ score, range }: { score: CandidateTitleView['currentScore']; range: boolean }) {
  return (
    <Role kind="current-note" plain>
      {range ? (
        <>
          score <b data-slot="note-low" className="font-[650] text-role-note-low">{formatScore(score.min)}</b>
          <span className="font-medium">to</span>
          <b data-slot="note-high" className="font-[650] text-role-note-high">{formatScore(score.max)}</b>
          <span className="font-medium">depending on episodes</span>
        </>
      ) : (
        <>
          score <b data-slot="note-high" className="font-[650] text-role-note-high">{formatScoreRange(score)}</b>
        </>
      )}
    </Role>
  );
}

/** 2160p stays on the quality hue. 1080p takes its own. */
function qualityRole(name: string): RoleKind {
  return /(?:^|[^a-z0-9])1080p(?:[^a-z0-9]|$)/i.test(name) ? 'quality-1080' : 'quality';
}

/**
 * A cut name is two boxes on screen, which a browser copies as two lines. A selection that stays inside the name copies the whole
 * name instead, on one line, as Radarr and Prowlarr spell it. A selection that runs past it copies as usual.
 */
function copyWhole(e: ClipboardEvent<HTMLElement>, name: string) {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || !e.currentTarget.contains(selection.anchorNode) || !e.currentTarget.contains(selection.focusNode)) return;
  e.clipboardData.setData('text/plain', name);
  e.preventDefault();
}

/** Keeps the end of a long scene name visible, cut on a dot, a dash or a space — never through a word. */
function splitRelease(name: string): { start: string; end: string } {
  if (name.length <= 46) return { start: name, end: '' };
  let endAt = -1;
  for (let i = name.length - 1; i > 8; i--) {
    if (name.length - i > 22) break;
    const ch = name[i];
    if (ch === '.' || ch === '-' || ch === ' ') endAt = i;
  }
  if (endAt === -1) return { start: name, end: '' };
  return { start: name.slice(0, endAt), end: name.slice(endAt) };
}

/** A card with a single choice lays it out as one wide row, once the list is wide enough: the figure and its bar, the release, the button. */
const SINGLE =
  '@min-[46em]:grid @min-[46em]:grid-cols-[minmax(14rem,20rem)_minmax(0,1fr)_11rem] @min-[46em]:content-center @min-[46em]:items-center @min-[46em]:gap-x-8 ' +
  "@min-[46em]:[grid-template-areas:'gain_main_action'_'bar_main_action'_'instead_main_action']";

/** The facts of a choice run as one line; each is followed by a middle dot, but the last, a warning and a free-leech. */
const FACTS_SEPARATED =
  '[&>[data-role]:not([data-role=warn],[data-role=free],:last-child)]:after:mx-[0.45em] [&>[data-role]:not([data-role=warn],[data-role=free],:last-child)]:after:font-normal ' +
  '[&>[data-role]:not([data-role=warn],[data-role=free],:last-child)]:after:text-text-dim [&>[data-role]:not([data-role=warn],[data-role=free],:last-child)]:after:content-["·"]';

interface ChoiceRowProps {
  title: CandidateTitleView;
  choice: CandidateChoiceView;
  /** The only choice of its title. */
  single: boolean;
  /** 1 for the choice that frees the most: it carries the blue button. */
  rank: number;
  scale: number;
  status: ChoiceStatus | undefined;
  onReplace: CandidateTableProps['onReplace'];
}

/** The figure splits its unit off, the way the summary figure does. */
function GainFigure({ bytes }: { bytes: number }) {
  const { value, unit } = bytesParts(Math.abs(bytes));
  return (
    <b>
      {bytes < 0 ? '−' : ''}
      {value}
      <small className="text-body font-medium tracking-normal text-muted-foreground">{` ${unit}`}</small>
    </b>
  );
}

function Instead({ title, choice, single }: { title: CandidateTitleView; choice: CandidateChoiceView; single: boolean }) {
  return (
    <span className={cn('text-xs text-muted-foreground', single && '@min-[46em]:[grid-area:instead]')}>
      {formatBytes(title.sizeBytes)}
      <span aria-hidden="true">→</span>
      <span className="sr-only"> replaced by </span>
      <b className={cn('font-semibold', choice.gainBytes < 0 ? 'text-warn' : 'text-foreground')}>{formatBytes(choice.sizeBytes)}</b>
    </span>
  );
}

function ChoiceBody({ title, choice, single }: { title: CandidateTitleView; choice: CandidateChoiceView; single: boolean }) {
  const release = splitRelease(choice.releaseTitle);
  return (
    <div data-slot="choice-main" className={cn('flex min-w-0 flex-1 flex-col items-start justify-center gap-2 p-0', single && '@min-[46em]:[grid-area:main]')}>
      <span data-slot="release-name" className={cn(releaseName, 'flex max-w-full items-baseline')} title={choice.releaseTitle} onCopy={(e) => copyWhole(e, choice.releaseTitle)}>
        <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{release.start}</span>
        {release.end && <span data-slot="release-end" className="flex-none">{release.end}</span>}
      </span>
      <span data-slot="facts" className={cn('mt-0.5 flex flex-wrap items-center gap-x-0 gap-y-0.5 text-xs text-text-dim', FACTS_SEPARATED)}>
        {choice.freeleech && (
          <Role kind="free" plain>
            Freeleech
          </Role>
        )}
        {!choice.freeleech && choice.downloadCostBytes !== null && choice.downloadCostBytes > 0 && choice.ratioImpact && (
          <Role plain title={`What the tracker counts as downloaded: ${formatBytes(choice.downloadCostBytes)}. Ratio calculated from what you entered.`}>
            <RatioImpact impact={choice.ratioImpact} />
          </Role>
        )}
        {!choice.freeleech && choice.downloadCostBytes !== null && choice.downloadCostBytes > 0 && !choice.ratioImpact && (
          <Role plain title="What the tracker counts as downloaded, against your ratio">{`${formatBytes(choice.downloadCostBytes)} on your ratio`}</Role>
        )}
        {choice.seeders !== null && <Role plain>{plural(choice.seeders, 'seeder', 'seeders')}</Role>}
        {choice.ageHours !== null && <Role plain>{`posted ${formatAge(choice.ageHours)} ago`}</Role>}
        <ScoreCell title={title} choice={choice} />
        <span className="h-0 basis-full" aria-hidden="true" />
        <Role kind="indexer" plain title={choice.indexer}>
          {choice.indexer}
        </Role>
        {choice.qualityName && (
          <Role kind={qualityRole(choice.qualityName)} plain>
            {choice.qualityName}
          </Role>
        )}
        {choice.languages.length > 0 && (
          <Role kind="language" plain>
            {choice.languages.join(', ')}
          </Role>
        )}
      </span>
      {choice.tradeoff && (
        <span className="mt-0.5 block text-xs text-role-gain">
          {choice.freeleech ? 'Best compromise: free for your ratio' : `Best compromise for your ratio: ${formatBytes(choice.gainBytes)} saved for ${formatBytes(choice.downloadCostBytes ?? 0)} counted`}
        </span>
      )}
      {choice.outOfRange ? (
        <span className="mt-0.5 block text-xs text-warn">{`Out of range${choice.gbPerHour === null ? '' : ` · ${formatNumber(choice.gbPerHour)} GB/h`}`}</span>
      ) : (
        <>
          {choice.qualityUpgrade && <span className="mt-0.5 block text-xs text-warn">Heavier, better quality</span>}
          {title.qualityHunt && choice.gbPerHour !== null && <span className="mt-0.5 block text-xs text-warn">{`${formatNumber(choice.gbPerHour)} GB/h`}</span>}
        </>
      )}
    </div>
  );
}

/**
 * One choice of a title, laid out as a column of the comparison: the space it frees as the figure, its bar on the title's scale, the
 * release and its facts, and its one button. The choices of a title sit side by side, so that they can be read against each other.
 */
const ChoiceRow = memo(function ChoiceRow({ title, choice, single, rank, scale, status, onReplace }: ChoiceRowProps) {
  const best = rank === 1;
  const down = choice.gainBytes < 0;
  const recommended = best && !down && !choice.outOfRange && !choice.lowerScore;
  return (
    <li data-slot="choice-row" className={cn('flex min-w-0 flex-col bg-panel', recommended ? 'bg-[color-mix(in_srgb,var(--accent)_7%,var(--panel))]' : 'hover:bg-row-hover')}>
      <ReplaceRow title={title} choice={choice} status={status} onReplace={onReplace} primary={recommended} compact={!best}>
        {(button) => (
          <div className={cn('flex flex-1 flex-col gap-2 px-4 pt-3 pb-4', single && SINGLE)}>
            <div className={cn('flex items-center gap-3', single && '@min-[46em]:[grid-area:gain]')}>
              <span className={cn('grid size-[22px] place-items-center rounded-sm text-2xs font-semibold', best ? 'bg-primary text-primary-foreground' : 'bg-fill text-muted-foreground')} aria-hidden="true">
                {rank}
              </span>
              <span className={cn('text-[2rem] leading-none font-[650] tracking-[-0.035em] whitespace-nowrap', down ? 'text-warn' : 'text-role-gain', best && '@max-[40em]:text-[2.75rem]')}>
                <GainFigure bytes={choice.gainBytes} />
              </span>
            </div>
            <SizeBar className={single ? '@min-[46em]:[grid-area:bar]' : undefined} before={title.sizeBytes} after={choice.sizeBytes} service={title.service} scale={scale} />
            <Instead title={title} choice={choice} single={single} />
            <ChoiceBody title={title} choice={choice} single={single} />
            <div className={cn('mt-2 [&_[data-slot=button]]:w-full', single && '@min-[46em]:mt-0 @min-[46em]:[grid-area:action]')}>{button}</div>
          </div>
        )}
      </ReplaceRow>
    </li>
  );
});
