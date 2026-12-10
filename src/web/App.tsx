import { useCallback, useEffect, useState } from 'react';
import type { ConnectionView, MeResponse, SetupStatusResponse } from '../shared/types.js';
import { api, ApiError } from './api.js';
import { PAGE_TITLE_ID, usePageTitle } from './components/PageHeading.js';
import { Shell } from './components/Shell.js';
import { Activity } from './pages/Activity.js';
import { Cleanup } from './pages/Cleanup.js';
import { Library } from './pages/Library.js';
import { Journal } from './pages/Journal.js';
import { Login } from './pages/Login.js';
import { Overview } from './pages/Overview.js';
import { Finished } from './pages/Finished.js';
import { Replacements } from './pages/Replacements.js';
import { Running } from './pages/Running.js';
import { Settings } from './pages/Settings.js';
import { Completion, CompletionSelection } from './pages/Completion.js';
import { Setup } from './pages/Setup.js';
import { navigate, useRoute, type Route } from './router.js';
import { AlertText } from '@/components/ui/alert.js';
import { Button } from '@/components/ui/button.js';

type Auth =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'setup' }
  | { kind: 'anonymous' }
  | { kind: 'user'; me: MeResponse; /** What the server says is connected, or null if it could not be read: nobody is redirected then. */ connections: ConnectionView[] | null };

/** The connections, or null if they cannot be read. */
async function readConnections(): Promise<ConnectionView[] | null> {
  try {
    return await api<ConnectionView[]>('/api/connections');
  } catch {
    return null;
  }
}

/** First setup, then login, then the app. The server decides each step; nothing is remembered in the browser. */
async function readAuth(): Promise<Auth> {
  try {
    const { needsSetup } = await api<SetupStatusResponse>('/api/setup/status');
    if (needsSetup) return { kind: 'setup' };
    const me = await api<MeResponse>('/api/auth/me');
    return { kind: 'user', me, connections: await readConnections() };
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return { kind: 'anonymous' };
    return { kind: 'error', message: e instanceof ApiError ? e.message : 'An unexpected error occurred.' };
  }
}

/** The panel shown when the server cannot be reached at all. */
function Unreachable({ message, onRetry }: { message: string; onRetry: () => void }) {
  usePageTitle('Allegarr is unreachable');
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-page flex-col items-center justify-center gap-6 px-4 py-8 max-xs:justify-start" aria-labelledby={PAGE_TITLE_ID}>
      <section className="w-full max-w-[420px] rounded-lg border border-line bg-panel p-8 max-xs:p-6">
        <h1 id={PAGE_TITLE_ID} tabIndex={-1} className="mb-4 text-lg leading-[1.2] font-semibold tracking-[-0.01em] text-balance">
          Allegarr is unreachable
        </h1>
        <AlertText variant="error" className="mb-3" role="alert">
          {message}
        </AlertText>
        <Button className="w-full" type="button" onClick={onRetry}>
          Try again
        </Button>
      </section>
    </main>
  );
}

function page(route: Route, signedOut: (message: string) => void) {
  switch (route) {
    case '/remplacements':
      return <Replacements />;
    case '/en-cours':
      return <Running />;
    case '/termines':
      return <Finished />;
    case '/nettoyage':
      return <Cleanup />;
    case '/bibliotheque':
      return <Library />;
    case '/completion':
      return <Completion />;
    case '/completion/selection':
      return <CompletionSelection />;
    case '/activite':
      return <Activity />;
    case '/journal':
      return <Journal />;
    case '/reglages':
      return <Settings onSignedOut={signedOut} />;
    default:
      return <Overview />;
  }
}

export function App() {
  const [auth, setAuth] = useState<Auth>({ kind: 'loading' });
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [shellError, setShellError] = useState<string | null>(null);
  const route = useRoute();

  const refresh = useCallback(async () => {
    const next = await readAuth();
    // Put the URL where the state says the user belongs before showing it.
    if (next.kind === 'setup') navigate('/configuration', { replace: true });
    else if (next.kind === 'anonymous') navigate('/connexion', { replace: true });
    else if (next.kind === 'user') {
      // Nothing works until a service is connected: start at the connections. The user stays free to go elsewhere.
      if (next.connections?.length === 0) navigate('/reglages', { replace: true });
      else if (window.location.pathname === '/connexion' || window.location.pathname === '/configuration') navigate('/', { replace: true });
    }
    setAuth(next);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // A 401 from any call sends the URL to /connexion while the app still thinks it is signed in: check again.
  useEffect(() => {
    if (auth.kind === 'user' && route === '/connexion') void refresh();
  }, [auth.kind, route, refresh]);

  // An error shown in the shell belongs to the page the user was on.
  useEffect(() => setShellError(null), [route]);

  async function logout() {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch (e) {
      // A 401 means the session was already gone, so the user is out either way. Anything else: still signed in.
      if (!(e instanceof ApiError && e.status === 401)) {
        setShellError(`Sign-out failed. ${e instanceof ApiError ? e.message : 'Try again in a moment.'}`);
        return;
      }
    }
    setAuth({ kind: 'anonymous' });
    navigate('/connexion');
  }

  /** The server closed this session (new password, all sessions revoked): back to the login page, with the reason. */
  function signedOut(message: string) {
    setLoginNotice(message);
    setAuth({ kind: 'anonymous' });
    navigate('/connexion');
  }

  switch (auth.kind) {
    case 'loading':
      return (
        <main className="mx-auto flex min-h-screen w-full max-w-page flex-col items-center justify-center gap-6 px-4 py-8 max-xs:justify-start">
          <p className="text-muted-foreground" role="status">
            Loading…
          </p>
        </main>
      );
    case 'error':
      return (
        <Unreachable
          message={auth.message}
          onRetry={() => {
            setAuth({ kind: 'loading' });
            void refresh();
          }}
        />
      );
    case 'setup':
      return <Setup onDone={() => void refresh()} />;
    case 'anonymous':
      return (
        <Login
          notice={loginNotice}
          onDone={() => {
            setLoginNotice(null);
            void refresh();
          }}
        />
      );
    case 'user':
      return (
        <Shell username={auth.me.username} connections={auth.connections} onLogout={() => void logout()} error={shellError}>
          {page(route, signedOut)}
        </Shell>
      );
  }
}
