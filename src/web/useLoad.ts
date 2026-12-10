import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api.js';
import { reuse } from './sameContent.js';

export type Load<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T };

export const messageOf = (e: unknown): string => (e instanceof ApiError ? e.message : 'Une erreur inattendue est survenue.');

/**
 * Reads one API path. `retry` starts over with the loading state; `refresh` reloads quietly, keeping what is shown.
 * A path that changes within the same `group` (filters of one list) also reloads quietly; a new group starts over.
 */
export function useLoad<T>(path: string, group?: string) {
  const [state, setState] = useState<Load<T>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const quiet = useRef(false);
  const lastGroup = useRef<string | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    const sameGroup = group !== undefined && lastGroup.current === group;
    lastGroup.current = group;
    if (!quiet.current) setState((previous) => (sameGroup && previous.status === 'ready' ? previous : { status: 'loading' }));
    quiet.current = false;
    api<T>(path, { signal: controller.signal }).then(
      (data) =>
        setState((previous) => {
          if (previous.status !== 'ready') return { status: 'ready', data };
          const shared = reuse(previous.data, data);
          return shared === previous.data ? previous : { status: 'ready', data: shared };
        }),
      (e: unknown) => {
        if (!controller.signal.aborted) setState({ status: 'error', message: messageOf(e) });
      },
    );
    return () => controller.abort();
  }, [path, group, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const refresh = useCallback(() => {
    quiet.current = true;
    setAttempt((n) => n + 1);
  }, []);
  const setData = useCallback((data: T) => setState({ status: 'ready', data }), []);
  return { state, retry, refresh, setData };
}
