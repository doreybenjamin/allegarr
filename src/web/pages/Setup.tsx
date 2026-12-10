import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api.js';
import { AccessLayout } from '../components/AccessLayout.js';
import { Field } from '../components/Field.js';
import { AlertText } from '@/components/ui/alert.js';
import { Button } from '@/components/ui/button.js';

export const MIN_PASSWORD_LENGTH = 12;

export function Setup({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    const body = { username: username.trim(), password };
    const same = password === confirmation;
    // Never kept once submitted, whether it is sent or not.
    setPassword('');
    setConfirmation('');
    setMismatch(!same);
    if (!same) return;
    setBusy(true);
    try {
      await api('/api/setup', { method: 'POST', body });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, 'UNKNOWN', 'An unexpected error occurred.'));
    } finally {
      setBusy(false);
    }
  }

  const fieldError = (field: string) => (error?.field === field ? error.message : undefined);
  const formError = error && !error.field ? error.message : null;

  return (
    <AccessLayout title="Create your administrator account">
      <form className="mt-6" onSubmit={submit}>
        <Field
          label="Username"
          name="username"
          type="text"
          autoComplete="username"
          autoCapitalize="off"
          spellCheck={false}
          required
          maxLength={64}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          error={fieldError('username')}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={MIN_PASSWORD_LENGTH}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          hint={`${MIN_PASSWORD_LENGTH} characters minimum.`}
          error={fieldError('password')}
        />
        <Field
          label="Confirm password"
          name="confirmation"
          type="password"
          autoComplete="new-password"
          required
          value={confirmation}
          onChange={(e) => {
            setConfirmation(e.target.value);
            setMismatch(false);
          }}
          error={mismatch ? 'The two passwords do not match.' : undefined}
        />
        {formError && (
          <AlertText variant="error" className="mb-3" role="alert">
            {formError}
          </AlertText>
        )}
        <Button className="w-full" type="submit" disabled={busy}>
          {busy ? 'Creating…' : 'Create account'}
        </Button>
      </form>
    </AccessLayout>
  );
}
