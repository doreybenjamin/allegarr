import type { ScanProgress } from '../../shared/types.js';
import { formatNumber, formatPercent, formatWhen } from '../format.js';
import { useLive } from '../live.js';
import { Link } from './Link.js';
import { StatusDot, type DotTone } from './StatusDot.js';

type Tone = Exclude<DotTone, 'ok'>;

interface Chip {
  tone: Tone;
  /** The short sentence shown beside the dot. */
  text: string;
  /** What only a wide header has room for. */
  detail?: string;
}

function chipOf(progress: ScanProgress): Chip {
  const { state, scanned, total, percent } = progress;
  const library = total > 0 ? `${formatNumber(scanned)} / ${formatNumber(total)} · ${formatPercent(percent)}` : 'Scan in progress';
  switch (state.kind) {
    case 'scanning':
      return { tone: 'busy', text: total > 0 ? `Scan in progress · ${library}` : 'Scan in progress' };
    case 'running':
      return { tone: 'busy', text: state.title, detail: total > 0 ? library : undefined };
    case 'waiting': {
      const when = formatWhen(state.nextWindowAt);
      return { tone: 'idle', text: when ? `Next scan ${when}` : 'Next scan soon', detail: total > 0 ? `${formatNumber(scanned)} / ${formatNumber(total)} titles scanned` : undefined };
    }
    case 'paused':
      return state.reason === 'errors' ? { tone: 'bad', text: 'Scan paused after errors' } : { tone: 'paused', text: 'Scan paused' };
  }
}

/** The scan in one line of the header: a dot for its state, a sentence, and a link to where it is driven (Activity). */
export function ScanChip() {
  const { progress, connections } = useLive();

  if (connections.state.status === 'ready' && connections.state.data.length === 0) {
    return (
      <Link className="inline-flex min-h-7 min-w-0 items-center gap-2 overflow-hidden text-xs leading-[1.3] whitespace-nowrap text-muted-foreground no-underline hover:text-foreground max-narrow:min-h-11" to="/reglages">
        <StatusDot tone="paused" />
        No connection: connect Radarr or Sonarr
      </Link>
    );
  }
  if (progress.state.status !== 'ready') {
    return (
      <span className="inline-flex min-h-7 min-w-0 items-center gap-2 overflow-hidden text-xs leading-[1.3] whitespace-nowrap text-muted-foreground no-underline">
        <StatusDot tone={progress.state.status === 'error' ? 'bad' : 'idle'} />
        {progress.state.status === 'error' ? 'Scan status unavailable' : 'Reading scan…'}
      </span>
    );
  }
  const chip = chipOf(progress.state.data);
  return (
    <Link className="inline-flex min-h-7 min-w-0 items-center gap-2 overflow-hidden text-xs leading-[1.3] whitespace-nowrap text-muted-foreground no-underline hover:text-foreground max-narrow:min-h-11" to="/activite">
      <StatusDot tone={chip.tone} />
      <span className="flex min-w-0 items-baseline gap-x-2 *:min-w-0 *:overflow-hidden *:text-ellipsis">
        <span role="status">{chip.text}</span>
        {chip.detail && <span className="text-text-dim max-wide:hidden">{chip.detail}</span>}
      </span>
    </Link>
  );
}
