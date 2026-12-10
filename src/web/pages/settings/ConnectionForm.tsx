import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { ConnectionTestResponse, ConnectionView, Service } from '../../../shared/types.js';
import { api, ApiError } from '../../api.js';
import { Checkbox } from '../../components/Checkbox.js';
import { Field } from '../../components/Field.js';
import { formatDateTime } from '../../format.js';
import { messageOf } from '../../useLoad.js';
import { Button } from '@/components/ui/button.js';
import { Alert, AlertText } from '@/components/ui/alert.js';
import { Badge } from '@/components/ui/badge.js';
import { Card, CardHeader, CardSubtitle, CardTitle } from '@/components/ui/card.js';
import { actions, feedback, stateText } from '@/lib/classes.js';

const NAME: Record<Service, string> = { radarr: 'Radarr', sonarr: 'Sonarr' };
const EXAMPLE: Record<Service, string> = { radarr: 'http://radarr:7878', sonarr: 'http://sonarr:8989' };

/** Compares addresses the way the server will once it normalizes them: scheme, host, path, no trailing slash. */
export function sameUrl(a: string, b: string): boolean {
  const norm = (raw: string) => {
    try {
      const url = new URL(raw.trim());
      return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
    } catch {
      return raw.trim();
    }
  };
  return norm(a) === norm(b);
}

type Busy = 'test' | 'save' | null;
interface Problem {
  message: string;
  /** The field to put it on; the form itself when absent. */
  field?: 'baseUrl' | 'publicUrl' | 'apiKey';
}

function toProblem(e: unknown): Problem {
  if (e instanceof ApiError) {
    if (e.code === 'API_KEY_REQUIRED' || e.code === 'INVALID_API_KEY') return { message: e.message, field: 'apiKey' };
    if (e.code === 'INVALID_URL') return { message: e.message, field: 'baseUrl' };
    if (e.code === 'INVALID_PUBLIC_URL') return { message: e.message, field: 'publicUrl' };
  }
  return { message: messageOf(e) };
}

interface Props {
  service: Service;
  connection: ConnectionView | undefined;
  onSaved: (saved: ConnectionView) => void;
  /** The saved connection was tested: its stored result changed. */
  onTested: () => void;
}

export function ConnectionForm({ service, connection, onSaved, onTested }: Props) {
  const name = NAME[service];
  const headingId = useId();
  const confirmId = useId();
  const [baseUrl, setBaseUrl] = useState(connection?.baseUrl ?? '');
  const [publicUrl, setPublicUrl] = useState(connection?.publicUrl ?? '');
  const [apiKey, setApiKey] = useState('');
  const [enabled, setEnabled] = useState(connection?.enabled ?? true);
  const [busy, setBusy] = useState<Busy>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [result, setResult] = useState<ConnectionTestResponse | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);

  // The warning is not a modal: move focus to it so a keyboard user meets it, and give it back when it closes.
  useEffect(() => {
    if (confirming) cancel.current?.focus();
  }, [confirming]);

  const edited = () => {
    setSaved(false);
    setResult(null);
    setProblem(null);
    setConfirming(false);
  };

  async function save() {
    setConfirming(false);
    setProblem(null);
    setSaved(false);
    setBusy('save');
    try {
      const typed = apiKey.trim();
      const browser = publicUrl.trim();
      const view = await api<ConnectionView>(`/api/connections/${service}`, {
        method: 'PUT',
        body: { baseUrl: baseUrl.trim(), ...(browser !== (connection?.publicUrl ?? '') ? { publicUrl: browser } : {}), ...(typed ? { apiKey: typed } : {}), enabled },
      });
      setApiKey('');
      setBaseUrl(view.baseUrl);
      setPublicUrl(view.publicUrl ?? '');
      setEnabled(view.enabled);
      setResult(null);
      setSaved(true);
      onSaved(view);
    } catch (e) {
      setProblem(toProblem(e));
    } finally {
      setBusy(null);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (connection && !sameUrl(baseUrl, connection.baseUrl)) {
      setSaved(false);
      setProblem(null);
      setConfirming(true);
      return;
    }
    void save();
  }

  async function test() {
    setProblem(null);
    setSaved(false);
    setResult(null);
    setConfirming(false);
    setBusy('test');
    const typed = apiKey.trim();
    // Typed values are tested without being saved; with nothing typed, the saved connection is tested and keeps the result.
    const typedValues = typed !== '' || !connection || !sameUrl(baseUrl, connection.baseUrl);
    try {
      const body = { baseUrl: baseUrl.trim(), ...(typed ? { apiKey: typed } : {}) };
      setResult(await api<ConnectionTestResponse>(`/api/connections/${service}/test`, { method: 'POST', ...(typedValues ? { body } : {}) }));
      if (!typedValues) onTested();
    } catch (e) {
      setProblem(toProblem(e));
    } finally {
      setBusy(null);
    }
  }

  function cancelConfirm() {
    setConfirming(false);
    saveButton.current?.focus();
  }

  const onConfirmKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') cancelConfirm();
  };

  const locked = connection?.definedByEnv === true;
  const where = `In ${name}: Settings → General → API Key.`;
  const keyHint = locked ? 'Defined by environment.' : connection ? `Key saved; leave blank to keep it. ${where}` : where;

  return (
    <Card aria-labelledby={headingId}>
      <CardHeader>
        <CardTitle id={headingId}>{name}</CardTitle>
        {locked ? <Badge>Defined by environment</Badge> : connection && <Badge variant={connection.enabled ? 'on' : 'default'}>{connection.enabled ? 'Enabled' : 'Disabled'}</Badge>}
      </CardHeader>
      <form className="flex flex-col" onSubmit={submit} noValidate>
        <Field
          label="Address (URL)"
          name={`${service}-url`}
          type="url"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={EXAMPLE[service]}
          hint={`The address this server uses to reach ${name}, for example ${EXAMPLE[service]}.`}
          error={problem?.field === 'baseUrl' ? problem.message : undefined}
          value={baseUrl}
          disabled={locked}
          readOnly={locked}
          onChange={(e) => {
            edited();
            setBaseUrl(e.target.value);
          }}
        />
        <Field
          label="Browser address (optional)"
          name={`${service}-public`}
          type="url"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          hint={`For “Open in ${name}” links. Fill this in if the address above does not open from your browser.`}
          error={problem?.field === 'publicUrl' ? problem.message : undefined}
          value={publicUrl}
          disabled={locked}
          readOnly={locked}
          onChange={(e) => {
            edited();
            setPublicUrl(e.target.value);
          }}
        />
        <Field
          label="API key"
          name={`${service}-key`}
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          hint={keyHint}
          error={problem?.field === 'apiKey' ? problem.message : undefined}
          value={apiKey}
          disabled={locked}
          readOnly={locked}
          placeholder={locked ? '••••••••' : undefined}
          onChange={(e) => {
            edited();
            setApiKey(e.target.value);
          }}
        />
        <Checkbox
          label="Enabled"
          hint={`When disabled, Allegarr ignores ${name} without clearing its settings.`}
          checked={enabled}
          disabled={locked}
          onCheckedChange={(checked) => {
            setSaved(false);
            setEnabled(checked);
          }}
        />

        {problem && !problem.field && (
          <AlertText variant="error" className="mb-3" role="alert">
            {problem.message}
          </AlertText>
        )}

        <div className={actions}>
          <Button variant="secondary" type="button" disabled={busy !== null} onClick={() => void test()}>
            Test
          </Button>
          {!locked && (
            <Button type="submit" disabled={busy !== null} ref={saveButton}>
              Save
            </Button>
          )}
        </div>

        {confirming && connection && (
          <Alert variant="warn" className="mt-4 p-4 [&_p]:mb-3" role="alertdialog" aria-labelledby={`${confirmId}-title`} aria-describedby={`${confirmId}-text`} onKeyDown={onConfirmKey}>
            <CardSubtitle id={`${confirmId}-title`}>Change the {name} address?</CardSubtitle>
            <p id={`${confirmId}-text`}>
              Titles and proposals from {name} will be cleared, because they may come from another instance, and the scan will start over for this service. The API key must be entered again: it is never sent to another address.
            </p>
            <div className={actions}>
              <Button variant="secondary" type="button" ref={cancel} onClick={cancelConfirm}>
                Cancel
              </Button>
              <Button type="button" onClick={() => void save()}>
                Change address
              </Button>
            </div>
          </Alert>
        )}

        <div className={feedback}>
          {result && (
            <p className={result.ok ? stateText.ok : stateText.bad} role="status">
              {result.ok ? `Connection successful, version ${result.version ?? 'unknown'}.` : `Test failed: ${result.error ?? 'unknown reason'}.`}
            </p>
          )}
          {saved && (
            <p className={stateText.ok} role="status">
              Saved.
            </p>
          )}
          {!result && !saved && <LastTest connection={connection} />}
        </div>
      </form>
    </Card>
  );
}

/** What the last saved test said. Radarr, Sonarr and the integrations keep the same four facts. */
export function LastTest({ connection }: { connection: Pick<ConnectionView, 'lastTestedAt' | 'lastTestOk' | 'lastTestError' | 'version'> | undefined }) {
  if (!connection) return <p className={stateText.idle}>Not connected yet.</p>;
  if (!connection.lastTestedAt || connection.lastTestOk === null) return <p className={stateText.idle}>Not tested yet.</p>;
  const when = formatDateTime(connection.lastTestedAt);
  return connection.lastTestOk ? (
    <p className={stateText.ok}>
      Last test: succeeded on {when}
      {connection.version ? `, version ${connection.version}` : ''}.
    </p>
  ) : (
    <p className={stateText.bad}>
      Last test: failed on {when}
      {connection.lastTestError ? `. ${connection.lastTestError}` : '.'}
    </p>
  );
}