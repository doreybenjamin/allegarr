import type { ReplacementView } from '../../../shared/types.js';
import { requestActivityTab } from '../../activity.js';
import type { Load } from '../../useLoad.js';
import { Await } from '../Await.js';
import { isActive } from '../../replacements.js';
import { Link } from '../Link.js';
import { FinishedLine } from '../ReplacementStatus.js';
import { Button } from '@/components/ui/button.js';
import { BlockHeader, Card } from '@/components/ui/card.js';
import { Empty, EmptyTitle } from '@/components/ui/empty.js';
import { StatusList } from '../Status.js';

const SHOWN = 5;

/** The last replacements that ended, by the date they ended: space gained, the reason of a failure, or an abandon. */
export function LastReplacements({ load }: { load: { state: Load<ReplacementView[]>; retry: () => void } }) {
  return (
    <Card variant="block" className="max-w-none" aria-labelledby="last-title">
      <BlockHeader>
        <h2 id="last-title">Recent replacements</h2>
        <Button asChild variant="secondary" size="sm">
          <Link to="/activite" onClick={() => requestActivityTab('remplacements')}>
            View history
          </Link>
        </Button>
      </BlockHeader>
      <Await load={load}>
        {(list) => {
          const ended = list
            .filter((r) => !isActive(r))
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, SHOWN);
          return ended.length === 0 ? (
            <Empty>
              <EmptyTitle>No finished replacements</EmptyTitle>
              <p>A successful, failed, or abandoned replacement will appear here.</p>
            </Empty>
          ) : (
            <StatusList stacked>
              {ended.map((item) => (
                <FinishedLine key={item.id} item={item} showQuote={false} />
              ))}
            </StatusList>
          );
        }}
      </Await>
    </Card>
  );
}
