import { describe, expect, it } from 'vitest';
import { openDb } from '../../src/server/db/index.js';
import { getSettings, SettingsValidationError, updateSettings } from '../../src/server/settings.js';

describe('settings', () => {
  it('returns the spec defaults', () => {
    expect(getSettings(openDb(':memory:'))).toEqual({
      minGainGb: 3, batchSize: 50, windowStartHour: 2, windowEndHour: 6,
      searchPauseSeconds: 30, rescanAfterDays: 60, maxConsecutiveErrors: 5, seasonPacksOnly: true, allowLowerResolution: false, excludedTerms: [], excludedIndexers: [], maxScoreDrop: 50,
      movieByWeight: false, movie2160MinGbPerHour: 12, movie2160MaxGbPerHour: 20, movie1080MinGbPerHour: 4, movie1080MaxGbPerHour: 8,
      seedMinDays: 30, cleanupCategories: ['radarr', 'sonarr'], cleanupAuto: false, cleanupAutoDeleteFiles: false,
      libraryWatchPercent: 85, libraryRatingMax: 4, libraryWatchUserIds: [], completionNetworks: [], completionSeedCopy: true, completionRegion: 'FR', tmdbLanguage: 'en-US',
    });
  });

  it('persists a valid patch and returns the merged settings', () => {
    const db = openDb(':memory:');
    const updated = updateSettings(db, { batchSize: 10, minGainGb: 0.5, seasonPacksOnly: false });
    expect(updated.batchSize).toBe(10);
    expect(getSettings(db)).toEqual(updated);
    expect(updated.windowStartHour).toBe(2);
  });

  it.each([
    [{ searchPauseSeconds: 4 }, 'searchPauseSeconds'],
    [{ searchPauseSeconds: 3601 }, 'searchPauseSeconds'],
    [{ batchSize: 0 }, 'batchSize'],
    [{ batchSize: 501 }, 'batchSize'],
    [{ batchSize: 1.5 }, 'batchSize'],
    [{ minGainGb: 0 }, 'minGainGb'],
    [{ minGainGb: 500.1 }, 'minGainGb'],
    [{ minGainGb: Number.NaN }, 'minGainGb'],
    [{ windowStartHour: 24 }, 'windowStartHour'],
    [{ windowEndHour: -1 }, 'windowEndHour'],
    [{ windowStartHour: 6, windowEndHour: 6 }, 'windowEndHour'],
    [{ maxConsecutiveErrors: 0 }, 'maxConsecutiveErrors'],
    [{ rescanAfterDays: 0 }, 'rescanAfterDays'],
    [{ rescanAfterDays: 3651 }, 'rescanAfterDays'],
    [{ seasonPacksOnly: 'yes' }, 'seasonPacksOnly'],
    [{ allowLowerResolution: 'yes' }, 'allowLowerResolution'],
    [{ allowLowerResolution: 1 }, 'allowLowerResolution'],
    [{ maxScoreDrop: -1 }, 'maxScoreDrop'],
    [{ maxScoreDrop: 10001 }, 'maxScoreDrop'],
    [{ maxScoreDrop: 2.5 }, 'maxScoreDrop'],
  ])('refuses %j', (patch, field) => {
    const call = () => updateSettings(openDb(':memory:'), patch as never);
    expect(call).toThrow(field);
    expect(call).toThrow(SettingsValidationError);
  });

  describe('completionRegion', () => {
    it('is France by default, and takes a listed country only', () => {
      const db = openDb(':memory:');
      expect(getSettings(db).completionRegion).toBe('FR');
      expect(updateSettings(db, { completionRegion: 'US' }).completionRegion).toBe('US');
      expect(() => updateSettings(db, { completionRegion: 'XX' })).toThrow('completionRegion');
      expect(() => updateSettings(db, { completionRegion: 'us' })).toThrow(SettingsValidationError);
      expect(getSettings(db).completionRegion).toBe('US');
    });
  });

  describe('tmdbLanguage', () => {
    it('persists a known language and refuses anything else', () => {
      const db = openDb(':memory:');
      expect(getSettings(db).tmdbLanguage).toBe('en-US');
      expect(updateSettings(db, { tmdbLanguage: 'ja-JP' }).tmdbLanguage).toBe('ja-JP');
      expect(getSettings(db).tmdbLanguage).toBe('ja-JP');
      expect(() => updateSettings(db, { tmdbLanguage: 'fr' })).toThrow('tmdbLanguage');
      expect(() => updateSettings(db, { tmdbLanguage: 'xx-XX' })).toThrow(SettingsValidationError);
      expect(getSettings(db).tmdbLanguage).toBe('ja-JP');
    });
  });

  it('persists allowLowerResolution', () => {
    const db = openDb(':memory:');
    expect(updateSettings(db, { allowLowerResolution: true }).allowLowerResolution).toBe(true);
    expect(getSettings(db).allowLowerResolution).toBe(true);
  });

  describe('excludedIndexers', () => {
    it('trims the names and drops the ones already listed, case aside', () => {
      const db = openDb(':memory:');
      const updated = updateSettings(db, { excludedIndexers: [' The Pirate Bay (Prowlarr) ', 'the pirate bay (prowlarr)', 'Autre'] });
      expect(updated.excludedIndexers).toEqual(['The Pirate Bay (Prowlarr)', 'Autre']);
      expect(getSettings(db).excludedIndexers).toEqual(['The Pirate Bay (Prowlarr)', 'Autre']);
      expect(updateSettings(db, { excludedIndexers: [] }).excludedIndexers).toEqual([]);
    });

    it.each([
      [{ excludedIndexers: 'x' }],
      [{ excludedIndexers: [1] }],
      [{ excludedIndexers: ['  '] }],
      [{ excludedIndexers: ['x'.repeat(101)] }],
      [{ excludedIndexers: Array.from({ length: 51 }, (_, i) => `i${i}`) }],
    ])('refuses %j', (patch) => {
      expect(() => updateSettings(openDb(':memory:'), patch as never)).toThrow('excludedIndexers');
    });
  });

  describe('excludedTerms', () => {
    it('persists the terms trimmed and without duplicates, case aside', () => {
      const db = openDb(':memory:');
      const updated = updateSettings(db, { excludedTerms: [' AD ', 'ad', 'Audio Description'] });
      expect(updated.excludedTerms).toEqual(['AD', 'Audio Description']);
      expect(getSettings(db).excludedTerms).toEqual(['AD', 'Audio Description']);
    });
    it('can be emptied', () => {
      const db = openDb(':memory:');
      updateSettings(db, { excludedTerms: ['AD'] });
      expect(updateSettings(db, { excludedTerms: [] }).excludedTerms).toEqual([]);
    });
    it.each([
      [{ excludedTerms: 'AD' }],
      [{ excludedTerms: [1] }],
      [{ excludedTerms: ['  '] }],
      [{ excludedTerms: ['...'] }],
      [{ excludedTerms: ['x'.repeat(51)] }],
      [{ excludedTerms: Array.from({ length: 51 }, (_, i) => `t${i}`) }],
    ])('refuses %j', (patch) => {
      expect(() => updateSettings(openDb(':memory:'), patch as never)).toThrow('excludedTerms');
    });
  });

  it('exposes the faulty field and stores nothing on refusal', () => {
    const db = openDb(':memory:');
    try {
      updateSettings(db, { batchSize: 20, searchPauseSeconds: 1 });
      expect.unreachable();
    } catch (e) {
      expect((e as SettingsValidationError).field).toBe('searchPauseSeconds');
    }
    expect(getSettings(db).batchSize).toBe(50);
  });

  describe('movie weight window', () => {
    it('persists the switch and the limits', () => {
      const db = openDb(':memory:');
      const updated = updateSettings(db, { movieByWeight: true, movie2160MinGbPerHour: 10, movie2160MaxGbPerHour: 20 });
      expect(updated).toMatchObject({ movieByWeight: true, movie2160MinGbPerHour: 10, movie2160MaxGbPerHour: 20 });
      expect(getSettings(db)).toEqual(updated);
    });
    it.each([
      [{ movie2160MinGbPerHour: 0.1 }, 'movie2160MinGbPerHour'],
      [{ movie1080MaxGbPerHour: 1000 }, 'movie1080MaxGbPerHour'],
      [{ movieByWeight: 'yes' }, 'movieByWeight'],
      [{ movie2160MinGbPerHour: 20 }, 'movie2160MaxGbPerHour'],
      [{ movie1080MaxGbPerHour: 3 }, 'movie1080MaxGbPerHour'],
    ])('refuses %j', (patch, field) => {
      const db = openDb(':memory:');
      try {
        updateSettings(db, patch as never);
        expect.unreachable();
      } catch (e) {
        expect((e as SettingsValidationError).field).toBe(field);
      }
      expect(getSettings(db).movie2160MinGbPerHour).toBe(12);
    });
  });

  it('refuses an unknown field', () => {
    expect(() => updateSettings(openDb(':memory:'), { nope: 1 } as never)).toThrow('nope');
  });
});

describe('cleanup settings', () => {
  it('keeps the days of seed in range and the categories as a short list of names, without duplicates', async () => {
    const { openDb } = await import('../../src/server/db/index.js');
    const { updateSettings, SettingsValidationError } = await import('../../src/server/settings.js');
    const db = openDb(':memory:');
    expect(updateSettings(db, { seedMinDays: 45, cleanupCategories: [' radarr ', 'RADARR', 'tv-sonarr'] })).toMatchObject({ seedMinDays: 45, cleanupCategories: ['radarr', 'tv-sonarr'] });
    expect(updateSettings(db, { cleanupCategories: [] }).cleanupCategories).toEqual([]);
    for (const bad of [{ seedMinDays: 0 }, { seedMinDays: 1.5 }, { cleanupCategories: [''] }, { cleanupCategories: Array.from({ length: 21 }, (_, i) => `c${i}`) }]) {
      expect(() => updateSettings(db, bad)).toThrow(SettingsValidationError);
    }
  });

  it('keeps the watch percent and the rating maximum in range', async () => {
    const { openDb } = await import('../../src/server/db/index.js');
    const { updateSettings, SettingsValidationError } = await import('../../src/server/settings.js');
    const db = openDb(':memory:');
    expect(updateSettings(db, { libraryWatchPercent: 90, libraryRatingMax: 3 })).toMatchObject({ libraryWatchPercent: 90, libraryRatingMax: 3 });
    for (const bad of [{ libraryWatchPercent: 0 }, { libraryWatchPercent: 101 }, { libraryRatingMax: 0 }, { libraryRatingMax: 10 }]) {
      expect(() => updateSettings(db, bad)).toThrow(SettingsValidationError);
    }
  });

  it('stores the Tautulli accounts that count as watched, empty meaning all of them', async () => {
    const { openDb } = await import('../../src/server/db/index.js');
    const { updateSettings, SettingsValidationError } = await import('../../src/server/settings.js');
    const db = openDb(':memory:');
    expect(updateSettings(db, { libraryWatchUserIds: [3, 1, 1, 2] }).libraryWatchUserIds).toEqual([3, 1, 2]);
    expect(updateSettings(db, { libraryWatchUserIds: [] }).libraryWatchUserIds).toEqual([]);
    for (const bad of [
      { libraryWatchUserIds: '1' },
      { libraryWatchUserIds: [0] },
      { libraryWatchUserIds: [-1] },
      { libraryWatchUserIds: [1.5] },
      { libraryWatchUserIds: ['1'] },
      { libraryWatchUserIds: Array.from({ length: 101 }, (_, i) => i + 1) },
    ]) {
      expect(() => updateSettings(db, bad as never)).toThrow(SettingsValidationError);
    }
  });

  it('keeps the networks Completion follows: known ids only, once each, in the order chosen', () => {
    const db = openDb(':memory:');
    expect(updateSettings(db, { completionNetworks: ['netflix', 'apple-tv', 'netflix'] }).completionNetworks).toEqual(['netflix', 'apple-tv']);
    expect(getSettings(db).completionNetworks).toEqual(['netflix', 'apple-tv']);
    expect(updateSettings(db, { completionNetworks: [] }).completionNetworks).toEqual([]);
    for (const bad of ['netflix', ['nope'], [1]]) {
      expect(() => updateSettings(db, { completionNetworks: bad as never })).toThrow(SettingsValidationError);
    }
  });
});
