import { describe, expect, it } from 'vitest';
import { downloadCost, freeleechActive, trackerOf, type TrackerRule } from '../../../src/server/selection/download-cost.js';

const tracker = (over: Partial<TrackerRule> = {}): TrackerRule => ({ name: 'NORD', privacy: 'private', enabled: true, fullFreeleech: false, ...over });
const GB = 1024 ** 3;
const choice = { sizeBytes: 12 * GB, freeleech: false, protocol: 'torrent' as string | null, indexer: 'NORD (Prowlarr)' };

describe('trackerOf', () => {
  const list = [tracker(), tracker({ name: 'Quai Neuf' })];

  it('matches the indexer of a choice to a tracker, case and the Prowlarr suffix aside', () => {
    expect(trackerOf('NORD', list)?.name).toBe('NORD');
    expect(trackerOf('nord (Prowlarr)', list)?.name).toBe('NORD');
    expect(trackerOf('  Quai Neuf  (prowlarr) ', list)?.name).toBe('Quai Neuf');
  });

  it('matches nothing else: not a part of a name, not an empty name', () => {
    expect(trackerOf('NORD2', list)).toBeUndefined();
    expect(trackerOf('NOR', list)).toBeUndefined();
    expect(trackerOf('', list)).toBeUndefined();
  });
});

describe('downloadCost', () => {
  it('counts the size of the release on a private or semi-private tracker', () => {
    expect(downloadCost(choice, [tracker()])).toEqual({ freeleech: false, costBytes: 12 * GB });
    expect(downloadCost(choice, [tracker({ privacy: 'semiPrivate' })])).toEqual({ freeleech: false, costBytes: 12 * GB });
  });

  it('counts nothing for a freeleech release, or on a tracker in freeleech for everything', () => {
    expect(downloadCost({ ...choice, freeleech: true }, [tracker()])).toEqual({ freeleech: true, costBytes: 0 });
    expect(downloadCost(choice, [tracker({ fullFreeleech: true })])).toEqual({ freeleech: true, costBytes: 0 });
  });

  it('counts nothing on a public tracker or on usenet, without calling it freeleech', () => {
    expect(downloadCost(choice, [tracker({ privacy: 'public' })])).toEqual({ freeleech: false, costBytes: 0 });
    expect(downloadCost({ ...choice, protocol: 'usenet' }, [])).toEqual({ freeleech: false, costBytes: 0 });
  });

  it('does not invent a cost for a tracker it does not know, that is switched off or of unknown privacy', () => {
    expect(downloadCost(choice, [])).toEqual({ freeleech: false, costBytes: null });
    expect(downloadCost(choice, [tracker({ enabled: false })])).toEqual({ freeleech: false, costBytes: null });
    expect(downloadCost(choice, [tracker({ privacy: 'unknown' })])).toEqual({ freeleech: false, costBytes: null });
    expect(downloadCost({ ...choice, protocol: null }, [])).toEqual({ freeleech: false, costBytes: null });
  });

  it('still says freeleech when the release is flagged, whatever is known of its tracker', () => {
    expect(downloadCost({ ...choice, freeleech: true }, [])).toEqual({ freeleech: true, costBytes: 0 });
    expect(downloadCost({ ...choice, freeleech: true }, [tracker({ enabled: false })])).toEqual({ freeleech: true, costBytes: 0 });
  });

  it('ignores the freeleech of a tracker that is switched off', () => {
    expect(downloadCost(choice, [tracker({ enabled: false, fullFreeleech: true })])).toEqual({ freeleech: false, costBytes: null });
  });
});

describe('freeleechActive', () => {
  const at = (iso: string) => new Date(iso);
  const w = (over: Partial<{ fullFreeleech: boolean; freeleechFrom: string | null; freeleechUntil: string | null }> = {}) => ({
    fullFreeleech: true,
    freeleechFrom: null,
    freeleechUntil: null,
    ...over,
  });

  it('follows the switch alone when there is no date', () => {
    expect(freeleechActive(w(), at('2026-11-12T10:00:00Z'))).toBe(true);
    expect(freeleechActive(w({ fullFreeleech: false }), at('2026-11-12T10:00:00Z'))).toBe(false);
  });

  it('counts from the start, included, to the end, excluded', () => {
    const window = w({ freeleechFrom: '2026-11-14T00:00:00.000Z', freeleechUntil: '2026-11-17T00:00:00.000Z' });
    expect(freeleechActive(window, at('2026-11-13T23:59:59Z'))).toBe(false);
    expect(freeleechActive(window, at('2026-11-14T00:00:00Z'))).toBe(true);
    expect(freeleechActive(window, at('2026-11-16T23:59:59Z'))).toBe(true);
    expect(freeleechActive(window, at('2026-11-17T00:00:00Z'))).toBe(false);
  });

  it('takes one bound alone, and never counts with the switch off, whatever the dates', () => {
    expect(freeleechActive(w({ freeleechUntil: '2026-11-17T00:00:00.000Z' }), at('2026-11-12T00:00:00Z'))).toBe(true);
    expect(freeleechActive(w({ freeleechFrom: '2026-11-14T00:00:00.000Z' }), at('2026-11-12T00:00:00Z'))).toBe(false);
    expect(freeleechActive(w({ fullFreeleech: false, freeleechFrom: '2026-11-01T00:00:00.000Z' }), at('2026-11-12T00:00:00Z'))).toBe(false);
  });
});
