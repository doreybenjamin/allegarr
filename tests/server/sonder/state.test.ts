import { describe, expect, it } from 'vitest';
import type { Release } from '../../../src/server/arr/types.js';
import { readState } from '../../../src/server/sonder/state.js';
import { addTracker, updateTracker } from '../../../src/server/trackers/store.js';
import { KEY, T0, dbWithAccount } from '../auth/helpers.js';

const GiB = 1024 ** 3;

const release = (over: Partial<Release>): Release => ({
  guid: 'g',
  indexerId: 3,
  indexer: 'Idx',
  title: 'Light.WEB',
  sizeBytes: 2 * GiB,
  score: 10,
  qualityName: 'WEBDL-1080p',
  resolution: 1080,
  languages: [],
  protocol: 'torrent',
  seeders: 4,
  ageHours: 1,
  rejections: [],
  fullSeason: false,
  freeleech: false,
  ...over,
});

async function withChoices(releases: Release[]) {
  const db = await dbWithAccount();
  const at = T0.toISOString();
  db.prepare(
    `INSERT INTO sonder_items (network_id, kind, tmdb_id, title, year, service, arr_id, quality_profile_id, status, created_at, updated_at)
     VALUES ('apple-tv', 'movie', 10, 'Witness', 2024, 'radarr', 42, 4, 'estimated', ?, ?)`,
  ).run(at, at);
  const itemId = Number((db.prepare('SELECT id FROM sonder_items').get() as { id: number }).id);
  db.prepare(`INSERT INTO sonder_units (item_id, season_number, status, size_bytes) VALUES (?, NULL, 'estimated', ?)`).run(itemId, 2 * GiB);
  const unitId = Number((db.prepare('SELECT id FROM sonder_units').get() as { id: number }).id);
  releases.forEach((r, position) => db.prepare(`INSERT INTO sonder_choices (unit_id, position, release_json) VALUES (?, ?, ?)`).run(unitId, position, JSON.stringify(r)));
  return db;
}

describe('readState choices', () => {
  it('says what a download does to the ratio on a tracker whose ratio is known, and when it costs nothing', async () => {
    const db = await withChoices([
      release({ indexer: 'Private', sizeBytes: 10 * GiB }),
      release({ indexer: 'Libre', sizeBytes: 3 * GiB, freeleech: true, title: 'Free.WEB' }),
      release({ indexer: 'Inconnu', sizeBytes: 4 * GiB, title: 'Other.WEB' }),
      release({ indexer: 'Usenet', sizeBytes: 5 * GiB, protocol: 'usenet', title: 'Nzb.WEB' }),
    ]);
    const tracker = addTracker(db, { name: 'Private', privacy: 'private' }, T0);
    updateTracker(db, tracker.id, { ratio: 2, downloadedGb: 100, minRatio: 1 }, T0);
    const [item] = readState(db, KEY, T0).items;
    const [priv, free, unknown, usenet] = item!.choices;
    expect(priv).toMatchObject({ freeleech: false, downloadCostBytes: 10 * GiB });
    expect(priv?.ratioImpact).toMatchObject({ before: 2, level: 'comfortable' });
    expect(priv?.ratioImpact?.after).toBeCloseTo(1.82, 2);
    expect(free).toMatchObject({ freeleech: true, downloadCostBytes: 0, ratioImpact: null });
    expect(unknown).toMatchObject({ freeleech: false, downloadCostBytes: null, ratioImpact: null });
    expect(usenet).toMatchObject({ freeleech: false, downloadCostBytes: 0, ratioImpact: null });
  });
});

describe('what the list needs to know of each title', () => {
  it('gives the service id and profile, says when the library has a file, and counts a launched release at its size', async () => {
    const db = await withChoices([release({}), release({ title: 'Heavy.WEB', sizeBytes: 9 * GiB })]);
    db.prepare(`UPDATE sonder_choices SET grabbed_at = ? WHERE position = 1`).run(T0.toISOString());
    expect(readState(db, KEY, T0).items[0]).toMatchObject({ arrId: 42, qualityProfileId: 4, held: false, sizeBytes: 9 * GiB });
    db.prepare(`INSERT INTO titles (key, service, ref, title, size_bytes, tmdb_id) VALUES ('radarr:movie:42', 'radarr', '{"kind":"movie","movieId":42}', 'Witness', 100, 10)`).run();
    expect(readState(db, KEY, T0).items[0]!.held).toBe(true);
  });
});
