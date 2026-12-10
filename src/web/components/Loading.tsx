import type { ReactNode } from 'react';
import { Skeleton } from '@/components/ui/skeleton.js';

/** What a screen shows while it loads: the shape of what is coming when given, else a few lines. The words are for the screen reader. */
export function Loading({ children }: { children?: ReactNode }) {
  return (
    <div role="status" aria-label="Loading" aria-busy="true" className="flex flex-col gap-3">
      {children ?? (
        <div className="flex max-w-[52rem] flex-col gap-3 rounded-lg border border-line bg-panel p-4">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-5/6" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      )}
      <span className="sr-only">Loading…</span>
    </div>
  );
}
