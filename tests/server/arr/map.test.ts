import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ArrError } from '../../../src/server/arr/http.js';
import { mapRelease, mapReleases } from '../../../src/server/arr/map.js';
import { isIgnorableRejection } from '../../../src/server/selection/rejections.js';

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../fixtures/${path}`, import.meta.url), 'utf8'));

const raw = (over: Record<string, unknown> = {}) => ({
  guid: 'g', indexerId: 3, indexer: 'Idx', title: 'T', size: 1000, customFormatScore: 10, protocol: 'torrent',
  quality: { quality: { name: 'WEBDL-1080p', resolution: 1080 } }, languages: [{ id: 1, name: 'French' }],
  seeders: 4, ageHours: 2.5, rejections: [], ...over,
});

describe('mapRelease', () => {
  it('maps the useful fields', () => {
    expect(mapRelease(raw())).toEqual({
      guid: 'g', indexerId: 3, indexer: 'Idx', title: 'T', sizeBytes: 1000, score: 10, qualityName: 'WEBDL-1080p', resolution: 1080,
      languages: ['French'], protocol: 'torrent', seeders: 4, ageHours: 2.5, rejections: [], fullSeason: false, freeleech: false,
    });
  });

  it('coalesces missing values', () => {
    const r = mapRelease(raw({ seeders: undefined, fullSeason: undefined, quality: {}, customFormatScore: undefined, protocol: 'usenet' }));
    expect(r).toMatchObject({ seeders: null, fullSeason: false, resolution: 0, qualityName: '', score: 0 });
    expect(mapRelease(raw({ seeders: null }))?.seeders).toBeNull();
  });

  it.each([
    [['G_Freeleech'], true],
    [['G_Halfleech', 'G_Freeleech'], true],
    [1, true],
    [5, true],
    [[], false],
    [['G_Halfleech'], false],
    [0, false],
    [2, false],
    [undefined, false],
    [null, false],
    ['G_Freeleech', false],
    [1.5, false],
  ])('reads freeleech from the indexer flags %j, by name (Radarr) or by bit (Sonarr), and never by default', (indexerFlags, expected) => {
    expect(mapRelease(raw({ indexerFlags }))?.freeleech).toBe(expected);
  });

  it('turns a numeric size string into a number', () => {
    expect(mapRelease(raw({ size: '2048' }))?.sizeBytes).toBe(2048);
  });

  it('reads rejections from plain strings or objects with a reason', () => {
    expect(mapRelease(raw({ rejections: ['a', { reason: 'b', type: 'permanent' }] }))?.rejections).toEqual(['a', 'b']);
  });

  it.each([
    ['rejected without a reason', { rejected: true, rejections: [] }],
    ['temporarily rejected without a reason', { temporarilyRejected: true, rejections: null }],
    ['not downloadable', { downloadAllowed: false }],
    ['not downloadable, even when the only reason is ignorable', { downloadAllowed: false, rejections: ['Existing file on disk is of equal or higher preference: WEBDL-1080p'] }],
  ])('never treats a release %s as clean', (_name, over) => {
    const r = mapRelease(raw(over));
    expect(r?.rejections.length).toBeGreaterThan(0);
    expect(r?.rejections.every(isIgnorableRejection)).toBe(false);
  });

  it('keeps a release refused only for its known reasons as it is', () => {
    expect(mapRelease(raw({ rejected: true, rejections: ['a'], downloadAllowed: true }))?.rejections).toEqual(['a']);
  });

  it.each([
    ['an unknown rejection shape', { rejections: [42] }],
    ['no guid', { guid: undefined }],
    ['an unknown protocol', { protocol: 'unknown' }],
    ['a size that is not a number', { size: 'big' }],
  ])('drops a release with %s instead of guessing', (_name, over) => {
    expect(mapRelease(raw(over))).toBeNull();
  });

  it('never throws on garbage', () => {
    for (const x of [null, undefined, 'x', 3, [], { quality: 5 }]) expect(mapRelease(x)).toBeNull();
  });
});

describe('mapReleases', () => {
  it('maps every recorded release', () => {
    expect(mapReleases(read('radarr/release.json'))).toHaveLength(79);
    expect(mapReleases(read('sonarr/release.json'))).toHaveLength(31);
  });
  it('skips the malformed ones', () => {
    expect(mapReleases([raw(), { nope: true }])).toHaveLength(1);
  });
  it('rejects a payload that is not a list, without echoing it', () => {
    expect(() => mapReleases({ secret: 'SECRET' })).toThrow(ArrError);
    try {
      mapReleases({ secret: 'SECRET' });
    } catch (e) {
      expect(String(e)).not.toContain('SECRET');
    }
  });
});
