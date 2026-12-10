import type { ProwlarrIndexerView, ProwlarrIndexersResponse } from '../../../shared/types.js';
import { plural } from '../../format.js';
import { useLoad } from '../../useLoad.js';
import { Button } from '@/components/ui/button.js';
import { Badge } from '@/components/ui/badge.js';
import { CardSection, CardSubtitle } from '@/components/ui/card.js';
import { hint, stateText } from '@/lib/classes.js';
import { Row, RowList, RowMain, RowMeta, RowTitle } from '../../components/Rows.js';

const PRIVACY: Record<ProwlarrIndexerView['privacy'], string> = { private: 'Private', semiPrivate: 'Semi-private', public: 'Public', unknown: 'Unknown access' };
const PROTOCOL: Record<ProwlarrIndexerView['protocol'], string> = { torrent: 'Torrent', usenet: 'Usenet', unknown: 'Unknown protocol' };

/** The indexers Prowlarr lists, read on demand. Names come from Prowlarr: they are shown as text. */
export function ProwlarrIndexers() {
  const load = useLoad<ProwlarrIndexersResponse>('/api/prowlarr/indexers');
  const { state } = load;

  let body;
  if (state.status === 'loading') {
    body = (
      <p className="text-muted-foreground" role="status">
        Loading indexers…
      </p>
    );
  } else if (state.status === 'error' || state.data.status === 'error') {
    const reason = state.status === 'error' ? state.message : (state.data.error ?? 'Could not load');
    body = (
      <div className="flex flex-col items-start gap-2">
        <p className={stateText.bad} role="alert">{`Prowlarr did not return its list: ${reason}.`}</p>
        <Button variant="secondary" size="sm" type="button" onClick={load.retry}>
          Try again
        </Button>
      </div>
    );
  } else if (state.data.status !== 'ok') {
    // Switched off, or not saved yet: nothing to read, and the form above already says so.
    return null;
  } else if (state.data.indexers.length === 0) {
    body = <p className={stateText.idle}>Prowlarr is not listing any indexers at the moment.</p>;
  } else {
    const { indexers } = state.data;
    const tracked = indexers.filter((i) => i.privacy === 'private' || i.privacy === 'semiPrivate').length;
    body = (
      <>
        <p className={hint}>{`${plural(indexers.length, 'indexer', 'indexers')}, including ${tracked} with a ratio to watch (private or semi-private).`}</p>
        <RowList className="mt-3 mb-0 [&>li:last-child]:border-b-0 [&>li:last-child]:pb-0">
          {indexers.map((indexer) => (
            <Row key={indexer.id}>
              <RowMain>
                <RowTitle>{indexer.name}</RowTitle>
                <RowMeta>{`${PROTOCOL[indexer.protocol]} · ${PRIVACY[indexer.privacy]}`}</RowMeta>
              </RowMain>
              <Badge variant={indexer.enabled ? 'on' : 'default'}>{indexer.enabled ? 'Enabled' : 'Disabled'}</Badge>
            </Row>
          ))}
        </RowList>
      </>
    );
  }

  return (
    <CardSection>
      <CardSubtitle>Indexers seen by Prowlarr</CardSubtitle>
      {body}
    </CardSection>
  );
}