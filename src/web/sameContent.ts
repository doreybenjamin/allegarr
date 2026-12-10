const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `next`, except that every part with the same content as in `previous` is `previous`'s own object. When nothing
 * changed, `previous` itself comes back: a state set to it does not render again, and a memoised row whose title did
 * not change keeps its props. API answers are plain JSON, so only arrays, objects and primitives are compared.
 */
export function reuse<T>(previous: unknown, next: T): T {
  if (Object.is(previous, next)) return next;
  if (Array.isArray(previous) && Array.isArray(next)) {
    const merged = next.map((item, i) => (i < previous.length ? reuse(previous[i], item) : item)) as unknown[];
    return (merged.length === previous.length && merged.every((item, i) => item === previous[i]) ? previous : merged) as T;
  }
  if (isObject(previous) && isObject(next)) {
    const keys = Object.keys(next);
    const merged: Record<string, unknown> = {};
    for (const key of keys) merged[key] = key in previous ? reuse(previous[key], next[key]) : next[key];
    const same = keys.length === Object.keys(previous).length && keys.every((key) => key in previous && merged[key] === previous[key]);
    return (same ? previous : merged) as T;
  }
  return next;
}
