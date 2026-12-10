import type { ScanBatchesResponse } from '../../../shared/types.js';
import { requestActivityTab } from '../../activity.js';
import { usePolled } from '../../usePolled.js';
import { Await } from '../Await.js';
import { BatchList } from '../BatchList.js';
import { Link } from '../Link.js';
import { Button } from '@/components/ui/button.js';
import { BlockHeader, Card } from '@/components/ui/card.js';
import { Empty, EmptyTitle } from '@/components/ui/empty.js';

const SHOWN = 5;

/** The last batches of the scan, each folding out to what it did with every title. */
export function ScanActivity() {
  const load = usePolled<ScanBatchesResponse>(`/api/activity/batches?limit=${SHOWN}`);
  return (
    <Card variant="block" className="max-w-none" aria-labelledby="scan-activity-title">
      <BlockHeader>
        <h2 id="scan-activity-title">Scan activity</h2>
        <Button asChild variant="secondary" size="sm">
          <Link to="/activite" onClick={() => requestActivityTab('scans')}>
            All batches
          </Link>
        </Button>
      </BlockHeader>
      <Await load={load}>
        {(data) =>
          data.batches.length === 0 ? (
            <Empty>
              <EmptyTitle>No scan batches</EmptyTitle>
              <p>Once the scan has processed titles, each batch will appear here with what it found.</p>
            </Empty>
          ) : (
            <BatchList batches={data.batches} quietErrors />
          )
        }
      </Await>
    </Card>
  );
}
