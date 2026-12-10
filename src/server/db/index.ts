import Database from 'better-sqlite3';
import { migrate } from './migrations.js';

export type Db = Database.Database;

// The one name of the database file inside the data directory, shared by the server and the CLI.
export const DB_FILENAME = 'allegarr.db';

export function openDb(path: string): Db {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  try {
    migrate(db);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}
