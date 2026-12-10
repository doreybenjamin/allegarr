import { Await } from '../components/Await.js';
import { Link } from '../components/Link.js';
import { ConnectionBanner } from '../components/overview/Connections.js';
import { PageHeading } from '../components/PageHeading.js';
import { ReplacementsTabs } from '../components/ReplacementsTabs.js';
import { ReplacementStatus } from '../components/ReplacementStatus.js';
import { ActionNotice } from '../components/ActionNotice.js';
import { isActive, useActionNotice, useFollowed, useReplacements } from '../replacements.js';
import { Empty, EmptyTitle } from '@/components/ui/empty.js';

/** What is downloading or importing, what waits for a decision, and the last ones that ended: a page of its own, with room. */
export function Running() {
  const replacements = useReplacements(() => undefined);
  const actionNotice = useActionNotice();
  const list = replacements.state.status === 'ready' ? replacements.state.data : null;
  const followed = useFollowed(list);
  const active = list?.filter(isActive) ?? [];
  return (
    <>
      <PageHeading ref={actionNotice.head}>In progress</PageHeading>
      <ReplacementsTabs current="/en-cours" running={active.length} waiting={active.some((r) => r.state === 'needs_confirmation')} />
      <ConnectionBanner />
      <ActionNotice notice={actionNotice.notice} />
      <Await load={replacements}>
        {(data) =>
          data.length === 0 ? (
            <Empty>
              <EmptyTitle>No replacements in progress</EmptyTitle>
              <p>
                A replacement started from <Link to="/remplacements">Replacements</Link> is tracked here from download through import, and you decide here when the received file does not match what the release promised.
              </p>
            </Empty>
          ) : (
            <ReplacementStatus list={data} followed={followed} stale={replacements.stale} onChanged={replacements.refresh} onDone={actionNotice.tell} />
          )
        }
      </Await>
    </>
  );
}
