import type { Db } from './index.js';

export interface Migration {
  version: number;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
CREATE TABLE arr_instances (
  id INTEGER PRIMARY KEY,
  service TEXT NOT NULL UNIQUE CHECK (service IN ('radarr', 'sonarr')),
  base_url TEXT NOT NULL,
  encrypted_api_key TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_tested_at TEXT,
  last_test_ok INTEGER,
  last_test_error TEXT,
  version TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE titles (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  service TEXT NOT NULL CHECK (service IN ('radarr', 'sonarr')),
  ref TEXT NOT NULL,
  title TEXT NOT NULL,
  size_bytes INTEGER,
  file_ids TEXT,
  quality_name TEXT,
  score_min INTEGER,
  score_max INTEGER,
  runtime_minutes INTEGER,
  episode_count INTEGER,
  profile TEXT,
  last_scanned_at TEXT,
  last_batch_key TEXT,
  scan_status TEXT,
  scan_error TEXT
);

CREATE TABLE candidates (
  id INTEGER PRIMARY KEY,
  title_key TEXT NOT NULL REFERENCES titles (key) ON DELETE CASCADE,
  guid TEXT NOT NULL,
  indexer_id INTEGER NOT NULL,
  indexer TEXT NOT NULL,
  title TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  score INTEGER,
  quality_name TEXT,
  languages TEXT,
  protocol TEXT,
  seeders INTEGER,
  age_hours INTEGER,
  gain_bytes INTEGER,
  score_delta INTEGER,
  lower_score INTEGER NOT NULL DEFAULT 0,
  redownload_risk INTEGER NOT NULL DEFAULT 0,
  scanned_at TEXT NOT NULL
);
CREATE INDEX candidates_title_key ON candidates (title_key);

CREATE TABLE scan_batches (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  planned INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  found INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  consecutive_errors INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE scan_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  paused_reason TEXT,
  paused_detail TEXT,
  last_search_at TEXT,
  running_title_key TEXT
);
INSERT INTO scan_state (id) VALUES (1);

CREATE TABLE replacements (
  id INTEGER PRIMARY KEY,
  title_key TEXT NOT NULL,
  service TEXT NOT NULL CHECK (service IN ('radarr', 'sonarr')),
  candidate TEXT NOT NULL,
  state TEXT NOT NULL,
  old_size_bytes INTEGER,
  new_size_bytes INTEGER,
  indexer TEXT,
  download_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX replacements_one_active_per_title
  ON replacements (title_key) WHERE state NOT IN ('replaced', 'failed');

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE account (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  username TEXT,
  password_hash TEXT,
  encrypted_totp_secret TEXT,
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  recovery_codes TEXT,
  setup_token_hash TEXT
);

CREATE TABLE sessions (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);

CREATE TABLE login_attempts (
  scope TEXT NOT NULL CHECK (scope IN ('ip', 'account')),
  identifier TEXT NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0,
  last_failure_at TEXT,
  locked_until TEXT,
  PRIMARY KEY (scope, identifier)
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  event TEXT NOT NULL,
  details TEXT
);
`,
  },
  {
    version: 2,
    // Last TOTP time step accepted, so a code cannot be used twice.
    sql: 'ALTER TABLE account ADD COLUMN totp_last_step INTEGER;',
  },
  {
    version: 3,
    // The first account is created without a setup token, like in Radarr and Sonarr.
    sql: 'ALTER TABLE account DROP COLUMN setup_token_hash;',
  },
  {
    version: 4,
    // The state of a replacement, kept across restarts. A title that left the library must not stop the follow-up:
    // the line holds its own reference and name. The states that free a title are also listed in the replacer.
    sql: `
DROP INDEX replacements_one_active_per_title;
CREATE UNIQUE INDEX replacements_one_active_per_title
  ON replacements (title_key) WHERE state NOT IN ('replaced', 'failed', 'abandoned');
ALTER TABLE replacements ADD COLUMN ref TEXT;
ALTER TABLE replacements ADD COLUMN title TEXT;
ALTER TABLE replacements ADD COLUMN old_file_ids TEXT;
ALTER TABLE replacements ADD COLUMN gain_bytes INTEGER;
ALTER TABLE replacements ADD COLUMN known_download_ids TEXT;
ALTER TABLE replacements ADD COLUMN grabbed_at TEXT;
ALTER TABLE replacements ADD COLUMN forcing_at TEXT;
ALTER TABLE replacements ADD COLUMN command_id INTEGER;
ALTER TABLE replacements ADD COLUMN announced_score INTEGER;
ALTER TABLE replacements ADD COLUMN real_score INTEGER;
ALTER TABLE replacements ADD COLUMN min_score INTEGER;
ALTER TABLE replacements ADD COLUMN received_files TEXT;
ALTER TABLE replacements ADD COLUMN service_message TEXT;
`,
  },
  {
    version: 5,
    // Since when a followed download is missing from the queue, and whether several new downloads could have been ours.
    sql: `
ALTER TABLE replacements ADD COLUMN missing_since TEXT;
ALTER TABLE replacements ADD COLUMN ambiguous_download INTEGER NOT NULL DEFAULT 0;
`,
  },
  {
    version: 6,
    // An automatic force whose connection was refused: already in the journal, its retries are not.
    sql: 'ALTER TABLE replacements ADD COLUMN force_refused INTEGER NOT NULL DEFAULT 0;',
  },
  {
    version: 7,
    // The last known share of the download already received, from 0 to 1, for display only.
    sql: 'ALTER TABLE replacements ADD COLUMN progress REAL;',
  },
  {
    version: 8,
    // A line waiting for the user whose received files cannot be imported, whatever the user says.
    sql: 'ALTER TABLE replacements ADD COLUMN force_blocked INTEGER NOT NULL DEFAULT 0;',
  },
  {
    version: 9,
    // The services whose listing succeeded at the start of a batch (JSON array; NULL until listed): only they are scanned,
    // and only they may lose a title. And the end of the last library sync, for the daily one.
    sql: `
ALTER TABLE scan_batches ADD COLUMN listed_services TEXT;
ALTER TABLE scan_state ADD COLUMN last_sync_at TEXT;
`,
  },
  {
    version: 10,
    // Candidate ids are never reused: a click on a stale page must not name another release. AUTOINCREMENT needs the
    // table rebuilt; rows, the cascade on titles and the index are kept.
    sql: `
CREATE TABLE candidates_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title_key TEXT NOT NULL REFERENCES titles (key) ON DELETE CASCADE,
  guid TEXT NOT NULL,
  indexer_id INTEGER NOT NULL,
  indexer TEXT NOT NULL,
  title TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  score INTEGER,
  quality_name TEXT,
  languages TEXT,
  protocol TEXT,
  seeders INTEGER,
  age_hours INTEGER,
  gain_bytes INTEGER,
  score_delta INTEGER,
  lower_score INTEGER NOT NULL DEFAULT 0,
  redownload_risk INTEGER NOT NULL DEFAULT 0,
  scanned_at TEXT NOT NULL
);
INSERT INTO candidates_new SELECT id, title_key, guid, indexer_id, indexer, title, size_bytes, score, quality_name, languages, protocol, seeders, age_hours,
  gain_bytes, score_delta, lower_score, redownload_risk, scanned_at FROM candidates;
DROP TABLE candidates;
ALTER TABLE candidates_new RENAME TO candidates;
CREATE INDEX candidates_title_key ON candidates (title_key);
`,
  },
  {
    version: 11,
    // The one service a manual batch scans, films or series. NULL for a night batch: it scans both.
    sql: "ALTER TABLE scan_batches ADD COLUMN service TEXT CHECK (service IN ('radarr', 'sonarr'));",
  },
  {
    version: 12,
    // What the scan did with each title, batch by batch (the lines of the last 30 batches are kept), and when each service
    // last answered or failed to, written by the calls Allegarr makes anyway. Messages are the ones the scanner already sanitized.
    sql: `
CREATE TABLE scan_log (
  id INTEGER PRIMARY KEY,
  batch_key TEXT NOT NULL,
  title_key TEXT NOT NULL,
  title TEXT NOT NULL,
  service TEXT NOT NULL CHECK (service IN ('radarr', 'sonarr')),
  at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('found', 'none', 'error', 'gone')),
  candidates INTEGER NOT NULL DEFAULT 0,
  message TEXT
);
CREATE INDEX scan_log_batch_key ON scan_log (batch_key, id);
ALTER TABLE arr_instances ADD COLUMN last_contact_ok_at TEXT;
ALTER TABLE arr_instances ADD COLUMN last_contact_failed_at TEXT;
`,
  },
  {
    version: 13,
    // A film kept for its quality rather than for its gain: it may be heavier than the file it replaces.
    sql: 'ALTER TABLE candidates ADD COLUMN quality_upgrade INTEGER NOT NULL DEFAULT 0;',
  },
  {
    version: 14,
    // A film the user asked a good quality for, whatever the weight: the weight window applies to it, not the gain minimum.
    sql: 'ALTER TABLE titles ADD COLUMN quality_hunt INTEGER NOT NULL DEFAULT 0;',
  },
  {
    version: 15,
    // A choice that is only among the closest to the weight window, shown when nothing fits it.
    sql: 'ALTER TABLE candidates ADD COLUMN out_of_range INTEGER NOT NULL DEFAULT 0;',
  },
  {
    version: 16,
    // The user asked, with the click, for the title to stop being monitored once replaced, and what came of it:
    // NULL until done, then 'stopped' or 'failed'.
    sql: `
ALTER TABLE replacements ADD COLUMN stop_monitoring INTEGER NOT NULL DEFAULT 0;
ALTER TABLE replacements ADD COLUMN monitoring_result TEXT CHECK (monitoring_result IN ('stopped', 'failed'));
`,
  },
  {
    version: 17,
    // The services read beside Radarr and Sonarr. qBittorrent signs in with a user name and a password, Prowlarr with a key:
    // either secret is stored encrypted. A table of its own: the CHECK of arr_instances cannot be widened in place.
    sql: `
CREATE TABLE integrations (
  id INTEGER PRIMARY KEY,
  service TEXT NOT NULL UNIQUE CHECK (service IN ('qbittorrent', 'prowlarr')),
  base_url TEXT NOT NULL,
  username TEXT,
  encrypted_secret TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_tested_at TEXT,
  last_test_ok INTEGER,
  last_test_error TEXT,
  version TEXT,
  updated_at TEXT NOT NULL
);
`,
  },
  {
    version: 18,
    // Whether the indexer flagged a choice as freeleech, and the trackers as the user describes them: which ones count
    // what is downloaded, and which are in freeleech for everything. Names are matched to the indexer of a choice.
    sql: `
ALTER TABLE candidates ADD COLUMN freeleech INTEGER NOT NULL DEFAULT 0;
CREATE TABLE trackers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  privacy TEXT NOT NULL CHECK (privacy IN ('public', 'semiPrivate', 'private', 'unknown')),
  enabled INTEGER NOT NULL DEFAULT 1,
  full_freeleech INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
`,
  },
  {
    version: 19,
    // A freeleech replacement may ask, with its click, for the old torrent to leave qBittorrent once replaced: the downloads
    // that brought in the old file (from the history of the title), whether its files go too, and what came of it.
    sql: `
ALTER TABLE replacements ADD COLUMN remove_old_torrent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE replacements ADD COLUMN remove_old_files INTEGER NOT NULL DEFAULT 0;
ALTER TABLE replacements ADD COLUMN old_download_ids TEXT;
ALTER TABLE replacements ADD COLUMN old_torrent_result TEXT CHECK (old_torrent_result IN ('removed', 'not_found', 'failed'));
`,
  },
  {
    version: 20,
    // The freeleech of a whole tracker may have dates: it counts only from the first (included) to the second (excluded).
    // ISO dates in UTC; NULL for no bound.
    sql: `
ALTER TABLE trackers ADD COLUMN freeleech_from TEXT;
ALTER TABLE trackers ADD COLUMN freeleech_until TEXT;
`,
  },
  {
    version: 21,
    // The ratio of a tracker as the user typed it (Allegarr cannot read it): the ratio, the volume downloaded there in
    // bytes, the minimum to keep and the day of the entry. NULL ratio and volume for none; the day is NULL then too.
    sql: `
ALTER TABLE trackers ADD COLUMN ratio REAL;
ALTER TABLE trackers ADD COLUMN downloaded_bytes INTEGER;
ALTER TABLE trackers ADD COLUMN min_ratio REAL NOT NULL DEFAULT 1;
      ALTER TABLE trackers ADD COLUMN ratio_updated_at TEXT;
`,
  },
  {
    version: 22,
    // Library cleanup: match titles to Tautulli/Plex/Trakt, and connect those services. The CHECK on integrations
    // cannot be widened in place. Trakt OAuth tokens live apart from the client id/secret.
    sql: `
ALTER TABLE titles ADD COLUMN tmdb_id INTEGER;
ALTER TABLE titles ADD COLUMN imdb_id TEXT;
ALTER TABLE titles ADD COLUMN tvdb_id INTEGER;
CREATE TABLE integrations_new (
  id INTEGER PRIMARY KEY,
  service TEXT NOT NULL UNIQUE CHECK (service IN ('qbittorrent', 'prowlarr', 'tautulli', 'plex', 'trakt')),
  base_url TEXT NOT NULL,
  username TEXT,
  encrypted_secret TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_tested_at TEXT,
  last_test_ok INTEGER,
  last_test_error TEXT,
  version TEXT,
  updated_at TEXT NOT NULL
);
INSERT INTO integrations_new SELECT * FROM integrations;
DROP TABLE integrations;
ALTER TABLE integrations_new RENAME TO integrations;
CREATE TABLE trakt_oauth (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  encrypted_access_token TEXT,
  encrypted_refresh_token TEXT,
  token_expires_at TEXT,
  pending_device_code TEXT,
  pending_user_code TEXT,
  pending_verification_url TEXT,
  pending_expires_at TEXT,
  pending_interval INTEGER,
  updated_at TEXT NOT NULL
);
`,
  },
  {
    version: 23,
    // Sonder: a TMDB key, and the titles added from a network. The CHECK on integrations cannot be widened in place.
    sql: `
CREATE TABLE integrations_tmdb (
  id INTEGER PRIMARY KEY,
  service TEXT NOT NULL UNIQUE CHECK (service IN ('qbittorrent', 'prowlarr', 'tautulli', 'plex', 'trakt', 'tmdb')),
  base_url TEXT NOT NULL,
  username TEXT,
  encrypted_secret TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_tested_at TEXT,
  last_test_ok INTEGER,
  last_test_error TEXT,
  version TEXT,
  updated_at TEXT NOT NULL
);
INSERT INTO integrations_tmdb SELECT * FROM integrations;
DROP TABLE integrations;
ALTER TABLE integrations_tmdb RENAME TO integrations;
CREATE TABLE sonder_items (
  id INTEGER PRIMARY KEY,
  network_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('movie', 'series')),
  tmdb_id INTEGER NOT NULL,
  tvdb_id INTEGER,
  title TEXT NOT NULL,
  year INTEGER,
  service TEXT NOT NULL CHECK (service IN ('radarr', 'sonarr')),
  arr_id INTEGER NOT NULL,
  quality_profile_id INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('added', 'scanning', 'estimated', 'error')),
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (kind, tmdb_id)
);
CREATE TABLE sonder_units (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES sonder_items(id),
  season_number INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending', 'estimated', 'none', 'error')),
  size_bytes INTEGER,
  error TEXT
);
CREATE UNIQUE INDEX sonder_units_one ON sonder_units(item_id, IFNULL(season_number, -1));
CREATE TABLE sonder_choices (
  id INTEGER PRIMARY KEY,
  unit_id INTEGER NOT NULL REFERENCES sonder_units(id),
  position INTEGER NOT NULL,
  release_json TEXT NOT NULL,
  grabbed_at TEXT,
  UNIQUE (unit_id, position)
);
`,
  },
  {
    version: 24,
    // What the catalogue knew of a title when it was added: its cover and how it is rated, for the estimate cards.
    sql: `
ALTER TABLE sonder_items ADD COLUMN poster TEXT;
ALTER TABLE sonder_items ADD COLUMN popularity REAL NOT NULL DEFAULT 0;
ALTER TABLE sonder_items ADD COLUMN rating REAL NOT NULL DEFAULT 0;
ALTER TABLE sonder_items ADD COLUMN votes INTEGER NOT NULL DEFAULT 0;
`,
  },
  {
    version: 25,
    // Titles Radarr or Sonarr said they already had, though the library read carries no TMDB number for them.
    sql: `
CREATE TABLE sonder_known (
  kind TEXT NOT NULL CHECK (kind IN ('movie', 'series')),
  tmdb_id INTEGER NOT NULL,
  PRIMARY KEY (kind, tmdb_id)
);
`,
  },
  {
    version: 26,
    // The table now means "never propose again". Its first rows were written when a service said it already held a title:
    // only what the journal shows the user hid on purpose stays.
    sql: `
DELETE FROM sonder_known WHERE NOT EXISTS (
  SELECT 1 FROM audit_log removed
  JOIN audit_log added
    ON added.event = 'sonder_added'
   AND json_extract(added.details, '$.title') = json_extract(removed.details, '$.title')
   AND json_extract(added.details, '$.service') = json_extract(removed.details, '$.service')
  WHERE removed.event = 'sonder_removed'
    AND json_extract(removed.details, '$.hidden') = 'oui'
    AND json_extract(added.details, '$.tmdbId') = sonder_known.tmdb_id
    AND json_extract(added.details, '$.service') = CASE sonder_known.kind WHEN 'movie' THEN 'radarr' ELSE 'sonarr' END
);
`,
  },
  {
    version: 27,
    // Where the browser reaches Radarr and Sonarr, when the address Allegarr connects to is internal. Only for links.
    sql: 'ALTER TABLE arr_instances ADD COLUMN public_url TEXT;',
  },
  {
    version: 28,
    // A season on air is left to Sonarr (`airing_at`: when Completion last saw it so), and a series may be followed there on a
    // click. Seasons that found no release may be on air: they are looked at again.
    sql: `
ALTER TABLE sonder_units ADD COLUMN airing_at TEXT;
ALTER TABLE sonder_items ADD COLUMN followed_at TEXT;
UPDATE sonder_items SET status = 'added', error = NULL WHERE id IN (SELECT item_id FROM sonder_units WHERE status = 'none' AND season_number IS NOT NULL);
UPDATE sonder_units SET status = 'pending', size_bytes = NULL WHERE status = 'none' AND season_number IS NOT NULL;
`,
  },
  {
    version: 29,
    // Optional secrets configured in the app (the registry token). Encrypted, never returned in clear.
    sql: `CREATE TABLE app_secrets (
  name TEXT PRIMARY KEY,
  encrypted_value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`,
  },
  {
    version: 30,
    // The image is public: the registry token is no longer used, so it is not kept. The table stays for a rollback.
    sql: "DELETE FROM app_secrets WHERE name = 'registry_token';",
  },
];

export function migrate(db: Db, migrations: Migration[] = MIGRATIONS): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const current = (db.prepare('SELECT MAX(version) AS v FROM schema_version').get() as { v: number | null }).v ?? 0;
  const record = db.prepare('INSERT INTO schema_version (version, applied_at) VALUES (?, ?)');
  for (const m of migrations) {
    if (m.version <= current) continue;
    // Each migration and its version row commit together or not at all.
    db.transaction(() => {
      db.exec(m.sql);
      record.run(m.version, new Date().toISOString());
    })();
  }
}
