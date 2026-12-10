import { describe, expect, it } from 'vitest';
import { reuse } from '../../src/web/sameContent.js';

describe('reuse', () => {
  it('returns the previous value itself when the new one has the same content', () => {
    const previous = { a: 1, list: [{ id: 1, tags: ['x'] }, { id: 2, tags: [] }], n: null };
    const next = JSON.parse(JSON.stringify(previous)) as typeof previous;
    expect(next).not.toBe(previous);
    expect(reuse(previous, next)).toBe(previous);
  });

  it('keeps the parts that did not change and takes the ones that did', () => {
    const previous = { one: { id: 1, size: 5 }, two: { id: 2, size: 7 } };
    const next = { one: { id: 1, size: 5 }, two: { id: 2, size: 8 } };
    const merged = reuse(previous, next);
    expect(merged).toEqual(next);
    expect(merged).not.toBe(previous);
    expect(merged.one).toBe(previous.one);
    expect(merged.two).toEqual(next.two);
  });

  it('keeps the unchanged items of a list whose length changed', () => {
    const previous = [{ id: 1 }, { id: 2 }];
    const next = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const merged = reuse(previous, next);
    expect(merged).toEqual(next);
    expect(merged[0]).toBe(previous[0]);
    expect(merged[1]).toBe(previous[1]);
  });

  it('tells a list from an object, a null from an object, and keeps primitives', () => {
    expect(reuse<unknown>({ 0: 'a' }, ['a'])).toEqual(['a']);
    expect(reuse<unknown>(null, { a: 1 })).toEqual({ a: 1 });
    expect(reuse<unknown>({ a: 1 }, null)).toBeNull();
    expect(reuse(1, 2)).toBe(2);
    expect(reuse('a', 'a')).toBe('a');
    const previous = [1, 2];
    expect(reuse(previous, [1, 2])).toBe(previous);
  });

  it('does not treat a missing key and an undefined value as the same shape', () => {
    const previous: Record<string, unknown> = { a: 1 };
    const merged = reuse(previous, { a: 1, b: 2 });
    expect(merged).toEqual({ a: 1, b: 2 });
    expect(reuse({ a: 1, b: 2 } as Record<string, unknown>, { a: 1 })).toEqual({ a: 1 });
  });
});
