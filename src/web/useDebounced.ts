import { useEffect, useState } from 'react';

const DELAY_MS = 300;

/** A value, once it has stopped changing: the search typed, read once the typing pauses. */
export function useDebounced(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), DELAY_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}
