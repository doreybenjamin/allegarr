import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api } from './api.js';
import { reuse } from './sameContent.js';
import { messageOf, type Load } from './useLoad.js';

function subscribeVisibility(listener: () => void): () => void {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
}

const isVisible = () => document.visibilityState !== 'hidden';

/**
 * Reads one API path and reads it again after `delayFor(data)` milliseconds, or never if that gives null. Nothing is
 * read while the tab is hidden; coming back reads at once. A failed read keeps the last data and sets `stale`. A change
 * of `readAgainOn` also reads again. An answer with the same content as the data already held changes nothing, so
 * nothing renders again. `initial` is data another read already brought: it is shown at once and not read again at mount.
 * `reads` counts the answers, equal or not.
 */
export function usePolled<T>(path: string, delayFor: (data: T | null) => number | null = () => null, readAgainOn?: unknown, initial?: T) {
  const [state, setState] = useState<Load<T>>(initial === undefined ? { status: 'loading' } : { status: 'ready', data: initial });
  const [stale, setStale] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Counts answered reads: the next wait starts from each answer.
  const [answered, setAnswered] = useState(0);
  const lastPath = useRef(path);
  // The data handed in at mount stands for the first read, as long as nothing asks for another one.
  const seeded = useRef({ path, readAgainOn });
  const visible = useSyncExternalStore(subscribeVisibility, isVisible);
  const wasVisible = useRef(visible);

  useEffect(() => {
    if (lastPath.current !== path) {
      lastPath.current = path;
      setState({ status: 'loading' });
      setStale(false);
    }
    if (initial !== undefined && attempt === 0 && path === seeded.current.path && Object.is(readAgainOn, seeded.current.readAgainOn)) return;
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal }).then(
      (data) => {
        if (controller.signal.aborted) return;
        setState((previous) => {
          if (previous.status !== 'ready') return { status: 'ready', data };
          const shared = reuse(previous.data, data);
          return shared === previous.data ? previous : { status: 'ready', data: shared };
        });
        setStale(false);
        setAnswered((n) => n + 1);
      },
      (e: unknown) => {
        if (controller.signal.aborted) return;
        setState((previous) => (previous.status === 'ready' ? previous : { status: 'error', message: messageOf(e) }));
        setStale(true);
        setAnswered((n) => n + 1);
      },
    );
    return () => controller.abort();
  }, [path, attempt, readAgainOn]);

  const delay = delayFor(state.status === 'ready' ? state.data : null);

  useEffect(() => {
    if (delay === null || !visible) return;
    const timer = setTimeout(() => setAttempt((n) => n + 1), delay);
    return () => clearTimeout(timer);
  }, [delay, answered, visible]);

  useEffect(() => {
    if (visible && !wasVisible.current && delay !== null) setAttempt((n) => n + 1);
    wasVisible.current = visible;
  }, [visible, delay]);

  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setStale(false);
    setAttempt((n) => n + 1);
  }, []);
  return { state, stale, refresh, retry, reads: answered };
}
