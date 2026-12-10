import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Alert } from '@/components/ui/alert.js';
import { Button } from '@/components/ui/button.js';
import { cn } from '@/lib/utils.js';

interface ConfirmBlockProps {
  label: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children: ReactNode;
  className?: string;
}

/** A question asked in place, next to what it is about. Takes the focus so that it is read and answered first. Escape cancels. */
export function ConfirmBlock({ label, confirmLabel, busy = false, onConfirm, onCancel, children, className }: ConfirmBlockProps) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => root.current?.focus(), []);
  function keyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || busy) return;
    event.preventDefault();
    onCancel();
  }
  return (
    <Alert variant="warn" className={cn('mt-4 p-4 focus:outline-none [&_p]:mb-3', className)} role="group" aria-label={label} ref={root} tabIndex={-1} onKeyDown={keyDown}>
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" type="button" disabled={busy} onClick={onConfirm}>
          {confirmLabel}
        </Button>
        <Button variant="secondary" size="sm" type="button" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </Alert>
  );
}
