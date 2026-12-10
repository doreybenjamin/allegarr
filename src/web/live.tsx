import { createContext, useContext, type ReactNode } from 'react';
import type { CandidatesResponse, ConnectionView, OverviewResponse, ScanProgress } from '../shared/types.js';
import { useRoute } from './router.js';
import { usePolled } from './usePolled.js';

const QUIET_MS = 30_000;
const BUSY_MS = 5_000;
const NO_CONNECTION_MS = 10_000;
const COUNT_POLL_MS = 60_000;
const OVERVIEW_POLL_MS = 60_000;

type Polled<T> = ReturnType<typeof usePolled<T>>;

interface Live {
  /** The scan state: read once for the whole app, by the banner and the pages that need it. */
  progress: Polled<ScanProgress>;
  connections: Polled<ConnectionView[]>;
  /** The figures and the health of the services: the rail shows the services, the overview the figures. */
  overview: Polled<OverviewResponse>;
  /** How many titles have a replacement to offer, for the rail. */
  candidatesCount: number;
}

const LiveContext = createContext<Live | null>(null);

/**
 * The reads every screen shares, made once here: the scan state, the connections and the count for the rail. A page that
 * needs one of them asks for it instead of reading it again. `initialConnections` is what the sign-in check already read.
 */
export function LiveProvider({ initialConnections, children }: { initialConnections?: ConnectionView[] | null | undefined; children: ReactNode }) {
  const route = useRoute();
  const progress = usePolled<ScanProgress>('/api/progress', (data) => (data?.state.kind === 'running' || data?.state.kind === 'scanning' ? BUSY_MS : QUIET_MS));
  // Connecting a service happens in the settings: read again on entering and on leaving them, and while there is none, now
  // and then. Moving between the other pages reads nothing.
  const connections = usePolled<ConnectionView[]>('/api/connections', (data) => (data?.length === 0 ? NO_CONNECTION_MS : null), route === '/reglages', initialConnections ?? undefined);
  // One title is enough to learn the total: the whole overview is not read for a number.
  const count = usePolled<CandidatesResponse>('/api/candidates?limit=1', () => COUNT_POLL_MS, route);
  const candidatesCount = count.state.status === 'ready' ? count.state.data.total : 0;
  const overview = usePolled<OverviewResponse>('/api/overview', () => OVERVIEW_POLL_MS);
  return <LiveContext value={{ progress, connections, overview, candidatesCount }}>{children}</LiveContext>;
}

export function useLive(): Live {
  const live = useContext(LiveContext);
  if (!live) throw new Error('useLive must be used inside a LiveProvider.');
  return live;
}

/** The shared reads when a component is in the shell, or null in a test that renders the page alone. */
export function useOptionalLive(): Live | null {
  return useContext(LiveContext);
}
