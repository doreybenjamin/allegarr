import { describe, expect, it } from 'vitest';
import type { Release } from '../../../src/server/arr/types.js';
import type { ProspectInput } from '../../../src/server/sonder/prospect.js';
import { selectProspect } from '../../../src/server/sonder/prospect.js';

const GiB = 1024 ** 3;
const NOT_AN_UPGRADE = 'Existing file on disk has a equal or higher Custom Format score: 150';

let n = 0;
const release = (over: Partial<Release> = {}): Release => ({
  guid: `g${n++}`,
  indexerId: 1,
  indexer: 'Indexer',
  title: 'Show.S01.WEB.1080p',
  sizeBytes: 4 * GiB,
  score: 100,
  qualityName: 'WEBDL-1080p',
  resolution: 1080,
  languages: ['French'],
  protocol: 'torrent',
  seeders: 5,
  ageHours: 2,
  rejections: [],
  fullSeason: true,
  freeleech: false,
  ...over,
});

const input: ProspectInput = { unitKind: 'season', packsOnly: true, excludedTerms: [], excludedIndexers: [] };

describe('selectProspect', () => {
  it('keeps the three lightest, lightest first, and ignores a not-an-upgrade refusal', () => {
    const out = selectProspect(
      [
        release({ guid: 'heavy', sizeBytes: 9 * GiB, score: 500 }),
        release({ guid: 'mid', sizeBytes: 5 * GiB, score: 10 }),
        release({ guid: 'light', sizeBytes: 2 * GiB, rejections: [NOT_AN_UPGRADE] }),
        release({ guid: 'tiny', sizeBytes: 1 * GiB, score: 1 }),
      ],
      input,
    );
    expect(out.map((c) => c.guid)).toEqual(['tiny', 'light', 'mid']);
  });

  it('drops an unknown refusal, a torrent without seeders, an excluded term and a non-pack when packs are required', () => {
    expect(selectProspect([release({ rejections: ['Some new reason'] })], input)).toHaveLength(0);
    expect(selectProspect([release({ protocol: 'torrent', seeders: 0 })], input)).toHaveLength(0);
    expect(selectProspect([release({ protocol: 'usenet', seeders: null })], input)).toHaveLength(1);
    expect(selectProspect([release({ title: 'Show.S01.AD.WEB' })], { ...input, excludedTerms: ['AD'] })).toHaveLength(0);
    expect(selectProspect([release({ indexer: 'Bad' })], { ...input, excludedIndexers: ['bad'] })).toHaveLength(0);
    expect(selectProspect([release({ fullSeason: false })], input)).toHaveLength(0);
    expect(selectProspect([release({ fullSeason: false })], { ...input, packsOnly: false })).toHaveLength(1);
  });

  it('does not ask for a gain or a current score: a heavier release is still a cost', () => {
    const out = selectProspect([release({ sizeBytes: 40 * GiB, score: 0 })], { ...input, unitKind: 'movie', packsOnly: false });
    expect(out).toHaveLength(1);
    expect(out[0]?.gainBytes).toBe(-40 * GiB);
  });
});
