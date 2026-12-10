import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb } from '../../src/server/db/index.js';
import { MIGRATIONS, migrate } from '../../src/server/db/migrations.js';

const dirs: string[] = [];
const tempDbPath = () => {
  const dir = mkdtempSync(join(tmpdir(), 'allegarr-db-'));
  dirs.push(dir);
  return join(dir, 'allegarr.db');
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const tables = (db: ReturnType<typeof openDb>) =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);

describe('openDb', () => {
  it('creates every table and enables foreign keys', () => {
    const db = openDb(':memory:');
    expect(tables(db)).toEqual(
      expect.arrayContaining([
        'arr_instances', 'titles', 'candidates', 'scan_batches', 'scan_state', 'replacements',
        'settings', 'account', 'sessions', 'login_attempts', 'audit_log', 'schema_version', 'integrations',
      ]),
    );
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('uses WAL on a file database', () => {
    const db = openDb(tempDbPath());
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    db.close();
  });

  it('applies migrations once when opened twice', () => {
    const path = tempDbPath();
    const first = openDb(path);
    first.prepare("INSERT INTO settings (key, value) VALUES ('k', '1')").run();
    first.close();
    const second = openDb(path);
    const versions = second.prepare('SELECT version FROM schema_version ORDER BY version').all();
    expect(versions).toEqual(MIGRATIONS.map((m) => ({ version: m.version })));
    expect(second.prepare('SELECT value FROM settings WHERE key = ?').get('k')).toEqual({ value: '1' });
    second.close();
  });

  it('cascades candidates when a title is deleted', () => {
    const db = openDb(':memory:');
    db.prepare("INSERT INTO titles (key, service, ref, title) VALUES ('radarr:movie:1', 'radarr', '{}', 'T')").run();
    db.prepare(
      "INSERT INTO candidates (title_key, guid, indexer_id, indexer, title, size_bytes, scanned_at) VALUES ('radarr:movie:1', 'g', 1, 'i', 'r', 10, 'now')",
    ).run();
    db.prepare("DELETE FROM titles WHERE key = 'radarr:movie:1'").run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM candidates').get()).toEqual({ n: 0 });
  });

  it('allows only one active replacement per title', () => {
    const db = openDb(':memory:');
    const insert = db.prepare(
      "INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES (?, 'radarr', '{}', ?, 'now', 'now')",
    );
    insert.run('radarr:movie:1', 'downloading');
    expect(() => insert.run('radarr:movie:1', 'queued')).toThrow(/UNIQUE/);
    insert.run('radarr:movie:1', 'failed');
    insert.run('radarr:movie:2', 'queued');
  });

  it('treats the replacement states as the replacer does', () => {
    const db = openDb(':memory:');
    const insert = db.prepare(
      "INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES ('radarr:movie:1', 'radarr', '{}', ?, 'now', 'now')",
    );
    for (const state of ['replaced', 'failed', 'abandoned']) {
      insert.run(state);
      insert.run(state);
    }
    for (const state of ['starting', 'downloading', 'importing', 'needs_confirmation', 'forcing_import']) {
      const { lastInsertRowid } = insert.run(state);
      expect(() => insert.run('downloading')).toThrow(/UNIQUE/);
      db.prepare('DELETE FROM replacements WHERE id = ?').run(lastInsertRowid);
    }
  });
});

describe('migrate', () => {
  it('moves a database with replacements to the replacer columns and index, keeping its rows', () => {
    const db = new Database(':memory:');
    migrate(db, MIGRATIONS.filter((m) => m.version <= 3));
    const insert = db.prepare("INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES (?, 'radarr', '{}', ?, 'c', 'u')");
    insert.run('radarr:movie:1', 'replaced');
    insert.run('radarr:movie:1', 'failed');
    insert.run('radarr:movie:2', 'downloading');

    migrate(db);

    const empty = { ref: null, known_download_ids: null, missing_since: null, ambiguous_download: 0, created_at: 'c' };
    expect(db.prepare('SELECT title_key, state, created_at, ref, known_download_ids, missing_since, ambiguous_download FROM replacements ORDER BY id').all()).toEqual([
      { title_key: 'radarr:movie:1', state: 'replaced', ...empty },
      { title_key: 'radarr:movie:1', state: 'failed', ...empty },
      { title_key: 'radarr:movie:2', state: 'downloading', ...empty },
    ]);
    insert.run('radarr:movie:1', 'abandoned');
    insert.run('radarr:movie:1', 'abandoned');
    expect(() => insert.run('radarr:movie:2', 'starting')).toThrow(/UNIQUE/);
    db.close();
  });

  it('rolls back a failing migration and keeps the data', () => {
    const db = openDb(':memory:');
    db.prepare("INSERT INTO settings (key, value) VALUES ('k', '1')").run();
    const before = db.prepare('SELECT version FROM schema_version ORDER BY version').all();
    const bad = {
      version: MIGRATIONS.length + 1,
      sql: 'CREATE TABLE half_done (id INTEGER); INSERT INTO no_such_table VALUES (1);',
    };
    expect(() => migrate(db, [...MIGRATIONS, bad])).toThrow(/no_such_table/);
    expect(db.prepare('SELECT version FROM schema_version ORDER BY version').all()).toEqual(before);
    expect(tables(db)).not.toContain('half_done');
    expect(db.prepare('SELECT value FROM settings WHERE key = ?').get('k')).toEqual({ value: '1' });
  });
});

describe('migration 30: the registry token', () => {
  it('erases the saved token, which the public image no longer needs', () => {
    const db = new Database(':memory:');
    migrate(db, MIGRATIONS.filter((m) => m.version <= 29));
    db.prepare("INSERT INTO app_secrets (name, encrypted_value, updated_at) VALUES ('registry_token', 'encrypted', 'x')").run();
    migrate(db);
    expect(db.prepare('SELECT name FROM app_secrets').all()).toEqual([]);
  });
});

describe('migration 26: titles hidden by mistake', () => {
  it('brings back every hidden title the user never asked to hide', () => {
    const db = new Database(':memory:');
    migrate(db, MIGRATIONS.filter((m) => m.version <= 25));
    const hide = db.prepare('INSERT INTO sonder_known (kind, tmdb_id) VALUES (?, ?)');
    const log = db.prepare('INSERT INTO audit_log (at, event, details) VALUES (?, ?, ?)');
    const at = '2026-12-03T10:00:00.000Z';
    // Written by the older add, when Sonarr answered that it already held the series.
    hide.run('series', 125988);
    // Hidden on purpose: "Ne plus le proposer".
    log.run(at, 'sonder_added', JSON.stringify({ title: 'Hidden', service: 'sonarr', tmdbId: 7 }));
    log.run(at, 'sonder_removed', JSON.stringify({ title: 'Hidden', service: 'sonarr', hidden: 'oui' }));
    hide.run('series', 7);
    // The same number on the film side was never hidden.
    hide.run('movie', 7);
    // Removed from the list without hiding.
    log.run(at, 'sonder_added', JSON.stringify({ title: 'Kept', service: 'radarr', tmdbId: 9 }));
    log.run(at, 'sonder_removed', JSON.stringify({ title: 'Kept', service: 'radarr', hidden: 'non' }));
    hide.run('movie', 9);

    migrate(db);

    expect(db.prepare('SELECT kind, tmdb_id FROM sonder_known').all()).toEqual([{ kind: 'series', tmdb_id: 7 }]);
  });
});
