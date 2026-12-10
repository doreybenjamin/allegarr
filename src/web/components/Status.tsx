import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils.js';

/** A bordered list of replacements, one line each. `stacked` puts the title, the state and the details one under the other. */
export function StatusList({ stacked = false, className, ...props }: ComponentProps<'ul'> & { stacked?: boolean }) {
  return (
    <ul
      className={cn(
        'm-0 list-none rounded-lg border border-line bg-panel p-0',
        stacked && '[&>li]:grid-cols-[minmax(0,1fr)] [&>li]:gap-y-1.5 [&_[data-slot=status-state]]:leading-[1.35]',
        className,
      )}
      {...props}
    />
  );
}

export function StatusLine({ className, ...props }: ComponentProps<'li'>) {
  return (
    <li
      className={cn('grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-x-4 gap-y-2 border-b border-row-line px-5 py-4 last:border-b-0 [&_[data-slot=release-name]]:col-span-full', className)}
      {...props}
    />
  );
}

export type StatusTone = 'running' | 'ok' | 'bad' | 'warn' | '';

const TONE: Record<StatusTone, string> = {
  '': '',
  running: 'font-semibold text-accent before:bg-accent',
  ok: 'font-semibold text-ok before:bg-ok',
  bad: 'font-semibold text-bad before:bg-bad',
  warn: 'font-semibold text-warn before:bg-warn',
};

/** A state in words, with a dot in front: the dot says it at a glance, the words carry it for everyone else. */
export function StatusState({ tone, className, ...props }: ComponentProps<'span'> & { tone: StatusTone }) {
  return (
    <span
      data-slot="status-state"
      className={cn('text-muted-foreground before:mr-2 before:inline-block before:size-2 before:rounded-full before:bg-text-dim before:align-[0.0625rem] before:content-[""]', TONE[tone], className)}
      {...props}
    />
  );
}

/** What a line adds after its state: dates, an indexer, a size, a note. */
export function StatusDetail({ className, ...props }: ComponentProps<'span'>) {
  return <span className={cn('col-span-full flex flex-wrap gap-x-3 gap-y-0.5 text-hint text-muted-foreground', className)} {...props} />;
}
