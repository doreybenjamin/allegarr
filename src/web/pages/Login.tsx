import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api.js';
import { AccessLayout } from '../components/AccessLayout.js';
import { Field } from '../components/Field.js';
import { AlertText } from '@/components/ui/alert.js';
import { Button } from '@/components/ui/button.js';

// One sentence for every refusal: it must not tell a wrong name from a wrong password or a wrong code.
const REFUSED = 'Invalid credentials.';

export function Login({ onDone, notice }: { onDone: () => void; notice?: string | null | undefined }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [until, setUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (until === null) return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= until) setUntil(null);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);

  const remaining = until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || remaining > 0) return;
    setBusy(true);
    setMessage(null);
    const body = { username: username.trim(), password, ...(code.trim() ? { code: code.trim() } : {}) };
    setPassword(''); // never kept once sent
    setCode('');
    try {
      await api('/api/auth/login', { method: 'POST', body });
      onDone();
    } catch (e) {
      if (e instanceof ApiError) {
        setMessage(e.code === 'INVALID_CREDENTIALS' ? REFUSED : e.message);
        if (e.retryAfterSeconds) {
          setNow(Date.now());
          setUntil(Date.now() + e.retryAfterSeconds * 1000);
        }
      } else {
        setMessage('An unexpected error occurred.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AccessLayout title="Sign in">
      {notice && (
        <AlertText className="mt-4" role="status">
          {notice}
        </AlertText>
      )}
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
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Field
          label={
            <>
              Two-factor authentication code <span className="font-normal text-muted-foreground">(optional)</span>
            </>
          }
          name="code"
          type="text"
          autoComplete="one-time-code"
          autoCapitalize="off"
          spellCheck={false}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          hint="Only if you enabled it in settings."
        />
        {message && (
          <AlertText variant="error" className="mb-3" role="alert">
            {message}
          </AlertText>
        )}
        {remaining > 0 && <p className="mb-3 text-muted-foreground">{`Try again in ${remaining} s`}</p>}
        <Button className="w-full" type="submit" disabled={busy || remaining > 0}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </AccessLayout>
  );
}
