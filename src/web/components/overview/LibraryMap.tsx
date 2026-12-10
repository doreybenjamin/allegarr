import type { OverviewResponse } from '../../../shared/types.js';
import { formatNumber, plural } from '../../format.js';
import { BlockHeader, Card } from '@/components/ui/card.js';
import { cn } from '@/lib/utils.js';

const CELL_FILL: Record<State, string> = { kept: 'fill-track', replaceable: 'fill-accent', replaced: 'fill-ok-fill' };
const LEGEND = 'relative pl-3 before:absolute before:top-[0.4em] before:left-0 before:size-[7px] before:rounded-[1px] before:content-[""]';

const COLUMNS = 50;
const CELL = 11;
const STEP = 14;
const MAX_CELLS = 400;

type State = 'replaced' | 'replaceable' | 'kept';

/** How many squares each state gets, one square standing for `per` titles. A state that exists always keeps at least one square. */
export function mapCells(total: number, replaceable: number, replaced: number): { per: number; cells: Record<State, number> } {
  const per = Math.max(1, Math.ceil(total / MAX_CELLS));
  const squares = Math.ceil(total / per);
  const replaceableTitles = Math.min(replaceable, total);
  const replacedTitles = Math.min(replaced, total - replaceableTitles);
  const grow = (titles: number) => (titles > 0 ? Math.max(1, Math.round(titles / per)) : 0);
  const done = Math.min(grow(replacedTitles), squares);
  const open = Math.min(grow(replaceableTitles), squares - done);
  return { per, cells: { replaced: done, replaceable: open, kept: squares - done - open } };
}

/**
 * The whole library as a map, one square per title in the way a disk map shows its blocks: green for what was already replaced,
 * blue for what has a lighter version waiting, grey for the rest. Drawn in SVG because the CSP forbids inline styles.
 */
export function LibraryMap({ data }: { data: OverviewResponse }) {
  const total = data.library.films.count + data.library.series.count;
  if (total === 0) return null;
  const replaceable = Math.min(data.candidatesCount, total);
  const replaced = Math.min(data.gained.count, total - replaceable);
  const { per, cells } = mapCells(total, replaceable, replaced);
  const states: State[] = [...Array<State>(cells.replaced).fill('replaced'), ...Array<State>(cells.replaceable).fill('replaceable'), ...Array<State>(cells.kept).fill('kept')];
  const rows = Math.ceil(states.length / COLUMNS);
  const kept = total - replaceable - replaced;
  return (
    <Card variant="block" className="max-w-none" aria-labelledby="library-map-title">
      <BlockHeader>
        <h2 id="library-map-title">Library map</h2>
        <p className="m-0 text-xs text-text-dim">{per === 1 ? '1 square = 1 title' : `1 square = ${formatNumber(per)} titles`}</p>
      </BlockHeader>
      <div className="px-4 pt-3 pb-4">
        <svg className="block h-auto w-full stroke-none" viewBox={`0 0 ${COLUMNS * STEP - (STEP - CELL)} ${rows * STEP - (STEP - CELL)}`} role="img" aria-label={`${plural(total, 'title', 'titles')}: ${replaced} replaced, ${replaceable} with a possible replacement, ${kept} unchanged`} focusable="false">
          {states.map((state, i) => (
            <rect key={i} data-state={state} className={CELL_FILL[state]} x={(i % COLUMNS) * STEP} y={Math.floor(i / COLUMNS) * STEP} width={CELL} height={CELL} rx="2" />
          ))}
        </svg>
        <ul data-slot="map-legend" className="mt-3 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs text-muted-foreground">
          <li className={cn(LEGEND, 'before:bg-ok-fill')}>{`${plural(replaced, 'title replaced', 'titles replaced')}`}</li>
          <li className={cn(LEGEND, 'before:bg-accent')}>{`${plural(replaceable, 'title with a replacement', 'titles with a replacement')}`}</li>
          <li className={cn(LEGEND, 'before:bg-track')}>{`${plural(kept, 'unchanged title', 'unchanged titles')}`}</li>
        </ul>
      </div>
    </Card>
  );
}
