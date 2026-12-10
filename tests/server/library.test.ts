import { describe, expect, it } from 'vitest';
import { ArrError } from '../../src/server/arr/http.js';
import { openDb, type Db } from '../../src/server/db/index.js';
import { syncLibrary } from '../../src/server/library/sync.js';
import { fakeConnector, GB, movieUnit, seasonUnit } from './scanner/helpers.js';

const count = (db: Db, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const keys = (db: Db) => (db.prepare('SELECT key FROM titles ORDER BY key').all() as { key: string }[]).map((r) => r.key);

describe('syncLibrary', () => {
  it('stores the tmdb and imdb ids of a listed film', async () => {
    const db = openDb(':memory:');
    await syncLibrary(db, [fakeConnector('radarr', [movieUnit(1, { tmdbId: 10, imdbId: 'tt1' })])]);
    expect(db.prepare('SELECT tmdb_id, imdb_id, tvdb_id FROM titles').get()).toEqual({ tmdb_id: 10, imdb_id: 'tt1', tvdb_id: null });
  });

  it('adds the listed titles and removes the ones that left, with their candidates', async () => {
    const db = openDb(':memory:');
    const radarr = fakeConnector('radarr', [movieUnit(1), movieUnit(2)]);
    await syncLibrary(db, [radarr]);
    expect(keys(db)).toEqual(['radarr:movie:1', 'radarr:movie:2']);

    db.prepare("INSERT INTO candidates (title_key, guid, indexer_id, indexer, title, size_bytes, scanned_at) VALUES ('radarr:movie:2', 'g', 1, 'i', 't', 1, 'x')").run();
    radarr.list = [movieUnit(1)];
    await syncLibrary(db, [radarr]);
    expect(keys(db)).toEqual(['radarr:movie:1']);
    expect(count(db, 'candidates')).toBe(0);
  });

  it('keeps the replacement history of a removed title', async () => {
    const db = openDb(':memory:');
    const radarr = fakeConnector('radarr', [movieUnit(1)]);
    await syncLibrary(db, [radarr]);
    db.prepare("INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES ('radarr:movie:1', 'radarr', '{}', 'replaced', 'x', 'x')").run();
    radarr.list = [];
    await syncLibrary(db, [radarr]);
    expect(keys(db)).toEqual([]);
    expect(count(db, 'replacements')).toBe(1);
  });

  it('replaces a stored 0 when the listing brings the file score', async () => {
    const db = openDb(':memory:');
    const radarr = fakeConnector('radarr', [movieUnit(1, { scoreMin: null, scoreMax: null })]);
    await syncLibrary(db, [radarr]);
    db.prepare('UPDATE titles SET score_min = 0, score_max = 0').run();
    radarr.list = [movieUnit(1, { scoreMin: 150, scoreMax: 150 })];
    await syncLibrary(db, [radarr]);
    expect(db.prepare('SELECT score_min, score_max FROM titles').get()).toEqual({ score_min: 150, score_max: 150 });
  });

  it('keeps what a scan stored when the listing carries no score, quality or file', async () => {
    const db = openDb(':memory:');
    const sonarr = fakeConnector('sonarr', [seasonUnit(1, 1)]);
    await syncLibrary(db, [sonarr]);
    db.prepare("UPDATE titles SET score_min = 7, score_max = 9, quality_name = 'WEBDL-2160p', file_ids = '[4]', last_scanned_at = 'x'").run();
    sonarr.list = [seasonUnit(1, 1, { sizeBytes: 5 * GB })];
    await syncLibrary(db, [sonarr]);
    expect(db.prepare('SELECT score_min, score_max, quality_name, file_ids, size_bytes, last_scanned_at FROM titles').get()).toEqual({
      score_min: 7, score_max: 9, quality_name: 'WEBDL-2160p', file_ids: '[4]', size_bytes: 5 * GB, last_scanned_at: 'x',
    });
  });

  it('leaves the titles of a service untouched when its listing fails, and reports it', async () => {
    const db = openDb(':memory:');
    const radarr = fakeConnector('radarr', [movieUnit(1)]);
    const sonarr = fakeConnector('sonarr', [seasonUnit(1, 1)]);
    await syncLibrary(db, [radarr, sonarr]);
    radarr.list = new ArrError('unreachable', 'Unreachable');
    sonarr.list = [seasonUnit(1, 1), seasonUnit(2, 1)];
    const result = await syncLibrary(db, [radarr, sonarr]);
    expect(result.failed).toEqual(['radarr']);
    expect(keys(db)).toEqual(['radarr:movie:1', 'sonarr:season:1:1', 'sonarr:season:2:1']);
  });

  it('removes nothing and pauses when more than half of more than 20 known titles vanish', async () => {
    const db = openDb(':memory:');
    const radarr = fakeConnector('radarr', Array.from({ length: 30 }, (_, i) => movieUnit(i + 1)));
    await syncLibrary(db, [radarr]);
    radarr.list = Array.from({ length: 10 }, (_, i) => movieUnit(i + 1));
    const result = await syncLibrary(db, [radarr]);
    expect(result.suspicious).toEqual(['radarr']);
    expect(count(db, 'titles')).toBe(30);
    expect(db.prepare('SELECT paused_reason, paused_detail FROM scan_state').get()).toMatchObject({ paused_reason: 'errors' });
    const detail = (db.prepare('SELECT paused_detail AS d FROM scan_state').get() as { d: string }).d;
    expect(detail).toContain('Radarr');
    expect(detail).toContain('incomplete');
  });

  it('does not override a manual pause with the shrink pause', async () => {
    const db = openDb(':memory:');
    const radarr = fakeConnector('radarr', Array.from({ length: 30 }, (_, i) => movieUnit(i + 1)));
    await syncLibrary(db, [radarr]);
    db.prepare("UPDATE scan_state SET paused_reason = 'manual'").run();
    radarr.list = [];
    await syncLibrary(db, [radarr]);
    expect(db.prepare('SELECT paused_reason FROM scan_state').get()).toEqual({ paused_reason: 'manual' });
  });

  it('accepts a small library emptying, and a shrink of less than half', async () => {
    const db = openDb(':memory:');
    const radarr = fakeConnector('radarr', Array.from({ length: 20 }, (_, i) => movieUnit(i + 1)));
    await syncLibrary(db, [radarr]);
    radarr.list = [];
    expect((await syncLibrary(db, [radarr])).suspicious).toEqual([]);
    expect(count(db, 'titles')).toBe(0);

    radarr.list = Array.from({ length: 30 }, (_, i) => movieUnit(i + 1));
    await syncLibrary(db, [radarr]);
    radarr.list = Array.from({ length: 16 }, (_, i) => movieUnit(i + 1));
    expect((await syncLibrary(db, [radarr])).suspicious).toEqual([]);
    expect(count(db, 'titles')).toBe(16);
  });

  it('does not touch the titles of a service that has no connector', async () => {
    const db = openDb(':memory:');
    await syncLibrary(db, [fakeConnector('radarr', [movieUnit(1)]), fakeConnector('sonarr', [seasonUnit(1, 1)])]);
    await syncLibrary(db, [fakeConnector('sonarr', [seasonUnit(1, 1)])]);
    expect(keys(db)).toEqual(['radarr:movie:1', 'sonarr:season:1:1']);
  });

  it('keeps episode rows while their season is listed and drops them with it', async () => {
    const db = openDb(':memory:');
    const sonarr = fakeConnector('sonarr', [seasonUnit(1, 1)]);
    await syncLibrary(db, [sonarr]);
    db.prepare(
      `INSERT INTO titles (key, service, ref, title) VALUES ('sonarr:episode:9', 'sonarr', '{"kind":"episode","seriesId":1,"seasonNumber":1,"episodeId":9}', 'e')`,
    ).run();
    await syncLibrary(db, [sonarr]);
    expect(keys(db)).toContain('sonarr:episode:9');
    sonarr.list = [seasonUnit(2, 1)];
    await syncLibrary(db, [sonarr]);
    expect(keys(db)).toEqual(['sonarr:season:2:1']);
  });
});
