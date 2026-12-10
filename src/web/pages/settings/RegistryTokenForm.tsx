import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../../api.js';
import { Field } from '../../components/Field.js';
import { messageOf, useLoad } from '../../useLoad.js';
import { Button } from '@/components/ui/button.js';
import { Badge } from '@/components/ui/badge.js';
import { Card, CardHeader, CardTitle } from '@/components/ui/card.js';
import { AlertText } from '@/components/ui/alert.js';
import { actions, feedback, hint, stateText } from '@/lib/classes.js';

interface Status {
  configured: boolean;
  source: 'environment' | 'database' | 'none';
}

/** The token that looks for a newer image. The value is never sent back to the browser. */
export function RegistryTokenForm() {
  const load = useLoad<Status>('/api/registry');
  if (load.state.status !== 'ready') return null;
  return <Form status={load.state.data} onSaved={load.setData} />;
}

function Form({ status, onSaved }: { status: Status; onSaved: (next: Status) => void }) {
  const locked = status.source === 'environment';
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [tested, setTested] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (locked || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await api<Status>('/api/registry', { method: 'PUT', body: { token } });
      setToken('');
      setSaved(true);
      onSaved(next);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setTested(null);
    try {
      const result = await api<{ ok: boolean; error: string | null }>('/api/registry/test', {
        method: 'POST',
        body: token.trim() ? { token: token.trim() } : {},
      });
      setTested(result.ok ? 'Connection successful.' : `Test failed: ${result.error ?? 'unknown reason'}.`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card aria-labelledby="registry-token-title">
      <CardHeader>
        <CardTitle id="registry-token-title">Update check</CardTitle>
        {locked && <Badge>Defined by environment</Badge>}
      </CardHeader>
      <form className="flex flex-col" onSubmit={save} noValidate>
        <Field
          label="GitHub token"
          name="registry-token"
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          disabled={locked}
          readOnly={locked}
          placeholder={locked || status.configured ? '••••••••' : undefined}
          hint={
            locked
              ? 'Defined by environment. A classic token with read:packages is enough. It is never shown again.'
              : 'Optional. A classic token with read:packages shows when a newer image is published. Leave blank to keep the saved token, or save an empty field to clear it.'
          }
          value={token}
          onChange={(e) => {
            setToken(e.target.value);
            setSaved(false);
            setTested(null);
          }}
        />
        <p className={hint}>The token is stored encrypted and is not sent back to this page.</p>
        {error && (
          <AlertText variant="error" className="mb-3" role="alert">
            {error}
          </AlertText>
        )}
        <div className={actions}>
          <Button variant="secondary" type="button" disabled={busy} onClick={() => void test()}>
            Test connection
          </Button>
          {!locked && (
            <Button type="submit" disabled={busy}>
              Save
            </Button>
          )}
        </div>
        <div className={feedback}>
          {tested && (
            <p className={tested.startsWith('Connection') ? stateText.ok : stateText.bad} role="status">
              {tested}
            </p>
          )}
          {saved && (
            <p className={stateText.ok} role="status">
              Saved.
            </p>
          )}
        </div>
      </form>
    </Card>
  );
}
