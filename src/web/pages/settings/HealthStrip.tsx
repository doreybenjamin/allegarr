import type { ConnectionView, IntegrationView } from '../../../shared/types.js';
import { formatWhen } from '../../format.js';
import { cn } from '@/lib/utils.js';

const DOT: Record<string, string> = { ok: 'before:bg-ok-fill', bad: 'before:bg-bad-fill', idle: 'before:bg-text-dim' };

type Tone = 'ok' | 'bad' | 'idle';

interface Tile {
  name: string;
  tone: Tone;
  text: string;
}

const NAMES = {
  radarr: 'Radarr',
  sonarr: 'Sonarr',
  qbittorrent: 'qBittorrent',
  prowlarr: 'Prowlarr',
  tautulli: 'Tautulli',
  plex: 'Plex',
  trakt: 'Trakt',
  tmdb: 'TMDB',
} as const;

/** One tile per service: whether it is connected, switched off, or last answered well, in a word. */
export function tileOf(name: string, c: ConnectionView | IntegrationView | undefined): Tile {
  if (!c) return { name, tone: 'idle', text: 'Not connected' };
  if (!c.enabled) return { name, tone: 'idle', text: 'Disabled' };
  if (c.lastTestOk === null || c.lastTestedAt === null) return { name, tone: 'idle', text: 'Never tested' };
  // qBittorrent already writes its version with a “v”.
  const version = c.version ? `v${c.version.replace(/^v/, '')} · ` : '';
  return c.lastTestOk ? { name, tone: 'ok', text: `${version}tested ${formatWhen(c.lastTestedAt)}` } : { name, tone: 'bad', text: `Failed ${formatWhen(c.lastTestedAt)}` };
}

/** The connected services side by side above their forms, so that the state of the whole chain reads at once. */
export function HealthStrip({ connections, integrations }: { connections: ConnectionView[]; integrations: IntegrationView[] }) {
  const tiles = [
    tileOf(NAMES.radarr, connections.find((c) => c.service === 'radarr')),
    tileOf(NAMES.sonarr, connections.find((c) => c.service === 'sonarr')),
    tileOf(NAMES.qbittorrent, integrations.find((i) => i.service === 'qbittorrent')),
    tileOf(NAMES.prowlarr, integrations.find((i) => i.service === 'prowlarr')),
    tileOf(NAMES.tautulli, integrations.find((i) => i.service === 'tautulli')),
    tileOf(NAMES.plex, integrations.find((i) => i.service === 'plex')),
    tileOf(NAMES.trakt, integrations.find((i) => i.service === 'trakt')),
    tileOf(NAMES.tmdb, integrations.find((i) => i.service === 'tmdb')),
  ];
  return (
    <ul className="mb-3 grid list-none grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] rounded-lg border border-line bg-panel p-0" aria-label="Connection status">
      {tiles.map((t) => (
        <li key={t.name} className="flex min-w-0 flex-col gap-0.5 border-l border-line px-5 py-4 first:border-l-0">
          <span className={cn('relative pl-3 text-body font-semibold text-foreground before:absolute before:top-[0.45em] before:left-0 before:size-[7px] before:rounded-full before:content-[""]', DOT[t.tone])}>{t.name}</span>
          <span className="pl-3 text-xs text-muted-foreground">{t.text}</span>
        </li>
      ))}
    </ul>
  );
}