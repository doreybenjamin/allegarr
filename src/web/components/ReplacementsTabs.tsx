import { formatNumber } from '../format.js';
import type { Route } from '../router.js';
import { cn } from '@/lib/utils.js';
import { Link } from './Link.js';

/** Where a replacement is chosen (To replace), followed (In progress) and looked up once ended (Finished): three pages of the same section. */
export function ReplacementsTabs({ current, running, waiting }: { current: Extract<Route, '/remplacements' | '/en-cours' | '/termines'>; running: number; waiting: boolean }) {
  const link = (to: typeof current, label: string, count: number, warn = false) => (
    <Link
      className="flex min-h-7 items-center gap-2 rounded-full px-3 text-xs font-medium text-foreground no-underline hover:bg-fill aria-[current=page]:bg-filter aria-[current=page]:text-on-filter max-narrow:min-h-10 max-narrow:flex-1 max-narrow:justify-center"
      to={to}
      {...(current === to ? { 'aria-current': 'page' as const } : {})}
    >
      {label}
      {count > 0 && (
        <span className={cn('rounded-sm bg-track px-2 text-2xs leading-[1.6] font-semibold text-inherit', warn && 'bg-warn-wash text-warn shadow-[inset_0_0_0_1px_var(--warn-line)]')}>{formatNumber(count)}</span>
      )}
    </Link>
  );
  return (
    <nav className="mb-4 flex w-fit gap-1 max-narrow:w-full" aria-label="Replacements">
      {link('/remplacements', 'To replace', 0)}
      {link('/en-cours', 'In progress', running, waiting)}
      {link('/termines', 'Finished', 0)}
    </nav>
  );
}
