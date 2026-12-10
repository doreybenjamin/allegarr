import type { ConnectionView, IntegrationService, IntegrationView, Service } from '../../../shared/types.js';
import { Await } from '../../components/Await.js';
import { useOptionalLive } from '../../live.js';
import { useLoad, type Load } from '../../useLoad.js';
import { ConnectionForm } from './ConnectionForm.js';
import { HealthStrip } from './HealthStrip.js';
import { IntegrationForm } from './IntegrationForm.js';
import { ProwlarrIndexers } from './ProwlarrIndexers.js';
import { RegistryTokenForm } from './RegistryTokenForm.js';
import { TraktDevice } from './TraktDevice.js';
import { Alert } from '@/components/ui/alert.js';

const SERVICES: Service[] = ['radarr', 'sonarr'];
const INTEGRATIONS: IntegrationService[] = ['qbittorrent', 'prowlarr', 'tautulli', 'plex', 'trakt', 'tmdb'];

/** qBittorrent and Prowlarr: optional, and read on their own so that a failure here never hides Radarr and Sonarr. */
function IntegrationsSection({ load }: { load: ReturnType<typeof useLoad<IntegrationView[]>> }) {
  // The section above already says the page is loading: a second message would only repeat it.
  if (load.state.status === 'loading') return null;
  return (
    <Await load={load}>
      {(list) => (
        <>
          {INTEGRATIONS.map((service) => {
            const integration = list.find((i) => i.service === service);
            return (
              <IntegrationForm
                key={service}
                service={service}
                integration={integration}
                onSaved={(saved) => load.setData([...list.filter((i) => i.service !== service), saved])}
                onTested={load.refresh}
              >
                {/* Read again when the address changes or the connection is switched back on. */}
                {service === 'prowlarr' && integration?.enabled && <ProwlarrIndexers key={integration.baseUrl} />}
                {service === 'trakt' && integration?.enabled && <TraktDevice key={integration.baseUrl} />}
              </IntegrationForm>
            );
          })}
        </>
      )}
    </Await>
  );
}

/** In the shell, the list the shell already reads, read again after a save so the scan chip and banner follow; alone, its own read. */
export function ConnectionsSection() {
  const live = useOptionalLive();
  const integrations = useLoad<IntegrationView[]>('/api/integrations');
  return (
    <>
      {live && live.connections.state.status === 'ready' && integrations.state.status === 'ready' && (
        <HealthStrip connections={live.connections.state.data} integrations={integrations.state.data} />
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,28rem),1fr))] items-start gap-6 [&>:not([data-slot=card])]:col-span-full [&>[data-slot=card]]:max-w-none">
        {live ? <ConnectionList load={live.connections} onChanged={live.connections.refresh} /> : <OwnConnections />}
        <IntegrationsSection load={integrations} />
        <RegistryTokenForm />
      </div>
    </>
  );
}

function OwnConnections() {
  const load = useLoad<ConnectionView[]>('/api/connections');
  return <ConnectionList load={load} onChanged={load.refresh} />;
}

function ConnectionList({ load, onChanged }: { load: { state: Load<ConnectionView[]>; retry: () => void }; onChanged: () => void }) {
  return (
    <Await load={load}>
      {(list) => (
        <>
          {list.length === 0 && (
            <Alert className="max-w-[720px] px-4 py-3">
              Welcome to Allegarr. Connect Radarr or Sonarr: enter its URL and API key, test the connection, then save. Either one is enough. Keys stay encrypted on this server and are never shown again. A value set in the environment is marked “Defined by environment” and cannot be edited here.
            </Alert>
          )}
          {SERVICES.map((service) => (
            <ConnectionForm key={service} service={service} connection={list.find((c) => c.service === service)} onSaved={onChanged} onTested={onChanged} />
          ))}
        </>
      )}
    </Await>
  );
}
