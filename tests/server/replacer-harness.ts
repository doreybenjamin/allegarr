// Shared by the replacer tests: a fake connector whose answers each test sets, and a clock it moves.
import { vi } from 'vitest';
import { ArrError } from '../../src/server/arr/http.js';
import type { ArrConnector, LibraryUnit, QueueEntry, ReceivedFile, Release } from '../../src/server/arr/types.js';
import { openDb } from '../../src/server/db/index.js';
import type { QbitClient } from '../../src/server/qbit/client.js';
import { Replacer } from '../../src/server/replacer/replacer.js';
import { SearchGate } from '../../src/server/scanner/search-gate.js';
import { GB, movieUnit, release } from './scanner/helpers.js';

export const KEY = 'radarr:movie:1';
export const REFUSAL = 'Not a Custom Format upgrade for existing movie file(s). New: [4K Light, FRENCH, MULTI] (125) do not improve on Existing: [FRENCH, MULTI] (150)';
export const MINUTE = 60_000;
export const outage = () => new ArrError('unreachable', 'Unreachable');

export const baseUnit = (over: Partial<LibraryUnit> = {}): LibraryUnit =>
  movieUnit(1, { fileIds: [1], scoreMin: 150, scoreMax: 150, profile: { upgradeAllowed: true, cutoffFormatScore: 200, minFormatScore: 150 }, ...over });
export const newFile = (over: Partial<LibraryUnit> = {}) => baseUnit({ sizeBytes: 4 * GB, fileIds: [2], scoreMin: 125, scoreMax: 125, ...over });

export const received = (over: Partial<ReceivedFile> = {}): ReceivedFile => ({
  raw: { path: '/data/secret/Colony.mkv' },
  name: 'Colony.mkv',
  sizeBytes: 4 * GB,
  score: 150,
  customFormats: [],
  rejections: [],
  refKey: KEY,
  episodeIds: [],
  ...over,
});

/** Messages default to what `message` shows, as the connector would send them. */
export type TestEntry = Omit<QueueEntry, 'messages' | 'sizeBytes' | 'sizeLeftBytes'> & Partial<Pick<QueueEntry, 'messages' | 'sizeBytes' | 'sizeLeftBytes'>>;

export function harness(unit: LibraryUnit = baseUnit()) {
  const db = openDb(':memory:');
  let t = Date.parse('2026-06-10T12:00:00Z');
  const order: string[] = [];
  const state = {
    unit: unit as LibraryUnit | null,
    releases: [release('g1', { score: 150, indexerId: 7, sizeBytes: 4 * GB })] as Release[],
    queue: [] as TestEntry[],
    files: [received()] as ReceivedFile[],
    command: { status: 'started', result: null } as { status: string; result: string | null },
    /** What the history says brought in the current file. */
    oldDownloads: ['AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'] as string[] | Error,
  };
  const fake = {
    service: unit.service,
    getSystemStatus: vi.fn(),
    listUnits: vi.fn(),
    listEpisodeIds: vi.fn(),
    getUnit: vi.fn(async () => {
      order.push('getUnit');
      return state.unit;
    }),
    search: vi.fn(async () => {
      order.push('search');
      return state.releases;
    }),
    grab: vi.fn(async () => {
      order.push('grab');
    }),
    queue: vi.fn(async () => {
      order.push('queue');
      return state.queue.map((e): QueueEntry => ({ sizeBytes: null, sizeLeftBytes: null, ...e, messages: e.messages ?? (e.message ? e.message.split(' ; ') : []) }));
    }),
    inspectDownload: vi.fn(async () => state.files),
    forceImport: vi.fn(async () => ({ commandId: 42 })),
    commandStatus: vi.fn(async () => state.command),
    stopMonitoring: vi.fn(async () => {}),
    importDownloadIds: vi.fn(async () => {
      if (state.oldDownloads instanceof Error) throw state.oldDownloads;
      return state.oldDownloads;
    }),
  };
  const connectors = () => [fake as unknown as ArrConnector];
  // Waiting for the pause between searches moves the clock, as time would pass.
  const gate = new SearchGate({ db, now: () => new Date(t), sleep: async (ms) => void (t += ms) });
  // No qBittorrent unless a test gives one.
  let qbit: (() => QbitClient | null) | undefined;
  const make = () => new Replacer({ db, connectors, now: () => new Date(t), gate, qbit: () => qbit?.() ?? null });

  const addTitle = (u: LibraryUnit) =>
    db
      .prepare('INSERT INTO titles (key, service, ref, title, size_bytes, file_ids, score_min, score_max, profile, scan_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(u.key, u.service, JSON.stringify(u.ref), u.title, u.sizeBytes, JSON.stringify(u.fileIds), u.scoreMin, u.scoreMax, JSON.stringify(u.profile), 'ok');
  const addCandidate = (key: string, over: { guid?: string; sizeBytes?: number; score?: number; lower?: boolean } = {}) =>
    Number(
      db
        .prepare(
          "INSERT INTO candidates (title_key, guid, indexer_id, indexer, title, size_bytes, score, gain_bytes, score_delta, lower_score, scanned_at) VALUES (?, ?, 1, 'Indexer', 'Release', ?, ?, 0, 0, ?, 'x')",
        )
        .run(key, over.guid ?? 'g1', over.sizeBytes ?? 4 * GB, over.score ?? 150, over.lower ? 1 : 0).lastInsertRowid,
    );

  addTitle(unit);
  const candidateId = addCandidate(unit.key);

  return {
    db,
    fake,
    state,
    order,
    make,
    r: make(),
    candidateId,
    addTitle,
    addCandidate,
    advance: (ms: number) => void (t += ms),
    setQbit: (provider: () => QbitClient | null) => void (qbit = provider),
    clock: () => new Date(t),
    row: (id: number) => db.prepare('SELECT * FROM replacements WHERE id = ?').get(id) as Record<string, any>,
    rows: () => db.prepare('SELECT * FROM replacements').all() as Record<string, any>[],
    title: (key = unit.key) => db.prepare('SELECT * FROM titles WHERE key = ?').get(key) as Record<string, any> | undefined,
    candidate: (id: number) => db.prepare('SELECT * FROM candidates WHERE id = ?').get(id) as Record<string, any> | undefined,
    auditEvents: () => (db.prepare('SELECT event, details FROM audit_log ORDER BY id').all() as { event: string; details: string }[]).map((a) => ({ event: a.event, details: JSON.parse(a.details) })),
    /** Starts the replacement, then the download shows up in the queue. */
    async started(entry: Partial<TestEntry> = {}, opts: { stopMonitoring?: boolean; removeOldTorrent?: boolean; removeOldFiles?: boolean } = {}) {
      const { replacementId } = await this.r.start(candidateId, { confirmLowerScore: false, ...opts });
      state.queue = [{ downloadId: 'dl1', state: 'downloading', message: null, refKey: unit.key, ...entry }];
      return replacementId;
    },
  };
}

export const ok = { confirmLowerScore: false };
