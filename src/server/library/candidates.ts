import type { Service } from '../arr/types.js';
import type { Db } from '../db/index.js';
import { ACTIVE_STATE_SQL, hasActiveReplacement } from '../replacer/replacer.js';
import { bestTradeoff } from '../selection/advice.js';
import { downloadCost, trackerOf } from '../selection/download-cost.js';
import { ratioImpact } from '../selection/ratio-impact.js';
import { BYTES_PER_GB, getSettings } from '../settings.js';
import { trackerRules } from '../trackers/store.js';
import { RATIO_STALE_DAYS } from '../../shared/ratio.js';
import type { CandidateChoiceView, CandidateTitleView, IndexerRatioView, OverviewResponse } from '../../shared/types.js';
import { connectionHealth } from '../arr/health.js';
import { EPISODE_KEY_LIKE } from './sync.js';

/** Lower case without accents, so that "maree" finds "Marées". */
export const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const MAX_CHOICES = 3;

/** The best choice is the first of the selection: the best score, not the largest gain. A listed title has at least one. */
const bestGain = (t: CandidateTitleView): number => t.choices[0]!.gainBytes;

interface TitleRow {
  key: string;
  service: Service;
  title: string;
  size_bytes: number;
  score_min: number | null;
  score_max: number | null;
  quality_name: string | null;
  last_scanned_at: string | null;
  quality_hunt: number;
  runtime_minutes: number | null;
}

interface CandidateRow {
  id: number;
  title_key: string;
  indexer: string;
  title: string;
  size_bytes: number;
  score: number | null;
  quality_name: string | null;
  languages: string | null;
  seeders: number | null;
  age_hours: number | null;
  score_delta: number | null;
  lower_score: number;
  redownload_risk: number;
  quality_upgrade: number;
  out_of_range: number;
  freeleech: number;
  protocol: string | null;
  scanned_at: string;
}

/**
 * Titles with at least one choice worth showing, by the gain of their best choice. A gain is always computed from the size the title has
 * now: the one stored at scan time may be old. A choice under the minimum gain is dropped. Titles under replacement
 * (their own, or a season and its episodes) are left out. `query` keeps the titles whose name contains it: a read of the
 * database only, never a call to a service.
 */
export type CandidateSort = 'gain' | 'size' | 'title';

/** What narrows and orders the list, all of it on what the scan stored. */
export interface CandidateFilters {
  sort?: CandidateSort | undefined;
  /** Only titles whose best choice frees at least this many gigabytes. */
  minGainGb?: number | undefined;
  /** Leaves out the titles whose best choice has a lower score than the current file. */
  hideLowerScore?: boolean | undefined;
  /** Only the choices found on this indexer (tracker), and the titles that have one. */
  indexer?: string | undefined;
  /** Only the films the user put on max quality. */
  qualityMax?: boolean | undefined;
  /** Only the choices whose download is not counted (freeleech), and the titles that have one. */
  freeleech?: boolean | undefined;
  /** The clock for the freeleech dates and for the age of a ratio entry; the real one when absent. */
  now?: Date | undefined;
}

/** The indexers that have a stored choice, for the tracker filter. */
export function listIndexers(db: Db): string[] {
  return (db.prepare('SELECT DISTINCT indexer FROM candidates ORDER BY indexer COLLATE NOCASE').all() as { indexer: string }[]).map((r) => r.indexer);
}

/** The ratio the user entered for the tracker an indexer stands for; null when none was entered. */
export function indexerRatio(db: Db, indexer: string, now: Date = new Date()): IndexerRatioView | null {
  const tracker = trackerOf(indexer, trackerRules(db, now));
  const standing = tracker?.standing;
  if (!tracker || !standing) return null;
  const entered = Date.parse(standing.enteredAt);
  const stale = !Number.isFinite(entered) || now.getTime() - entered > RATIO_STALE_DAYS * 86_400_000;
  return { indexer: tracker.name, ratio: standing.ratio, minRatio: standing.minRatio, stale };
}

export function listCandidateTitles(db: Db, service?: Service, query?: string, filters: CandidateFilters = {}): CandidateTitleView[] {
  const needle = query ? fold(query.trim()) : '';
  const settings = getSettings(db);
  const minGainBytes = settings.minGainGb * BYTES_PER_GB;
  const byWeight = settings.movieByWeight;
  const titles = db
    .prepare(
      `SELECT key, service, title, size_bytes, score_min, score_max, quality_name, last_scanned_at, quality_hunt, runtime_minutes FROM titles t
       WHERE size_bytes IS NOT NULL AND EXISTS (SELECT 1 FROM candidates c WHERE c.title_key = t.key)
         AND (? IS NULL OR service = ?)
         AND NOT EXISTS (SELECT 1 FROM replacements r WHERE r.title_key = t.key AND r.state ${ACTIVE_STATE_SQL})`,
    )
    .all(service ?? null, service ?? null) as TitleRow[];
  const candidatesOf = db.prepare(
    `SELECT id, title_key, indexer, title, size_bytes, score, quality_name, languages, seeders, age_hours, score_delta, lower_score, redownload_risk, quality_upgrade, out_of_range, freeleech, protocol, scanned_at
     FROM candidates WHERE title_key = ?`,
  );
  const now = filters.now ?? new Date();
  const trackers = trackerRules(db, now);

  const out: CandidateTitleView[] = [];
  for (const t of titles) {
    if (needle && !fold(t.title).includes(needle)) continue;
    if (filters.qualityMax && t.quality_hunt !== 1) continue;
    // The cheap test above misses a season and its episodes: they hold the same files.
    if (hasActiveReplacement(db, t.key)) continue;
    const heavierFirst = t.quality_hunt === 1 || (byWeight && t.service === 'radarr');
    // Same order as the selection: score first, then the lighter release.
    const byRank = (a: CandidateChoiceView, b: CandidateChoiceView) => (b.score ?? -Infinity) - (a.score ?? -Infinity) || (heavierFirst ? b.sizeBytes - a.sizeBytes : a.sizeBytes - b.sizeBytes);
    // Every choice the other filters let through, on any tracker: the tracker filter only narrows what is shown.
    const eligible = (candidatesOf.all(t.key) as CandidateRow[])
      .map((c): CandidateChoiceView => {
        const cost = downloadCost({ sizeBytes: c.size_bytes, freeleech: c.freeleech === 1, protocol: c.protocol, indexer: c.indexer }, trackers);
        return {
          id: c.id,
          indexer: c.indexer,
          releaseTitle: c.title,
          sizeBytes: c.size_bytes,
          gainBytes: t.size_bytes - c.size_bytes,
          qualityUpgrade: c.quality_upgrade === 1,
          outOfRange: c.out_of_range === 1,
          gbPerHour: t.runtime_minutes ? Math.round((c.size_bytes / BYTES_PER_GB / (t.runtime_minutes / 60)) * 10) / 10 : null,
          score: c.score,
          scoreDelta: c.score_delta,
          lowerScore: c.lower_score === 1,
          redownloadRisk: c.redownload_risk === 1,
          qualityName: c.quality_name,
          languages: JSON.parse(c.languages ?? '[]') as string[],
          seeders: c.seeders,
          ageHours: c.age_hours,
          freeleech: cost.freeleech,
          downloadCostBytes: cost.costBytes,
          ratioImpact: ratioImpact(cost.costBytes, trackerOf(c.indexer, trackers)?.standing ?? null, now),
          tradeoff: false,
          scannedAt: c.scanned_at,
        };
      })
      .filter((c) => !filters.freeleech || c.freeleech)
      .filter((c) => c.qualityUpgrade || c.outOfRange || c.gainBytes >= minGainBytes)
      .sort((a, b) => byRank(a, b) || a.id - b.id);
    const choices = eligible.filter((c) => !filters.indexer || c.indexer === filters.indexer).slice(0, MAX_CHOICES);
    if (choices.length === 0) continue;
    // "Better" is the space freed: the largest gain of the title on any tracker. A tie is not better.
    const mostFreed = eligible.reduce((top, c) => (c.gainBytes > top.gainBytes ? c : top));
    const shownGain = Math.max(...choices.map((c) => c.gainBytes));
    const betterElsewhere = filters.indexer && mostFreed.gainBytes > shownGain ? { indexer: mostFreed.indexer, gainBytes: mostFreed.gainBytes } : null;
    const tradeoff = bestTradeoff(choices);
    for (const c of choices) c.tradeoff = c.id === tradeoff;
    if (filters.hideLowerScore && choices[0]!.lowerScore) continue;
    if (filters.minGainGb && !choices[0]!.outOfRange && choices[0]!.gainBytes < filters.minGainGb * BYTES_PER_GB) continue;
    out.push({
      key: t.key,
      title: t.title,
      service: t.service,
      sizeBytes: t.size_bytes,
      currentScore: { min: t.score_min, max: t.score_max },
      qualityName: t.quality_name,
      lastScannedAt: t.last_scanned_at,
      qualityHunt: t.quality_hunt === 1,
      choices,
      betterElsewhere,
    });
  }
  const byGain = (a: CandidateTitleView, b: CandidateTitleView) => bestGain(b) - bestGain(a) || a.key.localeCompare(b.key);
  if (filters.sort === 'size') return out.sort((a, b) => b.sizeBytes - a.sizeBytes || byGain(a, b));
  if (filters.sort === 'title') return out.sort((a, b) => a.title.localeCompare(b.title, 'en') || a.key.localeCompare(b.key));
  return out.sort(byGain);
}

const seasonKeyOfEpisode = (db: Db, episodeKey: string): string | null => {
  const row = db.prepare('SELECT ref FROM titles WHERE key = ?').get(episodeKey) as { ref: string } | undefined;
  if (!row) return null;
  const ref = JSON.parse(row.ref) as { seriesId?: number; seasonNumber?: number };
  return ref.seriesId === undefined || ref.seasonNumber === undefined ? null : `sonarr:season:${ref.seriesId}:${ref.seasonNumber}`;
};

export function getOverview(db: Db): Omit<OverviewResponse, 'newerVersion'> {
  const totals = (service: Service) => {
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(size_bytes), 0) AS bytes,
                COUNT(DISTINCT CASE WHEN service = 'sonarr' THEN json_extract(ref, '$.seriesId') ELSE key END) AS count
         FROM titles WHERE service = ? AND key NOT LIKE ?`,
      )
      .get(service, EPISODE_KEY_LIKE) as { bytes: number; count: number };
    return { bytes: row.bytes, count: row.count };
  };

  const listed = listCandidateTitles(db);
  const withChoices = new Set(listed.map((t) => t.key));
  let recoverableBytes = 0;
  for (const t of listed) {
    // An episode row counts only when its season has no choice of its own.
    if (t.key.startsWith('sonarr:episode:')) {
      const season = seasonKeyOfEpisode(db, t.key);
      if (season && withChoices.has(season)) continue;
    }
    recoverableBytes += Math.max(0, bestGain(t));
  }

  const active = db.prepare(`SELECT COUNT(*) AS n FROM replacements WHERE state ${ACTIVE_STATE_SQL}`).get() as { n: number };
  const gained = db
    .prepare("SELECT COALESCE(SUM(MAX(0, old_size_bytes - new_size_bytes)), 0) AS bytes, COUNT(*) AS count FROM replacements WHERE state = 'replaced' AND old_size_bytes IS NOT NULL AND new_size_bytes IS NOT NULL")
    .get() as { bytes: number; count: number };
  return {
    library: { films: totals('radarr'), series: totals('sonarr') },
    gained,
    services: connectionHealth(db),
    recoverableBytes, candidatesCount: listed.length,
    activeReplacements: active.n,
  };
}
