import { ActionNotice } from '../components/ActionNotice.js';
import { Await } from '../components/Await.js';
import { ConnectionBanner } from '../components/overview/Connections.js';
import { PageHeading } from '../components/PageHeading.js';
import { FINISHED_SHOWN, FinishedLine } from '../components/ReplacementStatus.js';
import { ReplacementsTabs } from '../components/ReplacementsTabs.js';
import { StatusList } from '../components/Status.js';
import { isActive, useActionNotice, useReplacements } from '../replacements.js';
import { Empty, EmptyTitle } from '@/components/ui/empty.js';
import { hint } from '@/lib/classes.js';

/** The replacements that ended, replaced, failed or abandoned, newest first: the history of what Allegarr did. */
export function Finished() {
  const replacements = useReplacements(() => undefined);
  const actionNotice = useActionNotice();
  const list = replacements.state.status === 'ready' ? replacements.state.data : null;
  const active = list?.filter(isActive) ?? [];
  return (
    <>
      <PageHeading ref={actionNotice.head}>Finished</PageHeading>
      <ReplacementsTabs current="/termines" running={active.length} waiting={active.some((r) => r.state === 'needs_confirmation')} />
      <ConnectionBanner />
      <ActionNotice notice={actionNotice.notice} />
      <Await load={replacements}>
        {(data) => {
          const finished = data.filter((r) => !isActive(r)).slice(0, FINISHED_SHOWN);
          return finished.length === 0 ? (
            <Empty>
              <EmptyTitle>No finished replacements</EmptyTitle>
              <p>Replaced, failed, or abandoned replacements appear here.</p>
            </Empty>
          ) : (
            <>
              <p className={hint}>{`The last ${FINISHED_SHOWN}, newest first.`}</p>
              <StatusList className="mt-2">
                {finished.map((item) => (
                  <FinishedLine key={item.id} item={item} />
                ))}
              </StatusList>
            </>
          );
        }}
      </Await>
    </>
  );
}
