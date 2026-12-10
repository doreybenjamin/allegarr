import { useId, useState, type FormEvent } from 'react';
import type { MeResponse, TotpEnrollmentResponse } from '../../../shared/types.js';
import { api, ApiError } from '../../api.js';
import { Await } from '../../components/Await.js';
import { Field } from '../../components/Field.js';
import { messageOf, useLoad } from '../../useLoad.js';
import { Button } from '@/components/ui/button.js';
import { Alert, AlertText } from '@/components/ui/alert.js';
import { Card, CardHeader, CardTitle } from '@/components/ui/card.js';
import { actions, lead, stateText } from '@/lib/classes.js';

type Problem = { field: 'password' | 'code' | null; message: string };

/** The server says which proof failed: the message goes under that field. */
function toProblem(e: unknown): Problem {
  if (e instanceof ApiError && (e.code === 'INVALID_PASSWORD' || e.code === 'INVALID_CODE')) {
    const wait = e.retryAfterSeconds ? ` Try again in ${e.retryAfterSeconds} s.` : '';
    return { field: e.code === 'INVALID_CODE' ? 'code' : 'password', message: `${e.message}${wait}` };
  }
  return { field: null, message: messageOf(e) };
}

export function TwoFactorPanel() {
  const headingId = useId();
  const me = useLoad<MeResponse>('/api/auth/me');
  // Held in memory only, and dropped as soon as the enrollment ends: the codes are shown once.
  const [enrollment, setEnrollment] = useState<TotpEnrollmentResponse | null>(null);
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);

  const fieldError = (field: 'password' | 'code') => (problem?.field === field ? problem.message : undefined);
  const formError = problem && problem.field === null ? problem.message : null;

  function stop() {
    setEnrollment(null);
    setAsking(false);
    setPassword('');
    setCode('');
    setProblem(null);
    setCopied(null);
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await action();
    } catch (e) {
      setProblem(toProblem(e));
    } finally {
      setBusy(false);
    }
  }

  const begin = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const confirmPassword = password;
      setPassword('');
      setEnrollment(await api<TotpEnrollmentResponse>('/api/auth/totp/begin', { method: 'POST', body: { confirmPassword } }));
      setAsking(false);
    });
  };

  const confirm = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api('/api/auth/totp/confirm', { method: 'POST', body: { code: code.trim() } });
      stop();
      me.refresh();
    });
  };

  const disable = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const current = password;
      setPassword('');
      await api('/api/auth/totp/disable', { method: 'POST', body: { password: current, code: code.trim() } });
      stop();
      me.refresh();
    });
  };

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  }

  const passwordField = (
    <Field
      label="Your password"
      name="totp-password"
      type="password"
      autoComplete="current-password"
      required
      error={fieldError('password')}
      value={password}
      onChange={(e) => setPassword(e.target.value)}
    />
  );

  const codeField = (hint?: string) => (
    <Field
      label="6-digit code"
      name="totp-code"
      type="text"
      inputMode="numeric"
      autoComplete="one-time-code"
      spellCheck={false}
      required
      {...(hint ? { hint } : {})}
      error={fieldError('code')}
      value={code}
      onChange={(e) => setCode(e.target.value)}
    />
  );

  const errorLine = formError && (
    <AlertText variant="error" className="mb-3" role="alert">
      {formError}
    </AlertText>
  );

  return (
    <Card aria-labelledby={headingId}>
      <CardHeader>
        <CardTitle id={headingId}>Two-factor authentication</CardTitle>
      </CardHeader>
      <Await load={me}>
        {({ totpEnabled }) => {
          if (enrollment) {
            return (
              <form className="flex flex-col" onSubmit={confirm}>
                <p className={lead}>Add this account to your authenticator app (enter the address or key below), then enter the code it shows.</p>
                <div className="mb-4">
                  <p className="mb-1 text-body font-semibold">otpauth address</p>
                  <code className="mb-2 block rounded-md border border-line-strong bg-panel-head px-3 py-2 font-mono text-body text-foreground select-all [overflow-wrap:anywhere]">{enrollment.uri}</code>
                  <div className={actions}>
                    <Button variant="secondary" size="sm" type="button" onClick={() => void copy(enrollment.uri)}>
                      Copy address
                    </Button>
                    {copied === 'yes' && (
                      <p className={stateText.ok} role="status">
                        Copied.
                      </p>
                    )}
                    {copied === 'no' && (
                      <p className={stateText.idle} role="status">
                        Could not copy here: select the text and copy it manually.
                      </p>
                    )}
                  </div>
                </div>
                <div className="mb-4">
                  <p className="mb-1 text-body font-semibold">Secret key</p>
                  <code className="mb-2 block rounded-md border border-line-strong bg-panel-head px-3 py-2 font-mono text-body text-foreground select-all [overflow-wrap:anywhere]">{enrollment.secret}</code>
                </div>
                <Alert variant="warn" className="mb-4 max-w-[720px] px-4 py-3">
                  <p>
                    <strong>Write down these recovery codes now.</strong> They will not be shown again. Each one works once if you lose your authenticator app.
                  </p>
                  <ul className="mt-3 grid list-none grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-2 p-0 [&_code]:text-[0.875rem]">
                    {enrollment.recoveryCodes.map((c) => (
                      <li key={c}>
                        <code>{c}</code>
                      </li>
                    ))}
                  </ul>
                </Alert>
                {codeField()}
                {errorLine}
                <div className={actions}>
                  <Button variant="secondary" type="button" onClick={stop}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={busy}>
                    Enable
                  </Button>
                </div>
              </form>
            );
          }
          if (totpEnabled) {
            return (
              <form className="flex flex-col" onSubmit={disable}>
                <p className={stateText.ok}>Two-factor authentication is enabled: a code is required at each sign-in.</p>
                <p className={lead}>To disable it, confirm your password and a code from your authenticator app.</p>
                {passwordField}
                {codeField('Or one of your recovery codes, if those are all you have left.')}
                {errorLine}
                <div className={actions}>
                  <Button variant="secondary" type="submit" disabled={busy}>
                    Disable two-factor authentication
                  </Button>
                </div>
              </form>
            );
          }
          if (asking) {
            return (
              <form className="flex flex-col" onSubmit={begin}>
                <p className={lead}>To add an authenticator app, confirm your password.</p>
                {passwordField}
                {errorLine}
                <div className={actions}>
                  <Button variant="secondary" type="button" onClick={stop}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={busy}>
                    Continue
                  </Button>
                </div>
              </form>
            );
          }
          return (
            <div className="flex flex-col">
              <p className={lead}>Two-factor authentication is not enabled. It adds a one-time code to sign-in.</p>
              <div className={actions}>
                <Button type="button" onClick={() => setAsking(true)}>
                  Enable two-factor authentication
                </Button>
              </div>
            </div>
          );
        }}
      </Await>
    </Card>
  );
}