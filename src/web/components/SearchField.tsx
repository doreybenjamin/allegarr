import { useId } from 'react';
import { Input } from '@/components/ui/input.js';
import { Label } from '@/components/ui/label.js';
import { cn } from '@/lib/utils.js';
import { SearchIcon } from './icons.js';

/** A search box with its icon inside. The label is kept for the screen reader. */
export function SearchField({ value, onChange, placeholder, className }: { value: string; onChange: (value: string) => void; placeholder: string; className?: string }) {
  const id = useId();
  return (
    <div className={cn('relative min-w-0', className)}>
      <Label className="sr-only" htmlFor={id}>
        Rechercher
      </Label>
      <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-[15px] -translate-y-1/2 text-text-dim" />
      <Input id={id} className="h-8 border-line-strong pl-[34px]" type="search" value={value} maxLength={100} autoComplete="off" spellCheck={false} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
