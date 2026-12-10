import { useId, useState, type FormEvent } from 'react';
import { api, ApiError } from '../../api.js';
import { Field } from '../../components/Field.js';
import { messageOf } from '../../useLoad.js';
import { Button } from '@/components/ui/button.js';
import { AlertText } from '@/components/ui/alert.js';
import { Card, CardHeader, CardTitle } from '@/components/ui/card.js';
import { actions, lead } from '@/lib/classes.js';

const MIN_LENGTH = 12;

type FieldName = 'current' | 'next' | 'confirm';

export function PasswordForm({ onSignedOut }: { onSignedOut: (message: string) => void }) {
  const headingId = useId();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: FieldName | null; message: string } | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (next !== confirm) {
      setError({ field: 'confirm', message: 'The two passwords do not match.' });
      return;
    }
    setError(null);
    setBusy(true);
    const body = { current, next };
    // Never kept once sent.
    setCurrent('');
    setNext('');
    setConfirm('');
    try {
      await api('/api/auth/password', { method: 'POST', body });
      // The server has closed every session, this one included.
      onSignedOut('Your password was changed and all sessions were closed. Sign in again with the new password.');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'INVALID_PASSWORD') {
        const wait = e.retryAfterSeconds ? ` Try again in ${e.retryAfterSeconds} s.` : '';
        setError({ field: 'current', message: `${e.message}${wait}` });
      } else if (e instanceof ApiError && e.field === 'next') {
        setError({ field: 'next', message: e.message });
      } else {
        setError({ field: null, message: messageOf(e) });
      }
    } finally {
      setBusy(false);
    }
  }

  const on = (field: FieldName) => (error?.field === field ? error.message : undefined);

  return (
    <Card aria-labelledby={headingId}>
      <CardHeader>
        <CardTitle id={headingId}>Password</CardTitle>
      </CardHeader>
      <form className="flex flex-col" onSubmit={submit}>
        <p className={lead}>Changing your password closes every session, including this one; you sign in again afterward.</p>
        <Field
          label="Current password"
          name="current-password"
          type="password"
          autoComplete="current-password"
          required
          error={on('current')}
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
        <Field
          label="New password"
          name="new-password"
          type="password"
          autoComplete="new-password"
          required
          minLength={MIN_LENGTH}
          hint={`At least ${MIN_LENGTH} characters.`}
          error={on('next')}
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
        <Field
          label="Confirm new password"
          name="confirm-password"
          type="password"
          autoComplete="new-password"
          required
          error={on('confirm')}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        {error && error.field === null && (
          <AlertText variant="error" className="mb-3" role="alert">
            {error.message}
          </AlertText>
        )}
        <div className={actions}>
          <Button type="submit" disabled={busy}>
            Change password
          </Button>
        </div>
      </form>
    </Card>
  );
}