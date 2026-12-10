import { describe, expect, it } from 'vitest';
import { openDb } from '../../../src/server/db/index.js';
import { addTracker, listTrackers, syncTrackers, TrackerError, updateTracker } from '../../../src/server/trackers/store.js';
import { T0 } from '../auth/helpers.js';

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof TrackerError ? e.code : 'OTHER';
  }
  return undefined;
};

const PROWLARR = [
  { id: 1, name: 'NORD', enabled: true, protocol: 'torrent' as const, privacy: 'private' as const },
  { id: 2, name: 'Quai Neuf', enabled: false, protocol: 'torrent' as const, privacy: 'semiPrivate' as const },
  { id: 3, name: 'News', enabled: true, protocol: 'usenet' as const, privacy: 'private' as const },
  { id: 4, name: 'Place publique', enabled: true, protocol: 'torrent' as const, privacy: 'public' as const },
];

describe('trackers', () => {
  it('adds a tracker by hand, trimmed, switched on and not in freeleech', () => {
    const db = openDb(':memory:');
    const t = addTracker(db, { name: '  NORD  ', privacy: 'private' }, T0);
    expect(t).toMatchObject({ name: 'NORD', privacy: 'private', enabled: true, fullFreeleech: false });
    expect(listTrackers(db)).toEqual([t]);
  });

  it('refuses an empty name and a name already taken, case aside', () => {
    const db = openDb(':memory:');
    addTracker(db, { name: 'NORD', privacy: 'private' }, T0);
    expect(codeOf(() => addTracker(db, { name: '   ', privacy: 'private' }, T0))).toBe('NAME_REQUIRED');
    expect(codeOf(() => addTracker(db, { name: 'nord', privacy: 'public' }, T0))).toBe('NAME_TAKEN');
    expect(listTrackers(db)).toHaveLength(1);
  });

  it('takes the torrent indexers of Prowlarr, and leaves alone the trackers already there', () => {
    const db = openDb(':memory:');
    const mine = addTracker(db, { name: 'nord', privacy: 'public' }, T0);
    updateTracker(db, mine.id, { fullFreeleech: true, enabled: false }, T0);
    expect(syncTrackers(db, PROWLARR, T0)).toEqual({ added: 2 });
    const list = listTrackers(db);
    expect(list.map((t) => t.name)).toEqual(['nord', 'Place publique', 'Quai Neuf']);
    // What the user set is kept: the name, the privacy, the switch and the freeleech.
    expect(list[0]).toMatchObject({ name: 'nord', privacy: 'public', enabled: false, fullFreeleech: true });
    expect(list[2]).toMatchObject({ privacy: 'semiPrivate', enabled: true, fullFreeleech: false });
    expect(syncTrackers(db, PROWLARR, T0)).toEqual({ added: 0 });
  });

  it('leaves out an indexer whose name is longer than a name typed by hand may be', () => {
    const db = openDb(':memory:');
    const long = { id: 9, name: 'x'.repeat(101), enabled: true, protocol: 'torrent' as const, privacy: 'public' as const };
    expect(syncTrackers(db, [long], T0)).toEqual({ added: 0 });
    expect(listTrackers(db)).toEqual([]);
  });

  it('takes two names for one tracker when they match the same indexer, case and the Prowlarr suffix aside', () => {
    const db = openDb(':memory:');
    addTracker(db, { name: 'Élan', privacy: 'private' }, T0);
    expect(codeOf(() => addTracker(db, { name: 'élan (Prowlarr)', privacy: 'public' }, T0))).toBe('NAME_TAKEN');
    expect(syncTrackers(db, [{ id: 1, name: 'ÉLAN (Prowlarr)', enabled: true, protocol: 'torrent', privacy: 'public' }], T0)).toEqual({ added: 0 });
    expect(listTrackers(db).map((t) => t.name)).toEqual(['Élan']);
  });

  it('edits one tracker: name, privacy, switch and freeleech', () => {
    const db = openDb(':memory:');
    const a = addTracker(db, { name: 'NORD', privacy: 'private' }, T0);
    const b = addTracker(db, { name: 'Atelier', privacy: 'private' }, T0);
    expect(updateTracker(db, a.id, { name: ' Nord 2 ', privacy: 'semiPrivate', enabled: false, fullFreeleech: true }, T0)).toMatchObject({
      name: 'Nord 2',
      privacy: 'semiPrivate',
      enabled: false,
      fullFreeleech: true,
    });
    expect(listTrackers(db).find((t) => t.id === b.id)).toMatchObject({ name: 'Atelier', enabled: true, fullFreeleech: false });
    // A change of case only is a rename of the same tracker.
    expect(updateTracker(db, a.id, { name: 'NORD 2' }, T0).name).toBe('NORD 2');
    expect(codeOf(() => updateTracker(db, a.id, { name: 'atelier' }, T0))).toBe('NAME_TAKEN');
    expect(codeOf(() => updateTracker(db, a.id, { name: '' }, T0))).toBe('NAME_REQUIRED');
    expect(codeOf(() => updateTracker(db, 999, { enabled: false }, T0))).toBe('NOT_FOUND');
  });

  it('audits each change with the name, never more', () => {
    const db = openDb(':memory:');
    const a = addTracker(db, { name: 'NORD', privacy: 'private' }, T0);
    updateTracker(db, a.id, { fullFreeleech: true }, T0);
    syncTrackers(db, PROWLARR, T0);
    const events = (db.prepare('SELECT event, details FROM audit_log ORDER BY id').all() as { event: string; details: string }[]).map((r) => [r.event, JSON.parse(r.details)]);
    expect(events).toEqual([
      ['tracker_added', { name: 'NORD' }],
      ['tracker_updated', { name: 'NORD', fields: 'fullFreeleech' }],
      ['trackers_synced', { added: 2 }],
    ]);
  });
});

describe('freeleech dates', () => {
  it('keeps the dates in UTC, and says whether the freeleech is on now', async () => {
    const { trackerRules } = await import('../../../src/server/trackers/store.js');
    const db = openDb(':memory:');
    const t = addTracker(db, { name: 'NORD', privacy: 'private' }, T0);
    const saved = updateTracker(db, t.id, { fullFreeleech: true, freeleechFrom: '2026-11-14T00:00:00+01:00', freeleechUntil: '2026-11-17T00:00:00+01:00' }, T0);
    expect(saved).toMatchObject({ fullFreeleech: true, freeleechFrom: '2026-11-13T23:00:00.000Z', freeleechUntil: '2026-11-16T23:00:00.000Z' });
    expect(listTrackers(db, new Date('2026-11-12T00:00:00Z'))[0]!.freeleechActive).toBe(false);
    expect(listTrackers(db, new Date('2026-11-15T00:00:00Z'))[0]!.freeleechActive).toBe(true);
    expect(trackerRules(db, new Date('2026-11-15T00:00:00Z'))[0]!.fullFreeleech).toBe(true);
    expect(trackerRules(db, new Date('2026-11-18T00:00:00Z'))[0]!.fullFreeleech).toBe(false);
    // Removing a bound: null or empty.
    expect(updateTracker(db, t.id, { freeleechFrom: null, freeleechUntil: '' }, T0)).toMatchObject({ freeleechFrom: null, freeleechUntil: null });
  });

  it('refuses an unreadable date and an end before the start, writing nothing', () => {
    const db = openDb(':memory:');
    const t = addTracker(db, { name: 'NORD', privacy: 'private' }, T0);
    expect(codeOf(() => updateTracker(db, t.id, { freeleechFrom: 'demain' }, T0))).toBe('INVALID_DATES');
    expect(codeOf(() => updateTracker(db, t.id, { freeleechFrom: '2026-11-17T00:00:00Z', freeleechUntil: '2026-11-14T00:00:00Z' }, T0))).toBe('INVALID_DATES');
    expect(listTrackers(db)[0]).toMatchObject({ freeleechFrom: null, freeleechUntil: null });
  });
});
