import { useEffect, useState } from 'react';
import type { Service } from '../../shared/types.js';
import { api } from '../api.js';
import { useLive } from '../live.js';
import { messageOf } from '../useLoad.js';
import { Link } from './Link.js';
import { ProgressBanner } from './ProgressBanner.js';
import { Button } from '@/components/ui/button.js';

const STALE_NOTE = 'Could not refresh: last known data.';

/** The scan status of every screen: shows what the shared reads bring and sends pause and resume. */
export function ScanBanner() {
  const { progress, connections } = useLive();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const kind = progress.state.status === 'ready' ? progress.state.data.state.kind : null;

  // A refusal no longer applies once the scan has moved on.
  useEffect(() => setActionError(null), [kind]);

  if (connections.state.status === 'ready' && connections.state.data.length === 0) {
    return (
      <div className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border border-line bg-panel px-4 py-3 text-xs text-muted-foreground max-narrow:p-3">
        <div className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1">
          <span className="min-w-0 text-foreground [overflow-wrap:anywhere] max-narrow:w-full">No connection: the scan is waiting for Radarr or Sonarr.</span>
          <Button asChild variant="secondary" size="sm" className="min-h-8 flex-none max-narrow:px-3 max-narrow:py-0">
            <Link to="/reglages">
              Connect Radarr or Sonarr
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  if (progress.state.status !== 'ready') {
    const failed = progress.state.status === 'error';
    return (
      <div className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border border-line bg-panel px-4 py-3 text-xs text-muted-foreground max-narrow:p-3">
        <div className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1">
          <span className={failed ? 'text-warn' : 'min-w-0 text-foreground [overflow-wrap:anywhere] max-narrow:w-full'}>{failed ? 'Scan progress is unavailable for now.' : 'Loading scan progress…'}</span>
        </div>
      </div>
    );
  }

  const scanServices = connections.state.status === 'ready' ? connections.state.data.filter((c) => c.enabled).map((c) => c.service) : [];

  async function send(path: '/api/scan/pause' | '/api/scan/resume' | '/api/scan/stop' | '/api/scan/now', body?: { service?: Service }) {
    setBusy(true);
    setActionError(null);
    try {
      await api(path, body ? { method: 'POST', body } : { method: 'POST' });
    } catch (e) {
      setActionError(messageOf(e));
    } finally {
      setBusy(false);
      progress.refresh();
    }
  }

  return (
    <ProgressBanner
      progress={progress.state.data}
      busy={busy}
      onPause={() => void send('/api/scan/pause')}
      onResume={() => void send('/api/scan/resume')}
      onStop={() => void send('/api/scan/stop')}
      onScanNow={(service) => void send('/api/scan/now', service ? { service } : {})}
      scanServices={scanServices}
      note={actionError ?? (progress.stale ? STALE_NOTE : null)}
    />
  );
}
