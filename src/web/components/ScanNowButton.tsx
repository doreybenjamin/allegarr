import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { Service } from '../../shared/types.js';
import { RescanIcon } from './icons.js';
import { Button } from '@/components/ui/button.js';

const LONG: Record<Service, string> = { radarr: 'Scan movies', sonarr: 'Scan series' };
const SHORT: Record<Service, string> = { radarr: 'Movies', sonarr: 'Series' };

interface ScanNowButtonProps {
  /** The connected services. */
  services: Service[];
  busy: boolean;
  /** No service: films and series together, in one batch. */
  onScanNow: (service?: Service) => void;
}

/**
 * One button to start a manual scan. With a single connected service it scans that one; with both it opens the choice in
 * place: films and series together, or one of them. The choice is a plain group of buttons, reachable by Tab, closed by Escape.
 */
export function ScanNowButton({ services, busy, onScanNow }: ScanNowButtonProps) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const groupId = useId();

  // The focus follows the choice it opened, so the keyboard does not have to cross the page to reach it.
  useEffect(() => {
    if (open) first.current?.focus();
  }, [open]);

  const only = services.length === 1 ? services[0] : undefined;
  if (services.length === 0) return null;

  if (only) {
    return (
      <Button variant="secondary" size="sm" className="min-h-8 flex-none max-narrow:px-3 max-narrow:py-0" type="button" disabled={busy} aria-label={LONG[only]} onClick={() => onScanNow(only)}>
        <RescanIcon />
        <span className="max-narrow:hidden">{LONG[only]}</span>
        <span className="hidden max-narrow:inline">{SHORT[only]}</span>
      </Button>
    );
  }

  const choose = (service?: Service) => {
    setOpen(false);
    onScanNow(service);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !open) return;
    event.stopPropagation();
    setOpen(false);
    toggle.current?.focus();
  };

  return (
    <div className="flex flex-wrap gap-2" onKeyDown={onKeyDown}>
      <Button variant="secondary" size="sm" className="min-h-8 flex-none max-narrow:px-3 max-narrow:py-0"
        ref={toggle}
        type="button"
        disabled={busy}
        aria-expanded={open}
        aria-controls={open ? groupId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <RescanIcon />
        Scan
      </Button>
      {open && (
        <div className="flex flex-wrap gap-2" role="group" id={groupId} aria-label="What to scan">
          <Button variant="secondary" size="sm" className="min-h-8 flex-none max-narrow:px-3 max-narrow:py-0" ref={first} type="button" disabled={busy} onClick={() => choose()}>
            Movies and series
          </Button>
          <Button variant="secondary" size="sm" className="min-h-8 flex-none max-narrow:px-3 max-narrow:py-0" type="button" disabled={busy} onClick={() => choose('radarr')}>
            Movies
          </Button>
          <Button variant="secondary" size="sm" className="min-h-8 flex-none max-narrow:px-3 max-narrow:py-0" type="button" disabled={busy} onClick={() => choose('sonarr')}>
            Series
          </Button>
        </div>
      )}
    </div>
  );
}
