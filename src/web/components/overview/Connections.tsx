import type { ServiceHealth } from '../../../shared/types.js';
import { formatWhen, SERVICE_NAME } from '../../format.js';
import { useOptionalLive } from '../../live.js';
import { Link } from '../Link.js';
import { Alert } from '@/components/ui/alert.js';
import { Button } from '@/components/ui/button.js';
import { cn } from '@/lib/utils.js';
import { StatusDot } from '../StatusDot.js';

const STATE: Record<ServiceHealth['status'], string> = {
  reachable: 'Reachable',
  unreachable: 'Unreachable',
  unknown: 'Not contacted yet',
  disabled: 'Disabled',
  unconfigured: 'Not configured',
};

const needsAttention = (health: ServiceHealth): boolean => health.status !== 'reachable' && health.status !== 'unknown';

/** Quiet when everything works: a service that does not answer is the only thing worth the top of the page. */
export function ServiceAlerts({ services }: { services: ServiceHealth[] }) {
  // A service that is off or not set up is told in the rail; one that stopped answering is worth the top of the page.
  const problems = services.filter((health) => health.status === 'unreachable');
  if (problems.length === 0) return null;
  return (
    <ul className="mb-6 flex list-none flex-col gap-2 p-0" aria-label="Connections to check">
      {problems.map((health) => (
        <li key={health.service} role="alert">
          <Alert
            variant={health.status === 'unreachable' ? 'danger' : 'warn'}
            className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg px-4 py-3', health.status === 'unreachable' ? '[&_strong]:text-bad-text' : '[&_strong]:text-warn')}
          >
            <span>
              <strong>{`${SERVICE_NAME[health.service]}: ${STATE[health.status].toLowerCase()}.`}</strong>{' '}
              {health.status === 'unconfigured' || health.status === 'disabled' ? 'No reads or searches until it is.' : health.lastOkAt ? `Last successful exchange: ${formatWhen(health.lastOkAt)}.` : 'No successful exchange yet.'}
            </span>
            <Button asChild variant="secondary" size="sm">
              <Link to="/reglages" aria-label={`Open ${SERVICE_NAME[health.service]} settings`}>
                Open settings
              </Link>
            </Button>
          </Alert>
        </li>
      ))}
    </ul>
  );
}

/** The same warning as the overview, from the read the shell already made. Nothing extra is fetched. */
export function ConnectionBanner() {
  const live = useOptionalLive();
  if (!live || live.overview.state.status !== 'ready') return null;
  return <ServiceAlerts services={live.overview.state.data.services} />;
}

/** One entry per service in the rail, from the calls Allegarr makes anyway: it never calls just to know. */
export function ServiceList({ services }: { services: ServiceHealth[] }) {
  return (
    <section className="max-narrow:hidden" aria-labelledby="connections-title">
      <h2 id="connections-title" className="sr-only">
        Connections
      </h2>
      <ul className="m-0 flex list-none items-center gap-4 p-0">
        {services.map((health) => {
          // Switched off is a choice, not a failure: it stays grey. Red is for a service that should answer and does not.
          const tone = health.status === 'reachable' ? 'ok' : health.status !== 'disabled' && needsAttention(health) ? 'bad' : 'idle';
          // A green dot says it works: the word would only repeat it. It stays for the screen reader and on hover.
          const quiet = health.status === 'reachable';
          return (
            <li key={health.service} data-tone={tone} className="flex items-center gap-1.5 whitespace-nowrap" title={quiet ? STATE[health.status] : undefined}>
              <StatusDot tone={tone} />
              <span className="flex items-baseline gap-2 text-body">
                <span className="font-medium text-foreground">{SERVICE_NAME[health.service]}</span>
                <span data-slot="service-state" className={cn('text-muted-foreground', quiet && 'sr-only', tone === 'bad' && 'font-semibold text-bad-text')}>{STATE[health.status]}</span>
                {/* The last answer stays for the screen reader; sighted users read the state, and the tooltip of a quiet one. */}
                {health.lastOkAt && <span className="sr-only">{`Last contact ${formatWhen(health.lastOkAt)}`}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
