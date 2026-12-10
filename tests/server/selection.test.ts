import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mapReleases } from '../../src/server/arr/map.js';
import type { Release, SelectionInput } from '../../src/server/arr/types.js';
import { isIgnorableRejection } from '../../src/server/selection/rejections.js';
import { selectCandidates } from '../../src/server/selection/select.js';

const GiB = 1024 ** 3;

const NOT_AN_UPGRADE = 'Existing file on disk has a equal or higher Custom Format score: 150';
const NOT_PREFERRED = 'Existing file on disk is of equal or higher preference: WEBDL-2160p v1';

let counter = 0;
const r = (over: Partial<Release> = {}): Release => ({
  guid: `g${counter++}`, indexerId: 1, indexer: 'Indexer', title: 'Title', sizeBytes: 10 * GiB, score: 200,
  qualityName: 'WEBDL-2160p', resolution: 2160, languages: ['French'], protocol: 'torrent', seeders: 10,
  ageHours: 5, rejections: [], fullSeason: false, freeleech: false, ...over,
});

const base: SelectionInput = {
  currentSizeBytes: 20 * GiB, currentScoreMin: 200, currentResolution: 2160, minGainBytes: 3 * GiB,
  packsOnly: true, allowLowerResolution: false, excludedTerms: [], maxScoreDrop: 0, unitKind: 'movie', profile: { upgradeAllowed: false, cutoffFormatScore: 0 },
};

describe('isIgnorableRejection', () => {
  it('matches only the two real not-an-upgrade prefixes', () => {
    expect(isIgnorableRejection(NOT_AN_UPGRADE)).toBe(true);
    expect(isIgnorableRejection(NOT_PREFERRED)).toBe(true);
  });
  it.each([
    'Unknown Movie. Unable to match to correct movie using release title.',
    'Not enough seeders: 0. Minimum seeders: 4',
    'existing file on disk has a equal or higher Custom Format score: 150',
    ` ${NOT_AN_UPGRADE}`,
    `Note: ${NOT_PREFERRED}`,
    '',
  ])('refuses %j', (reason) => {
    expect(isIgnorableRejection(reason)).toBe(false);
  });
});

describe('selectCandidates', () => {
  it('sorts by score desc, then size asc, and keeps 3', () => {
    const out = selectCandidates([
      r({ guid: 'a', score: 250, sizeBytes: 5 * GiB }), r({ guid: 'b', score: 200, sizeBytes: 9 * GiB }),
      r({ guid: 'c', score: 200, sizeBytes: 8 * GiB }), r({ guid: 'd', score: 50, sizeBytes: 1 * GiB }),
    ], base);
    expect(out.map((c) => c.guid)).toEqual(['a', 'c', 'b']);
  });

  it('accepts a gain exactly at the minimum and refuses just under', () => {
    expect(selectCandidates([r({ sizeBytes: 17 * GiB })], base)).toHaveLength(1);
    expect(selectCandidates([r({ sizeBytes: 17 * GiB + 1 })], base)).toHaveLength(0);
  });

  it('ignores only the not-an-upgrade rejections; unknown reasons discard', () => {
    expect(selectCandidates([r({ rejections: [NOT_AN_UPGRADE] })], base)).toHaveLength(1);
    expect(selectCandidates([r({ rejections: [NOT_PREFERRED] })], base)).toHaveLength(1);
    expect(selectCandidates([r({ rejections: ['Some brand new reason'] })], base)).toHaveLength(0);
    expect(selectCandidates([r({ rejections: [NOT_AN_UPGRADE, 'Some brand new reason'] })], base)).toHaveLength(0);
    expect(selectCandidates([r({ rejections: ['Unknown Movie. Unable to match to correct movie using release title.'] })], base)).toHaveLength(0);
  });

  it('discards torrents without seeders but keeps usenet', () => {
    expect(selectCandidates([r({ protocol: 'torrent', seeders: 0 })], base)).toHaveLength(0);
    expect(selectCandidates([r({ protocol: 'torrent', seeders: null })], base)).toHaveLength(0);
    expect(selectCandidates([r({ protocol: 'usenet', seeders: null })], base)).toHaveLength(1);
  });

  it('keeps only full-season packs for a season when packsOnly is set', () => {
    const s = { ...base, unitKind: 'season' as const };
    expect(selectCandidates([r({ fullSeason: false })], s)).toHaveLength(0);
    expect(selectCandidates([r({ fullSeason: true })], s)).toHaveLength(1);
    expect(selectCandidates([r({ fullSeason: false })], { ...s, packsOnly: false })).toHaveLength(1);
  });

  it('drops a release scored under the current file and keeps an equal or higher one', () => {
    expect(selectCandidates([r({ score: 100 })], base)).toHaveLength(0);
    expect(selectCandidates([r({ score: 199 })], base)).toHaveLength(0);
    expect(selectCandidates([r({ score: 200 })], base)[0]).toMatchObject({ lowerScore: false, scoreDelta: 0, gainBytes: 10 * GiB });
    expect(selectCandidates([r({ score: 250 })], base)[0]).toMatchObject({ lowerScore: false, scoreDelta: 50 });
  });

  describe('score drop tolerance', () => {
    const tolerant = { ...base, maxScoreDrop: 50 };
    it('keeps a lower score within the tolerance, flagged, and drops one beyond it', () => {
      const within = selectCandidates([r({ score: 150 })], tolerant)[0];
      expect(within).toMatchObject({ lowerScore: true, scoreDelta: -50 });
      expect(selectCandidates([r({ score: 149 })], tolerant)).toHaveLength(0);
      expect(selectCandidates([r({ score: 55 })], tolerant)).toHaveLength(0);
    });
    it('does not flag an equal or higher score', () => {
      expect(selectCandidates([r({ score: 200 })], tolerant)[0]).toMatchObject({ lowerScore: false });
    });
    it('is strict at 0', () => {
      expect(selectCandidates([r({ score: 199 })], { ...base, maxScoreDrop: 0 })).toHaveLength(0);
    });
  });

  it('flags the redownload risk only under the profile cutoff with upgrades allowed', () => {
    const p = { upgradeAllowed: true, cutoffFormatScore: 300 };
    expect(selectCandidates([r({ score: 200 })], { ...base, profile: p })[0]?.redownloadRisk).toBe(true);
    expect(selectCandidates([r({ score: 300 })], { ...base, profile: p })[0]?.redownloadRisk).toBe(false);
    expect(selectCandidates([r({ score: 200 })], { ...base, profile: { ...p, upgradeAllowed: false } })[0]?.redownloadRisk).toBe(false);
  });

  it.each([0, -1, NaN])('never proposes a release of size %s', (sizeBytes) => {
    expect(selectCandidates([r({ sizeBytes })], base)).toHaveLength(0);
  });

  describe('excluded indexers', () => {
    const withIndexers = (...excludedIndexers: string[]) => ({ ...base, excludedIndexers });
    const tpb = 'The Pirate Bay (Prowlarr)';

    it('drops the releases of an indexer the user does not want, whatever the case and the spaces', () => {
      expect(selectCandidates([r({ indexer: tpb })], withIndexers(tpb))).toHaveLength(0);
      expect(selectCandidates([r({ indexer: tpb })], withIndexers('  the pirate bay (prowlarr) '))).toHaveLength(0);
    });
    it('keeps the other indexers, and every release when none is excluded', () => {
      const other = r({ indexer: 'Autre (Prowlarr)' });
      expect(selectCandidates([r({ indexer: tpb }), other], withIndexers(tpb)).map((c) => c.guid)).toEqual([other.guid]);
      expect(selectCandidates([r({ indexer: tpb })], withIndexers())).toHaveLength(1);
      expect(selectCandidates([r({ indexer: tpb })], base)).toHaveLength(1);
    });
    it('compares the whole name: a part of it excludes nothing', () => {
      expect(selectCandidates([r({ indexer: tpb })], withIndexers('The Pirate Bay'))).toHaveLength(1);
    });
  });

  describe('excluded terms', () => {
    const stranger = 'Stranger.Things.S01.AD.MULTI.VFF.2160p.WEBRip.DV.HDR10.EAC3.5.1.x265-Amen';
    const withTerms = (...excludedTerms: string[]) => ({ ...base, excludedTerms });

    it('drops a release whose name carries the term as a whole word, whatever the case', () => {
      expect(selectCandidates([r({ title: stranger })], withTerms('AD'))).toHaveLength(0);
      expect(selectCandidates([r({ title: stranger })], withTerms('ad'))).toHaveLength(0);
      expect(selectCandidates([r({ title: 'Movie 2021 audio description' })], withTerms('Audio Description'))).toHaveLength(0);
    });
    it('keeps a release when the term is only part of a longer word', () => {
      expect(selectCandidates([r({ title: 'Madagascar.2005.MULTI.2160p-ADD' })], withTerms('AD'))).toHaveLength(1);
    });
    it('keeps every release when no term is set', () => {
      expect(selectCandidates([r({ title: stranger })], withTerms())).toHaveLength(1);
    });
    it('keeps the other releases and the ranking', () => {
      const clean = r({ title: 'Stranger.Things.S01.MULTI.VFF.2160p-Amen', score: 200 });
      const out = selectCandidates([r({ title: stranger, score: 300 }), clean], withTerms('AD'));
      expect(out.map((c) => c.guid)).toEqual([clean.guid]);
    });
  });

  describe('resolution', () => {
    it('drops a lower resolution unless allowed', () => {
      const low = r({ resolution: 1080 });
      expect(selectCandidates([low], base)).toHaveLength(0);
      expect(selectCandidates([low], { ...base, allowLowerResolution: true })).toHaveLength(1);
      expect(selectCandidates([r({ resolution: 2160 })], base)).toHaveLength(1);
    });
    it('drops an unknown resolution (0) on either side unless allowed', () => {
      expect(selectCandidates([r({ resolution: 0 })], base)).toHaveLength(0);
      expect(selectCandidates([r({ resolution: 1080 })], { ...base, currentResolution: 0 })).toHaveLength(0);
      expect(selectCandidates([r({ resolution: 0 })], { ...base, allowLowerResolution: true })).toHaveLength(1);
      expect(selectCandidates([r({ resolution: 1080 })], { ...base, currentResolution: 0, allowLowerResolution: true })).toHaveLength(1);
    });
    it('treats NaN or undefined as unknown, never as not lower', () => {
      expect(selectCandidates([r({ resolution: NaN })], base)).toHaveLength(0);
      expect(selectCandidates([r({ resolution: undefined as unknown as number })], base)).toHaveLength(0);
      expect(selectCandidates([r({ resolution: 1080 })], { ...base, currentResolution: NaN })).toHaveLength(0);
      expect(selectCandidates([r({ resolution: NaN })], { ...base, allowLowerResolution: true })).toHaveLength(1);
    });
    it('keeps a higher resolution', () => {
      expect(selectCandidates([r({ resolution: 2160 })], { ...base, currentResolution: 1080 })).toHaveLength(1);
    });
  });
});

describe('movie weight window', () => {
  // A 2 h film. 2160p: 8 to 15 GiB per hour, so 16 to 30 GiB. 1080p: 3 to 6 GiB per hour, so 6 to 12 GiB.
  const window = {
    2160: { minBytesPerHour: 8 * GiB, maxBytesPerHour: 15 * GiB },
    1080: { minBytesPerHour: 3 * GiB, maxBytesPerHour: 6 * GiB },
  };
  const film: SelectionInput = { ...base, currentSizeBytes: 36 * GiB, runtimeMinutes: 120, movieWeightWindow: window };

  it('keeps a release inside the window and drops one too light or too heavy', () => {
    const out = selectCandidates(
      [r({ guid: 'light', sizeBytes: 10 * GiB }), r({ guid: 'ok', sizeBytes: 18 * GiB }), r({ guid: 'heavy', sizeBytes: 31 * GiB })],
      film,
    );
    expect(out.map((c) => c.guid)).toEqual(['ok']);
    expect(out[0]).toMatchObject({ gainBytes: 18 * GiB, qualityUpgrade: false });
  });

  it('proposes a heavier release when the current file is lighter than the window', () => {
    const light = { ...film, currentSizeBytes: 12 * GiB };
    const out = selectCandidates([r({ guid: 'ok', sizeBytes: 18 * GiB })], light);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ gainBytes: -6 * GiB, qualityUpgrade: true });
  });

  it('does not propose a heavier release when the current file is already inside the window', () => {
    expect(selectCandidates([r({ sizeBytes: 28 * GiB })], { ...film, currentSizeBytes: 20 * GiB })).toHaveLength(0);
  });

  it('proposes a heavier release when it raises the resolution', () => {
    const current1080 = { ...film, currentResolution: 1080, currentSizeBytes: 8 * GiB };
    const out = selectCandidates([r({ resolution: 2160, sizeBytes: 18 * GiB })], current1080);
    expect(out[0]).toMatchObject({ gainBytes: -10 * GiB, qualityUpgrade: true });
  });

  it('falls back to the gain rule for a resolution without window, an unknown runtime, or a series', () => {
    expect(selectCandidates([r({ resolution: 720, sizeBytes: 2 * GiB })], { ...film, currentResolution: 720 })).toHaveLength(1);
    expect(selectCandidates([r({ sizeBytes: 10 * GiB })], { ...film, runtimeMinutes: null })).toHaveLength(1);
    expect(selectCandidates([r({ sizeBytes: 10 * GiB })], { ...film, runtimeMinutes: 0 })).toHaveLength(1);
    expect(selectCandidates([r({ sizeBytes: 10 * GiB, fullSeason: true })], { ...film, unitKind: 'season' })).toHaveLength(1);
  });

  describe('light releases', () => {
    const ok = 20 * GiB;
    it.each([
      'Jurassic.Park.1993.v2.MULTI.VFI.2160p.BluRay.4KLight.DV.HDR10.EAC3.Atmos.5.1.x265-QTZ',
      'Jurassic Park 1993 MULTi 2160p 4K Light HDR x265',
      'Jurassic.Park.1993.MULTi.1080p.BluRay.HDLight.x265',
      'Jurassic.Park.1993.UHD.Light.2160p.x265',
    ])('drops %s when the film wants a good quality', (title) => {
      expect(selectCandidates([r({ title, sizeBytes: ok })], film)).toHaveLength(0);
      expect(selectCandidates([r({ title, sizeBytes: ok })], { ...film, movieWeightWindow: null })).toHaveLength(1);
    });
    it.each(['Blinded.by.the.Light.2019.MULTi.2160p.WEB.H265', 'Moonlight.2016.2160p.BluRay.x265', 'Twilight.2008.2160p.WEB-DL'])('keeps %s', (title) => {
      expect(selectCandidates([r({ title, sizeBytes: ok })], film)).toHaveLength(1);
    });
  });

  it('puts the heaviest release of the window first at an equal score, and the lightest first without a window', () => {
    const rs = [r({ guid: 'a', sizeBytes: 18 * GiB }), r({ guid: 'b', sizeBytes: 28 * GiB }), r({ guid: 'c', sizeBytes: 22 * GiB })];
    expect(selectCandidates(rs, film).map((c) => c.guid)).toEqual(['b', 'c', 'a']);
    expect(selectCandidates(rs, { ...film, movieWeightWindow: null }).map((c) => c.guid)).toEqual(['a', 'c', 'b']);
    expect(selectCandidates([r({ guid: 'x', score: 250, sizeBytes: 18 * GiB }), ...rs], film)[0]?.guid).toBe('x');
  });

  describe('when nothing fits the window', () => {
    // 2 h: 8 to 15 GiB per hour, so 16 to 30 GiB. Distances to the window, per hour: 14 GiB 1, 35 GiB 2.5, 10 GiB 3, 50 GiB 10.
    const none = [
      r({ guid: 'far', sizeBytes: 50 * GiB }), r({ guid: 'light10', sizeBytes: 10 * GiB }), r({ guid: 'over', sizeBytes: 35 * GiB }),
      r({ guid: 'near', sizeBytes: 14 * GiB }),
      r({ guid: 'tagged', sizeBytes: 15 * GiB, title: 'Jurassic.Park.1993.2160p.4KLight.x265' }),
    ];

    it('gives the 3 releases closest to the window, flagged out of range', () => {
      const out = selectCandidates(none, film);
      expect(out.map((c) => c.guid)).toEqual(['near', 'over', 'light10']);
      expect(out.every((c) => c.outOfRange)).toBe(true);
    });
    it('never brings back a light release', () => {
      expect(selectCandidates(none, film).some((c) => c.guid === 'tagged')).toBe(false);
    });
    it('is not used when a release fits, and fits are not flagged', () => {
      const out = selectCandidates([...none, r({ guid: 'fit', sizeBytes: 20 * GiB })], film);
      expect(out.map((c) => c.guid)).toEqual(['fit']);
      expect(out[0]?.outOfRange).toBe(false);
    });
    it('is not used for a series, without window, or at a resolution below the current one', () => {
      expect(selectCandidates(none, { ...film, unitKind: 'season' })).toHaveLength(0);
      expect(selectCandidates(none, { ...film, movieWeightWindow: null }).some((c) => c.outOfRange)).toBe(false);
      expect(selectCandidates([r({ resolution: 1080, sizeBytes: 5 * GiB })], film)).toHaveLength(0);
    });
  });

  it('changes nothing when no window is given', () => {
    expect(selectCandidates([r({ sizeBytes: 10 * GiB })], { ...film, movieWeightWindow: null })).toHaveLength(1);
  });

  it('flags a release that reaches the minimum gain as no quality upgrade', () => {
    expect(selectCandidates([r({ sizeBytes: 17 * GiB })], film)[0]?.qualityUpgrade).toBe(false);
  });
});

describe('with recorded responses', () => {
  const read = (path: string) => JSON.parse(readFileSync(new URL(`../fixtures/${path}`, import.meta.url), 'utf8'));

  it('Radarr: a 19 GiB 2160p WEB-DL gets the light 2160p WEBRip, never a 1080p or a low-score release', () => {
    const releases = mapReleases(read('radarr/release.json'));
    const lib = read('radarr/library.json');
    const file = lib.files[0];
    const input: SelectionInput = {
      currentSizeBytes: file.size, currentScoreMin: file.customFormatScore, currentResolution: file.quality.quality.resolution,
      minGainBytes: 3 * GiB, packsOnly: true, allowLowerResolution: false, excludedTerms: [], maxScoreDrop: 0, unitKind: 'movie',
      profile: { upgradeAllowed: lib.qualityProfile.upgradeAllowed, cutoffFormatScore: lib.qualityProfile.cutoffFormatScore },
    };
    expect([file.customFormatScore, file.quality.quality.name]).toEqual([150, 'WEBDL-2160p']);

    const out = selectCandidates(releases, input);
    expect(out.map((c) => c.guid)).toEqual(['guid-21', 'guid-22', 'guid-23']);
    for (const c of out) {
      expect(c).toMatchObject({ qualityName: 'WEBRip-2160p', score: 150, lowerScore: false, redownloadRisk: true });
      expect(c.sizeBytes / GiB).toBeCloseTo(4.59, 2);
    }
    expect(out.some((c) => c.resolution < 2160)).toBe(false);
    expect(out.some((c) => c.title.includes('4K Light'))).toBe(false);

    const lower = selectCandidates(releases, { ...input, allowLowerResolution: true });
    expect(lower[0]).toMatchObject({ guid: 'guid-59', resolution: 1080 });
  });

  it('Sonarr: a 73 GiB season gets the 53 GiB 2160p pack first, only packs with enough seeders remain', () => {
    const releases = mapReleases(read('sonarr/release.json'));
    const lib = read('sonarr/library.json');
    const size = lib.files.reduce((a: number, f: any) => a + f.size, 0);
    expect(size / GiB).toBeCloseTo(73, 1);
    const input: SelectionInput = {
      currentSizeBytes: size, currentScoreMin: 30, currentResolution: 2160,
      minGainBytes: 3 * GiB, packsOnly: true, allowLowerResolution: false, excludedTerms: [], maxScoreDrop: 0, unitKind: 'season',
      profile: { upgradeAllowed: lib.qualityProfile.upgradeAllowed, cutoffFormatScore: lib.qualityProfile.cutoffFormatScore },
    };
    const out = selectCandidates(releases, input);
    expect(out.map((c) => [c.guid, c.score])).toEqual([['guid-1', 225], ['guid-3', 195]]);
    expect((out[0]?.sizeBytes ?? 0) / GiB).toBeCloseTo(53.31, 2);
    expect(out.every((c) => c.fullSeason && (c.seeders ?? 0) > 0)).toBe(true);
  });
});
