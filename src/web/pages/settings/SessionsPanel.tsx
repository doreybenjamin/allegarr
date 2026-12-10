import { useId, useState } from 'react';
import type { SessionsResponse, SessionView } from '../../../shared/types.js';
import { api } from '../../api.js';
import { Await } from '../../components/Await.js';
import { formatDateTime } from '../../format.js';
import { messageOf, useLoad } from '../../useLoad.js';
import { Button } from '@/components/ui/button.js';
import { AlertText } from '@/components/ui/alert.js';
import { Badge } from '@/components/ui/badge.js';
import { Card, CardHeader, CardTitle } from '@/components/ui/card.js';
import { actions, hint, stateText } from '@/lib/classes.js';
import { cn } from '@/lib/utils.js';
import { Row, RowList, RowMain, RowMeta, RowTitle } from '../../components/Rows.js';

interface Props {
  onSignedOut: (message: string) => void;
}

export function SessionsPanel({ onSignedOut }: Props) {
  const headingId = useId();
  const load = useLoad<SessionsResponse>('/api/auth/sessions');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function revoke(session: SessionView) {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/auth/sessions/${session.id}`, { method: 'DELETE' });
      load.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function revokeAll() {
    setBusy(true);
    setError(null);
    try {
      await api('/api/auth/sessions', { method: 'DELETE' });
      onSignedOut('All sessions were closed. Sign in again to continue.');
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  return (
    <Card aria-labelledby={headingId}>
      <CardHeader>
        <CardTitle id={headingId}>Sessions</CardTitle>
      </CardHeader>
      <Await load={load}>
        {({ sessions }) => (
          <>
            {error && (
              <AlertText variant="error" className="mb-3" role="alert">
                {error}
              </AlertText>
            )}
            {sessions.length === 0 ? (
              <p className={stateText.idle}>No open sessions.</p>
            ) : (
              <RowList>
                {sessions.map((s) => (
                  <Row key={s.id}>
                    <RowMain>
                      <RowTitle>
                        {s.userAgent ?? 'Unknown browser'}
                        {s.current && <Badge variant="on">This session</Badge>}
                      </RowTitle>
                      <RowMeta>
                        {s.ip ?? 'Unknown address'} · opened on {formatDateTime(s.createdAt)} · last activity on {formatDateTime(s.lastSeenAt)}
                      </RowMeta>
                    </RowMain>
                    {!s.current && (
                      <Button variant="secondary" size="sm" type="button" disabled={busy} aria-label={`Close session opened on ${formatDateTime(s.createdAt)}`} onClick={() => void revoke(s)}>
                        Close
                      </Button>
                    )}
                  </Row>
                ))}
              </RowList>
            )}
            <div className={actions}>
              <Button variant="secondary" type="button" disabled={busy} onClick={() => void revokeAll()}>
                Close all sessions
              </Button>
              <p className={cn(hint, 'm-0')}>Including this one: you will need to sign in again.</p>
            </div>
          </>
        )}
      </Await>
    </Card>
  );
}