import { cn } from '@/lib/utils.js';

export type DotTone = 'idle' | 'busy' | 'paused' | 'bad' | 'ok';

const TONE: Record<DotTone, string> = {
  idle: 'bg-text-dim',
  busy: 'bg-accent motion-safe:animate-breathe',
  paused: 'bg-warn-fill',
  bad: 'bg-bad-fill',
  ok: 'bg-ok-fill',
};

/** A dot for a state. It never stands alone: the words beside it say the same thing. */
export function StatusDot({ tone, className }: { tone: DotTone; className?: string }) {
  return <span aria-hidden="true" data-slot="status-dot" className={cn('size-2 flex-none rounded-full', TONE[tone], className)} />;
}
