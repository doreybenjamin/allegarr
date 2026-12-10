import { useState } from 'react';
import type { TraktStatusResponse } from '../../../shared/types.js';
import { api } from '../../api.js';
import { messageOf, useLoad } from '../../useLoad.js';
import { Button } from '@/components/ui/button.js';
import { AlertText } from '@/components/ui/alert.js';
import { hint, stateText } from '@/lib/classes.js';

/** Links the saved Trakt client to a user account through the device code. Nothing is sent until a click. */
export function TraktDevice() {
  const load = useLoad<TraktStatusResponse>('/api/trakt');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function run(path: string) {
    if (busy) return;
    setProblem(null);
    setBusy(true);
    try {
      load.setData(await api<TraktStatusResponse>(path, { method: 'POST', body: {} }));
    } catch (e) {
      setProblem(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  if (load.state.status === 'loading') return <p className={hint}>Loading Trakt…</p>;
  if (load.state.status === 'error') {
    return (
      <AlertText variant="error" className="mt-4" role="alert">
        {load.state.message}
      </AlertText>
    );
  }
  const data = load.state.data;
  if (!data.configured) {
    return <p className={`${hint} mt-4`}>Save the Trakt client first, then link the account.</p>;
  }
  return (
    <div className="mt-4 flex flex-col gap-2">
      {data.connected && (
        <p className={stateText.ok} role="status">
          Trakt account linked. Poorly rated titles appear in Library.
        </p>
      )}
      {data.pending && (
        <p role="status">
          Go to {/^https:\/\//i.test(data.pending.verificationUrl) ? <a href={data.pending.verificationUrl}>{data.pending.verificationUrl}</a> : data.pending.verificationUrl} and enter the code{' '}
          <strong className="font-mono tracking-wide">{data.pending.userCode}</strong>.
        </p>
      )}
      {!data.connected && !data.pending && <p className={hint}>The client is saved. Link the Trakt account next with a code.</p>}
      {problem && (
        <AlertText variant="error" role="alert">
          {problem}
        </AlertText>
      )}
      <div className="flex flex-wrap gap-2">
        {!data.connected && (
          <Button variant="secondary" type="button" disabled={busy} onClick={() => void run(data.pending ? '/api/trakt/device/poll' : '/api/trakt/device')}>
            {data.pending ? 'I entered the code' : 'Link Trakt account'}
          </Button>
        )}
        {(data.connected || data.pending) && (
          <Button variant="secondary" type="button" disabled={busy} onClick={() => void run('/api/trakt/disconnect')}>
            Unlink Trakt
          </Button>
        )}
      </div>
    </div>
  );
}