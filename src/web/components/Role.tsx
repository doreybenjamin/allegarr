import type { ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils.js';

/**
 * A small chip that says what a fact on a choice is: its gain, its note, its quality, its indexer, its language, a warning. The hue says the kind of
 * fact and never a state. `plain` drops the box where the facts run as one line of text; a warning and a free-leech stay boxed there.
 */
const roleVariants = cva(
  'inline-flex min-h-[22px] items-center gap-1 rounded-sm border border-transparent bg-chip-bg px-[7px] text-xs font-medium whitespace-nowrap text-chip-text [&_svg]:size-3.5',
  {
    variants: {
      kind: {
        fact: '',
        gain: 'bg-role-gain-bg text-role-gain',
        note: 'bg-role-note-bg text-role-note',
        quality: 'bg-role-note-bg text-role-note',
        'current-note': 'gap-[5px] bg-role-range-bg text-muted-foreground [&_svg]:text-role-note-high',
        'quality-1080': 'bg-role-1080-bg text-role-1080',
        indexer: 'bg-role-source-bg text-role-source',
        language: 'bg-role-lang-bg text-role-lang',
        warn: 'bg-warn-chip-bg text-warn',
        free: 'bg-role-gain-bg text-role-gain',
      },
      plain: {
        true: 'min-h-0 rounded-none border-0 bg-transparent p-0 font-normal',
        false: '',
      },
    },
    compoundVariants: [
      { kind: 'note', plain: true, className: 'gap-[0.35em] text-foreground' },
      { kind: 'fact', plain: true, className: 'text-foreground' },
      { kind: 'indexer', plain: true, className: 'inline max-w-full [overflow-wrap:break-word]' },
      // These two stay boxed inside a line of facts.
      { kind: 'warn', plain: true, className: 'min-h-[22px] rounded-sm border bg-warn-chip-bg px-[7px] font-medium' },
      { kind: 'free', plain: true, className: 'mr-[0.45em] min-h-[22px] rounded-sm border bg-role-gain-bg px-[7px] font-medium' },
    ],
    defaultVariants: { kind: 'fact', plain: false },
  },
);

export type RoleKind = NonNullable<VariantProps<typeof roleVariants>['kind']>;

export function Role({ kind = 'fact', plain = false, className, ...props }: ComponentProps<'span'> & VariantProps<typeof roleVariants>) {
  return <span data-role={kind} className={cn(roleVariants({ kind, plain }), className)} {...props} />;
}
