import { describe, expect, it } from 'vitest';
import { batchKey, isInWindow, nextWindowStart } from '../../../src/server/scanner/window.js';

const PARIS = 'Europe/Paris';

/** 24 whole hours from 22:00 UTC the day before: they hold the 2-6 window of the local date in Paris and no other. */
function hoursOf(date: string): Date[] {
  const start = Date.parse(`${date}T00:00:00Z`) - 2 * 3600_000;
  return Array.from({ length: 24 }, (_, i) => new Date(start + i * 3600_000));
}

describe('isInWindow', () => {
  it.each([
    ['2026-06-10T00:30:00Z', true], // 2:30 in Paris
    ['2026-06-10T04:00:00Z', false], // 6:00 in Paris: the end is excluded
    ['2026-06-10T00:00:00Z', true], // 2:00: the start is included
    ['2026-06-09T23:59:00Z', false], // 1:59
  ])('window 2-6 at %s gives %s', (t, v) => expect(isInWindow(new Date(t), 2, 6, PARIS)).toBe(v));

  it('uses the configured time zone, not the process one', () => {
    expect(isInWindow(new Date('2026-06-10T00:30:00Z'), 2, 6, 'UTC')).toBe(false);
    expect(isInWindow(new Date('2026-06-10T00:30:00Z'), 2, 6, 'Asia/Tokyo')).toBe(false);
    expect(isInWindow(new Date('2026-06-10T00:30:00Z'), 9, 10, 'Asia/Tokyo')).toBe(true);
  });

  it('handles a window crossing midnight, on the batch of the starting night', () => {
    expect(isInWindow(new Date('2026-06-10T21:30:00Z'), 22, 6, PARIS)).toBe(true);
    expect(batchKey(new Date('2026-06-10T21:30:00Z'), 22, 6, PARIS)).toBe('2026-06-10');
    expect(batchKey(new Date('2026-06-11T01:00:00Z'), 22, 6, PARIS)).toBe('2026-06-10');
    expect(isInWindow(new Date('2026-06-11T12:00:00Z'), 22, 6, PARIS)).toBe(false);
  });

  it('is never open when the start equals the end', () => {
    expect(isInWindow(new Date('2026-06-10T00:30:00Z'), 2, 2, PARIS)).toBe(false);
  });
});

describe('batchKey', () => {
  it('is the local date of the window start, across a month and a year boundary', () => {
    expect(batchKey(new Date('2026-12-31T23:30:00Z'), 22, 6, PARIS)).toBe('2026-12-31');
    expect(batchKey(new Date('2027-01-01T03:00:00Z'), 22, 6, PARIS)).toBe('2026-12-31');
    expect(batchKey(new Date('2026-02-28T23:30:00Z'), 22, 6, PARIS)).toBe('2026-02-28');
    expect(batchKey(new Date('2026-03-01T01:30:00Z'), 22, 6, PARIS)).toBe('2026-02-28');
  });

  it.each(['2026-03-29', '2026-10-25'])('keeps one batch key across the DST change on %s', (d) => {
    const keys = new Set(hoursOf(d).filter((t) => isInWindow(t, 2, 6, PARIS)).map((t) => batchKey(t, 2, 6, PARIS)));
    expect(keys).toEqual(new Set([d]));
  });

  it.each(['2026-03-28', '2026-10-24'])('keeps one batch key for a night crossing the DST change after %s', (d) => {
    const from = Date.parse(`${d}T20:00:00Z`);
    const hours = Array.from({ length: 11 }, (_, i) => new Date(from + i * 3600_000)); // up to 06:00 UTC the next day
    const open = hours.filter((t) => isInWindow(t, 22, 6, PARIS));
    expect(open.length).toBeGreaterThan(5);
    expect(new Set(open.map((t) => batchKey(t, 22, 6, PARIS)))).toEqual(new Set([d]));
  });
});

describe('nextWindowStart', () => {
  it('is today when the window has not opened yet, tomorrow otherwise', () => {
    expect(nextWindowStart(new Date('2026-06-09T20:00:00Z'), 2, PARIS).toISOString()).toBe('2026-06-10T00:00:00.000Z');
    expect(nextWindowStart(new Date('2026-06-10T00:00:00Z'), 2, PARIS).toISOString()).toBe('2026-06-11T00:00:00.000Z');
    expect(nextWindowStart(new Date('2026-06-10T01:00:00Z'), 2, PARIS).toISOString()).toBe('2026-06-11T00:00:00.000Z');
  });

  it('follows the local offset in winter', () => {
    expect(nextWindowStart(new Date('2026-12-10T12:00:00Z'), 2, PARIS).toISOString()).toBe('2026-12-11T01:00:00.000Z');
  });

  it('opens at the first existing hour when the start hour is skipped by the spring change', () => {
    // 2026-03-29: 2:00 does not exist in Paris, the clock goes from 2:00 to 3:00 (01:00 UTC).
    expect(nextWindowStart(new Date('2026-03-28T12:00:00Z'), 2, PARIS).toISOString()).toBe('2026-03-29T01:00:00.000Z');
  });

  it('opens at the first occurrence when the start hour happens twice in autumn', () => {
    // 2026-10-25: 2:00 happens at 00:00 UTC (summer time) then at 01:00 UTC.
    expect(nextWindowStart(new Date('2026-10-24T12:00:00Z'), 2, PARIS).toISOString()).toBe('2026-10-25T00:00:00.000Z');
  });
});
