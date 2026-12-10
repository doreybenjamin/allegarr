import { useId, useState, type FormEvent, type ReactNode } from 'react';
import type { ConnectionTestResponse, IntegrationService, IntegrationView } from '../../../shared/types.js';
import { api, ApiError } from '../../api.js';
import { Checkbox } from '../../components/Checkbox.js';
import { Field } from '../../components/Field.js';
import { messageOf } from '../../useLoad.js';
import { LastTest, sameUrl } from './ConnectionForm.js';
import { Button } from '@/components/ui/button.js';
import { AlertText } from '@/components/ui/alert.js';
import { Badge } from '@/components/ui/badge.js';
import { Card, CardHeader, CardTitle } from '@/components/ui/card.js';
import { actions, feedback, lead, stateText } from '@/lib/classes.js';

interface Copy {
  name: string;
  example: string;
  /** What Allegarr does with the service, said before anything is typed. */
  purpose: string;
  /** qBittorrent signs in with a user name and a password; Trakt with a client id. */
  username: boolean;
  usernameLabel?: string;
  secretLabel: string;
  secretWhere: string;
  secretKept: string;
}

const COPY: Record<IntegrationService, Copy> = {
  qbittorrent: {
    name: 'qBittorrent',
    example: 'http://qbittorrent:8080',
    purpose: 'Allegarr reads free disk space and finished torrents there. It removes a torrent only on your click, or by automatic cleanup if you turn it on.',
    username: true,
    secretLabel: 'Password',
    secretWhere: 'The web UI password: Tools → Options → Web UI.',
    secretKept: 'Password saved; leave blank to keep it.',
  },
  prowlarr: {
    name: 'Prowlarr',
    example: 'http://prowlarr:9696',
    purpose: 'Allegarr reads your indexer list there. It does not change anything.',
    username: false,
    secretLabel: 'API key',
    secretWhere: 'In Prowlarr: Settings → General → API Key.',
    secretKept: 'Key saved; leave blank to keep it.',
  },
  tautulli: {
    name: 'Tautulli',
    example: 'http://tautulli:8181',
    purpose: 'Allegarr reads who watched which movies and series there. It does not change anything.',
    username: false,
    secretLabel: 'API key',
    secretWhere: 'In Tautulli: Settings → Web Interface → API Key.',
    secretKept: 'Key saved; leave blank to keep it.',
  },
  plex: {
    name: 'Plex',
    example: 'http://plex:32400',
    purpose: 'Allegarr reads your personal ratings there. It does not change anything.',
    username: false,
    secretLabel: 'Token',
    secretWhere:
      'In Plex Web: a title → Get Info → View XML, then copy X-Plex-Token from the URL (temporary). Long-lived token: Plex PIN auth, not offered here.',
    secretKept: 'Token saved; leave blank to keep it.',
  },
  trakt: {
    name: 'Trakt',
    example: 'https://api.trakt.tv',
    purpose: 'Allegarr reads your ratings there. Save the client, then link the account with a code.',
    username: true,
    usernameLabel: 'Client ID',
    secretLabel: 'Client secret',
    secretWhere: 'In Trakt: Settings → Your API Apps. The URL stays https://api.trakt.tv.',
    secretKept: 'Secret saved; leave blank to keep it.',
  },
  tmdb: {
    name: 'TMDB',
    example: 'https://api.themoviedb.org',
    purpose: 'Allegarr reads a network’s catalogue there, for Completion. It does not change anything.',
    username: false,
    secretLabel: 'API key',
    secretWhere: 'On themoviedb.org: Settings → API. The address stays https://api.themoviedb.org.',
    secretKept: 'Key saved; leave blank to keep it.',
  },
};

type Busy = 'test' | 'save' | null;
interface Problem {
  message: string;
  /** The field to put it on; the form itself when absent. */
  field?: 'baseUrl' | 'username' | 'secret';
}

function toProblem(e: unknown): Problem {
  if (e instanceof ApiError) {
    if (e.code === 'API_KEY_REQUIRED' || e.code === 'INVALID_API_KEY') return { message: e.message, field: 'secret' };
    if (e.code === 'USERNAME_REQUIRED') return { message: e.message, field: 'username' };
    if (e.code === 'INVALID_URL') return { message: e.message, field: 'baseUrl' };
  }
  return { message: messageOf(e) };
}

interface Props {
  service: IntegrationService;
  integration: IntegrationView | undefined;
  onSaved: (saved: IntegrationView) => void;
  /** The saved connection was tested: its stored result changed. */
  onTested: () => void;
  /** What the service lets Allegarr read, shown under the form once it is connected. */
  children?: ReactNode;
}

export function IntegrationForm({ service, integration, onSaved, onTested, children }: Props) {
  const copy = COPY[service];
  const locked = integration?.definedByEnv === true;
  const headingId = useId();
  const [baseUrl, setBaseUrl] = useState(integration?.baseUrl ?? '');
  const [username, setUsername] = useState(integration?.username ?? '');
  const [secret, setSecret] = useState('');
  const [enabled, setEnabled] = useState(integration?.enabled ?? true);
  const [busy, setBusy] = useState<Busy>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [result, setResult] = useState<ConnectionTestResponse | null>(null);
  const [saved, setSaved] = useState(false);

  const edited = () => {
    setSaved(false);
    setResult(null);
    setProblem(null);
  };

  // A password is sent as typed; a key never holds spaces around it.
  const typedSecret = () => (copy.username ? secret : secret.trim());
  const typed = () => ({ baseUrl: baseUrl.trim(), ...(copy.username ? { username: username.trim() } : {}), ...(typedSecret() ? { secret: typedSecret() } : {}) });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    edited();
    setBusy('save');
    try {
      const view = await api<IntegrationView>(`/api/integrations/${service}`, { method: 'PUT', body: { ...typed(), enabled } });
      setSecret('');
      setBaseUrl(view.baseUrl);
      setUsername(view.username ?? '');
      setEnabled(view.enabled);
      setSaved(true);
      onSaved(view);
    } catch (e) {
      setProblem(toProblem(e));
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    edited();
    setBusy('test');
    // Typed values are tested without being saved; with nothing typed, the saved connection is tested and keeps the result.
    const typedValues = typedSecret() !== '' || !integration || !sameUrl(baseUrl, integration.baseUrl) || username.trim() !== (integration.username ?? '');
    try {
      setResult(await api<ConnectionTestResponse>(`/api/integrations/${service}/test`, { method: 'POST', ...(typedValues ? { body: typed() } : {}) }));
      if (!typedValues) onTested();
    } catch (e) {
      setProblem(toProblem(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card aria-labelledby={headingId}>
      <CardHeader>
        <CardTitle id={headingId}>{copy.name}</CardTitle>
        {locked ? <Badge>Defined by environment</Badge> : integration && <Badge variant={integration.enabled ? 'on' : 'default'}>{integration.enabled ? 'Enabled' : 'Disabled'}</Badge>}
      </CardHeader>
      <p className={lead}>{copy.purpose}</p>
      <form className="flex flex-col" onSubmit={(e) => void submit(e)} noValidate>
        <Field
          label="Address (URL)"
          name={`${service}-url`}
          type="url"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={copy.example}
          hint={`The address this server uses to reach ${copy.name}, for example ${copy.example}.`}
          error={problem?.field === 'baseUrl' ? problem.message : undefined}
          value={baseUrl}
          disabled={locked}
          readOnly={locked}
          onChange={(e) => {
            edited();
            setBaseUrl(e.target.value);
          }}
        />
        {copy.username && (
          <Field
            label={copy.usernameLabel ?? 'Username'}
            name={`${service}-username`}
            type="text"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            error={problem?.field === 'username' ? problem.message : undefined}
            value={username}
            disabled={locked}
            readOnly={locked}
            onChange={(e) => {
              edited();
              setUsername(e.target.value);
            }}
          />
        )}
        <Field
          label={copy.secretLabel}
          name={`${service}-secret`}
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          hint={integration ? `${copy.secretKept} ${copy.secretWhere}` : copy.secretWhere}
          error={problem?.field === 'secret' ? problem.message : undefined}
          value={secret}
          disabled={locked}
          readOnly={locked}
          placeholder={locked ? '••••••••' : undefined}
          onChange={(e) => {
            edited();
            setSecret(e.target.value);
          }}
        />
        <Checkbox
          label="Enabled"
          hint={`When disabled, Allegarr ignores ${copy.name} without clearing its settings.`}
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
            <Button type="submit" disabled={busy !== null}>
              Save
            </Button>
          )}
        </div>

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
          {!result && !saved && <LastTest connection={integration} />}
        </div>
      </form>
      {children}
    </Card>
  );
}