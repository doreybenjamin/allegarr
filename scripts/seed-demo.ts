// Fills a temporary database with fictional titles, to look at the screens. Run with
// `pnpm tsx scripts/seed-demo.ts <empty-data-dir> [fresh]`. Every name is invented. The connection is disabled and points at
// a closed local port, so that the server started on this directory never searches, grabs or calls anything.
import { join } from 'node:path';
import { DB_FILENAME, openDb } from '../src/server/db/index.js';
import { ensureEmptyDir } from './seed-target.js';

const GB = 1024 ** 3;
const dir = process.argv[2];
if (!dir) throw new Error('Usage: seed-demo.ts <empty-data-dir> [fresh]');
const fresh = process.argv[3] === 'fresh';

ensureEmptyDir(dir);
const db = openDb(join(dir, DB_FILENAME));
const now = Date.now();
const iso = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();

db.prepare('INSERT INTO arr_instances (service, base_url, encrypted_api_key, enabled, version, updated_at) VALUES (?, ?, ?, 0, ?, ?)').run('radarr', 'http://127.0.0.1:1', 'not-a-key', '5.0.0', iso(0));
if (fresh) process.exit(0);

const NAMES = ['Tides of Iron', 'Shadows over Lisbon', 'The Last Lighthouse', 'The Sand Road', 'Sleepless in Orsay', 'Ashes of Almería', 'The Long Winter', 'Seven Moons over Tangier', 'The Blind Cartographer', 'A Season in Valparaíso'];
const QUALITIES = ['Bluray-2160p', 'WEB-2160p', 'Bluray-1080p', 'WEB-1080p'];
const INDEXERS = ['TR4KER', 'V3X', 'NORD', 'UN-INDEXEUR-AU-NOM-TRES-LONG'];

const insertTitle = db.prepare(
  `INSERT INTO titles (key, service, ref, title, size_bytes, file_ids, quality_name, score_min, score_max, runtime_minutes, episode_count, last_scanned_at, last_batch_key, scan_status)
   VALUES (@key, @service, @ref, @title, @size, '[1]', @quality, @scoreMin, @scoreMax, @runtime, @episodes, @scanned, @batch, @status)`,
);
const insertCandidate = db.prepare(
  `INSERT INTO candidates (title_key, guid, indexer_id, indexer, title, size_bytes, score, quality_name, languages, protocol, seeders, age_hours, gain_bytes, score_delta, lower_score, redownload_risk, freeleech, scanned_at)
   VALUES (@key, @guid, 1, @indexer, @release, @size, @score, @quality, @languages, 'torrent', @seeders, @age, @gain, @delta, @lower, @risk, @free, @scanned)`,
);

for (let i = 0; i < 64; i++) {
  const service = i % 4 === 3 ? 'sonarr' : 'radarr';
  const name = `${NAMES[i % NAMES.length]} ${service === 'sonarr' ? `, season ${(i % 5) + 1}` : `(${1990 + (i % 35)})`}`.replace(' ,', ',');
  const key = service === 'radarr' ? `radarr:${i + 1}` : `sonarr:season:${i + 1}:1`;
  const size = (90 - i) * GB + i * 123_456_789;
  const unscanned = service === 'sonarr' && i % 8 === 7;
  const score = [200, 150, 100][i % 3]!;
  insertTitle.run({
    key,
    service,
    ref: JSON.stringify(service === 'radarr' ? { movieId: i + 1 } : { seriesId: i + 1, seasonNumber: 1 }),
    title: name,
    size,
    quality: unscanned ? null : QUALITIES[i % QUALITIES.length],
    scoreMin: unscanned ? null : service === 'sonarr' ? score - 50 : score,
    scoreMax: unscanned ? null : score,
    runtime: service === 'radarr' ? 95 + i : null,
    episodes: service === 'sonarr' ? 8 + (i % 6) : null,
    scanned: unscanned ? null : iso(20 + i),
    batch: 'demo',
    status: unscanned ? null : 'ok',
  });
  if (unscanned || i >= 44) continue;
  for (let c = 0; c < 1 + (i % 3); c++) {
    const candidateSize = Math.floor(size * (0.32 + c * 0.12));
    const candidateScore = i % 5 === 2 && c === 0 ? score - 50 : score;
    const long = i % 7 === 0 ? '.EXTENDED.DIRECTORS.CUT.REMASTERED.MULTi.VFF.VFQ.VO.TrueHD.Atmos.7.1.DV.HDR10Plus.HYBRID.x265.10bit-UN-GROUPE-AU-NOM-TRES-LONG' : '.MULTi.2160p.WEB-DL.x265-EXEMPLE';
    insertCandidate.run({
      key,
      guid: `demo-${i}-${c}`,
      indexer: INDEXERS[(i + c) % INDEXERS.length],
      release: i === 1 && c === 0 ? '<img src=x onerror=alert(1)>.Release.Piege.2160p' : `${name.replace(/[^\p{L}0-9]+/gu, '.')}${long}`,
      size: candidateSize,
      score: candidateScore,
      quality: QUALITIES[(i + c) % QUALITIES.length],
      languages: JSON.stringify(i % 2 ? ['French', 'English'] : ['French']),
      seeders: i % 11 === 0 ? null : 3 + i * 7,
      age: 5 + i * i * 3,
      gain: size - candidateSize,
      delta: candidateScore - score,
      lower: candidateScore < score ? 1 : 0,
      risk: i % 5 === 2 || i % 9 === 4 ? 1 : 0,
      free: (i + c) % 6 === 1 ? 1 : 0,
      scanned: iso(20 + i),
    });
  }
}

// The scan journal: seven more batches, nights and manual ones, each with a line per title (the last 30 batches keep theirs).
// Inserted oldest first, as the scanner does: the screens order batches by id, and the last one is the latest.
const insertBatch = db.prepare('INSERT INTO scan_batches (key, planned, processed, found, errors, started_at, finished_at, service) VALUES (?, 50, ?, ?, ?, ?, ?, ?)');
const insertLine = db.prepare('INSERT INTO scan_log (batch_key, title_key, title, service, at, kind, candidates, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
const REASONS = ['Request timed out', 'Unreachable', 'API key rejected'];
for (let b = 6; b >= 0; b--) {
  const manual = b % 3 === 2;
  const service = manual ? (b % 2 ? 'sonarr' : 'radarr') : null;
  const key = manual ? `manual:${iso(40 + b * 24)}` : `demo-night-${b}`;
  const count = manual ? 20 : 50;
  let found = 0;
  let errors = 0;
  for (let i = 0; i < count; i++) {
    const kind = i % 11 === 5 ? 'error' : i % 17 === 9 ? 'gone' : i % 4 === 0 ? 'found' : 'none';
    if (kind === 'found') found++;
    if (kind === 'error') errors++;
    const svc = service ?? (i % 4 === 3 ? 'sonarr' : 'radarr');
    insertLine.run(key, `demo-${b}-${i}`, `${NAMES[(i + b) % NAMES.length]}${svc === 'sonarr' ? `, season ${(i % 5) + 1}` : ` (${1990 + ((i * 3 + b) % 35)})`}`, svc, iso(40 + b * 24 - i / 20), kind, kind === 'found' ? 1 + (i % 3) : 0, kind === 'error' ? REASONS[i % REASONS.length] : null);
  }
  insertBatch.run(key, count, found, errors, iso(41 + b * 24), iso(40 + b * 24), service);
}
db.prepare("INSERT INTO scan_batches (key, planned, processed, found, errors, started_at, finished_at) VALUES ('demo', 50, 50, 6, 1, ?, ?)").run(iso(30), iso(28));

// Radarr is seen working a while ago and Sonarr failing; the connections stay disabled (nothing here is called).
db.prepare("UPDATE arr_instances SET last_contact_ok_at = ? WHERE service = 'radarr'").run(iso(6));

const insertReplacement = db.prepare(
  `INSERT INTO replacements (title_key, service, candidate, state, old_size_bytes, new_size_bytes, gain_bytes, indexer, error, title, announced_score, real_score, min_score, received_files, service_message, progress, created_at, updated_at)
   VALUES (@key, @service, @candidate, @state, @old, @new, @gain, @indexer, @error, @title, @announced, @real, @min, @files, @message, @progress, @at, @at)`,
);
const replacement = (over: Record<string, unknown>) =>
  insertReplacement.run({
    key: 'radarr:900',
    service: 'radarr',
    candidate: JSON.stringify({ releaseTitle: 'Film.Fictif.2021.MULTi.2160p.WEB.x265-EXEMPLE', upgradeAllowed: false, cutoffFormatScore: 0 }),
    state: 'downloading',
    old: 60 * GB,
    new: 24 * GB,
    gain: 36 * GB,
    indexer: 'NORD',
    error: null,
    title: 'Film fictif (2021)',
    announced: 150,
    real: null,
    min: null,
    files: null,
    message: null,
    progress: null,
    at: iso(1),
    ...over,
  });

replacement({
  key: 'radarr:901',
  state: 'needs_confirmation',
  title: 'Charts of the Open Sea (2024)',
  candidate: JSON.stringify({ releaseTitle: 'Les.Cartes.du.Large.2024.MULTi.2160p.WEB.x265-EXEMPLE', upgradeAllowed: true, cutoffFormatScore: 200 }),
  real: 125,
  min: 150,
  error: 'The file’s real score is lower than the announced score and the profile minimum.',
  files: JSON.stringify([{ name: 'Les.Cartes.du.Large.2024.REPACK.MULTi.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR10.x265-UN-AUTRE-GROUPE-AU-NOM-TRES-LONG.mkv', sizeBytes: 22 * GB, score: 125 }]),
  message: 'Not a Custom Format upgrade for existing movie file(s). New: [4K Light] (125) do not improve on Existing: [FRENCH, MULTI] (150)',
});
replacement({ key: 'radarr:902', title: 'The Northern Passage (2019)', state: 'downloading', progress: 0.64 });
replacement({ key: 'radarr:903', title: 'Under the Arches, restored extended cut for the fiftieth anniversary (1974)', state: 'importing' });
for (let i = 0; i < 24; i++) {
  const state = i % 6 === 1 ? 'failed' : i % 6 === 4 ? 'abandoned' : 'replaced';
  replacement({
    key: `radarr:${1000 + i}`,
    title: `${NAMES[i % NAMES.length]} (${2000 + i})`,
    state,
    error: state === 'failed' ? 'The download disappeared from the queue. The downloaded file stays in the client for a manual import.' : null,
    at: iso(24 + i * 12),
  });
}

// Trackers named like the indexers above. NORD is in freeleech for everything, to see both kinds of free.
const insertTracker = db.prepare('INSERT INTO trackers (name, privacy, enabled, full_freeleech, updated_at) VALUES (?, ?, ?, ?, ?)');
insertTracker.run('TR4KER', 'semiPrivate', 1, 0, iso(0));
insertTracker.run('V3X', 'private', 1, 0, iso(0));
insertTracker.run('NORD', 'private', 1, 1, iso(0));
insertTracker.run('UN-INDEXEUR-AU-NOM-TRES-LONG', 'private', 0, 0, iso(0));

db.close();
