import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils.js';

/** A list of rows split by hairlines, each with a title, a line of facts and, on the right, an action or a badge. */
export function RowList({ className, ...props }: ComponentProps<'ul'>) {
  return <ul className={cn('m-0 mb-4 list-none border-t border-line p-0', className)} {...props} />;
}

export function Row({ className, ...props }: ComponentProps<'li'>) {
  return <li className={cn('flex items-center justify-between gap-4 border-b border-line py-3 max-narrow:flex-col max-narrow:items-start', className)} {...props} />;
}

export function RowMain({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('min-w-0', className)} {...props} />;
}

export function RowTitle({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex flex-wrap items-center gap-2 font-semibold [overflow-wrap:anywhere]', className)} {...props} />;
}

export function RowMeta({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('text-body text-muted-foreground', className)} {...props} />;
}
