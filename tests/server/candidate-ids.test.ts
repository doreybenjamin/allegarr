import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { openDb } from '../../src/server/db/index.js';
import { MIGRATIONS, migrate } from '../../src/server/db/migrations.js';
import { replaceCandidates } from '../../src/server/library/store-candidates.js';
import { GB, release } from './scanner/helpers.js';
import { harness, KEY, ok } from './replacer-harness.js';

// A click names one release. An id that later points at another release must never start it.
const candidate = (guid: string) => ({ ...release(guid), gainBytes: GB, qualityUpgrade: false, outOfRange: false, scoreDelta: 0, lowerScore: false, redownloadRisk: false });

describe('candidate ids', () => {
  it('are never reused once the choices of a title are replaced', () => {
    const db = openDb(':memory:');
    db.prepare("INSERT INTO titles (key, service, ref, title) VALUES ('radarr:movie:1', 'radarr', '{}', 'm')").run();
    replaceCandidates(db, 'radarr:movie:1', [candidate('a'), candidate('b')], 'x');
    const first = (db.prepare('SELECT id FROM candidates').all() as { id: number }[]).map((r) => r.id);
    replaceCandidates(db, 'radarr:movie:1', [candidate('c'), candidate('d')], 'x');
    const second = (db.prepare('SELECT id FROM candidates').all() as { id: number }[]).map((r) => r.id);
    expect(second.some((id) => first.includes(id))).toBe(false);
  });

  it('keeps the rows of an existing database through the rebuild', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    migrate(db, MIGRATIONS.filter((m) => m.version <= 9));
    db.prepare("INSERT INTO titles (key, service, ref, title) VALUES ('radarr:movie:1', 'radarr', '{}', 'm')").run();
    db.prepare("INSERT INTO candidates (id, title_key, guid, indexer_id, indexer, title, size_bytes, scanned_at) VALUES (7, 'radarr:movie:1', 'g', 1, 'I', 'R', 5, 'x')").run();
    migrate(db);
    expect(db.prepare('SELECT id, guid, title FROM candidates').all()).toEqual([{ id: 7, guid: 'g', title: 'R' }]);
    db.prepare('DELETE FROM candidates').run();
    replaceCandidates(db, 'radarr:movie:1', [candidate('new')], 'x');
    expect((db.prepare('SELECT id FROM candidates').get() as { id: number }).id).toBeGreaterThan(7);
  });

  it('still cascade with their title', () => {
    const db = openDb(':memory:');
    db.prepare("INSERT INTO titles (key, service, ref, title) VALUES ('radarr:movie:1', 'radarr', '{}', 'm')").run();
    replaceCandidates(db, 'radarr:movie:1', [candidate('a')], 'x');
    db.prepare('DELETE FROM titles').run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM candidates').get()).toEqual({ n: 0 });
  });
});

describe('a click on a stale page', () => {
  it('is refused when the choice is no longer the release the page showed, before any call', async () => {
    const h = harness();
    h.db.prepare("UPDATE candidates SET title = 'Another.Release', size_bytes = ? WHERE id = ?").run(5 * GB, h.candidateId);
    await expect(h.r.start(h.candidateId, { ...ok, expected: { releaseTitle: 'Release', sizeBytes: 4 * GB } })).rejects.toMatchObject({ code: 'RELEASE_GONE' });
    expect(h.order).toEqual([]);
    expect(h.rows()).toEqual([]);
  });

  it('goes through when the release is the one shown', async () => {
    const h = harness();
    await h.r.start(h.candidateId, { ...ok, expected: { releaseTitle: 'Release', sizeBytes: 4 * GB } });
    expect(h.fake.grab).toHaveBeenCalledTimes(1);
    expect(h.title(KEY)).toBeDefined();
  });
});
