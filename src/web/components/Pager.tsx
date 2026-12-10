import { Button } from '@/components/ui/button.js';
import { formatNumber } from '../format.js';

interface PagerProps {
  label: string;
  /** 1-based number of the first and last line shown, and the total when it is known. */
  from: number;
  to: number;
  total?: number;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}

/** Previous and next, with where the page stands. */
export function Pager({ label, from, to, total, canPrev, canNext, onPrev, onNext }: PagerProps) {
  const range = `${formatNumber(from)}–${formatNumber(to)}`;
  return (
    <nav className="mt-4 flex flex-wrap items-center justify-end gap-2" aria-label={label}>
      <span className="mr-auto text-body text-muted-foreground">{total === undefined ? `Lines ${range}` : `${range} of ${formatNumber(total)}`}</span>
      <Button variant="secondary" size="sm" type="button" disabled={!canPrev} onClick={onPrev}>
        Previous
      </Button>
      <Button variant="secondary" size="sm" type="button" disabled={!canNext} onClick={onNext}>
        Next
      </Button>
    </nav>
  );
}
