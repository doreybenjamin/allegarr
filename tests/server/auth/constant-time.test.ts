import { describe, expect, it } from 'vitest';
import { safeEqual } from '../../../src/server/auth/crypto.js';

describe('safeEqual', () => {
  it('is length independent and exact', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', 'a')).toBe(false);
  });
});
