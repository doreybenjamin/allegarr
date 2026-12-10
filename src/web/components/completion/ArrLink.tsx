import { ExternalIcon } from '../icons.js';
import { Button } from '@/components/ui/button.js';
import { cn } from '@/lib/utils.js';

/** The page of one title in Radarr or Sonarr, in a new tab. The server finds the address: the browser only follows. */
export function ArrLink({ kind, arrId, label, className }: { kind: 'movie' | 'series'; arrId: number; label: string; className?: string }) {
  const service = kind === 'movie' ? 'radarr' : 'sonarr';
  const name = kind === 'movie' ? 'Radarr' : 'Sonarr';
  return (
    <Button asChild variant="ghost" size="sm" className={cn('no-underline', className)}>
      <a href={`/api/open/${service}/${arrId}`} target="_blank" rel="noreferrer" aria-label={`Open ${label} in ${name}`}>
        <ExternalIcon className="size-3.5" />
        {`Open in ${name}`}
      </a>
    </Button>
  );
}