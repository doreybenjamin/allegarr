import { describe, expect, it, vi } from 'vitest';
import { ArrError } from '../../../src/server/arr/http.js';
import { AutoCleaner } from '../../../src/server/cleanup/auto.js';
import { openDb, type Db } from '../../../src/server/db/index.js';
import type { QbitClient, QbitTorrent } from '../../../src/server/qbit/client.js';
import { updateSettings } from '../../../src/server/settings.js';

const DAY = 86_400;
const HOUR_MS = 3_600_000;
const t = (hash: string, over: Partial<QbitTorrent> = {}): QbitTorrent => ({
  hash: hash.repeat(40),
  name: `T-${hash}`,
  sizeBytes: 10,
  complete: true,
  seedingSeconds: 40 * DAY,
  completedAt: 1,
  ratio: 1,
  category: 'radarr',
  trackerHost: null,
  ...over,
});

function setup(torrents: QbitTorrent[], settings: Parameters<typeof updateSettings>[1] = { cleanupAuto: true }) {
  const db = openDb(':memory:');
  updateSettings(db, settings);
  let list = [...torrents];
  const client = {
    version: vi.fn(),
    freeSpaceBytes: vi.fn(),
    listTorrents: vi.fn(async () => list),
    getTorrent: vi.fn(async (hash: string) => list.find((x) => x.hash === hash) ?? null),
    removeTorrent: vi.fn(async (hash: string) => {
      list = list.filter((x) => x.hash !== hash);
    }),
  } satisfies QbitClient;
  let now = Date.parse('2026-11-12T10:00:00Z');
  const lines: string[] = [];
  let qbit: QbitClient | null = client;
  const cleaner = new AutoCleaner({ db, qbit: () => qbit, now: () => new Date(now), log: (l) => lines.push(l) });
  return {
    db,
    client,
    cleaner,
    lines,
    advance: (ms: number) => void (now += ms),
    disconnect: () => void (qbit = null),
    events: () => (db.prepare("SELECT details FROM audit_log WHERE event = 'torrent_auto_removed' ORDER BY id").all() as { details: string }[]).map((r) => JSON.parse(r.details)),
  };
}

function activeReplacement(db: Db, downloadId: string, state = 'downloading') {
  db.prepare("INSERT INTO replacements (title_key, service, candidate, state, download_id, created_at, updated_at) VALUES ('k', 'radarr', '{}', ?, ?, 'x', 'x')").run(state, downloadId);
}

describe('automatic cleanup', () => {
  it('does nothing while it is off, which is the default', async () => {
    const s = setup([t('a')], {});
    await s.cleaner.tick();
    expect(s.client.listTorrents).not.toHaveBeenCalled();
    expect(s.client.removeTorrent).not.toHaveBeenCalled();
  });

  it('removes the torrents ready to clean, one call per torrent, keeping their files, and journals each', async () => {
    const s = setup([t('a'), t('b', { seedingSeconds: 3 * DAY }), t('c', { category: 'linux' }), t('d', { category: 'sonarr' })]);
    await s.cleaner.tick();
    expect(s.client.removeTorrent.mock.calls).toEqual([
      ['a'.repeat(40), { deleteFiles: false }],
      ['d'.repeat(40), { deleteFiles: false }],
    ]);
    expect(s.events()).toEqual([
      { name: 'T-a', deleteFiles: 0 },
      { name: 'T-d', deleteFiles: 0 },
    ]);
  });

  it('deletes the files too only when that second setting is on', async () => {
    const s = setup([t('a')], { cleanupAuto: true, cleanupAutoDeleteFiles: true });
    await s.cleaner.tick();
    expect(s.client.removeTorrent).toHaveBeenCalledWith('a'.repeat(40), { deleteFiles: true });
  });

  it('never removes the download of a replacement under way, whatever the case of its id', async () => {
    const s = setup([t('a'), t('b')]);
    activeReplacement(s.db, 'A'.repeat(40));
    activeReplacement(s.db, 'B'.repeat(40), 'replaced');
    await s.cleaner.tick();
    expect(s.client.removeTorrent.mock.calls.map((c) => c[0])).toEqual(['b'.repeat(40)]);
  });

  it('checks each torrent again just before removing it', async () => {
    const s = setup([t('a')]);
    s.client.getTorrent.mockResolvedValueOnce(t('a', { category: 'moved' }));
    await s.cleaner.tick();
    expect(s.client.removeTorrent).not.toHaveBeenCalled();
  });

  it('looks at qBittorrent once an hour at most', async () => {
    const s = setup([t('a')]);
    await s.cleaner.tick();
    await s.cleaner.tick();
    expect(s.client.listTorrents).toHaveBeenCalledTimes(1);
    s.advance(HOUR_MS);
    await s.cleaner.tick();
    expect(s.client.listTorrents).toHaveBeenCalledTimes(2);
  });

  it('stops the pass at the first failure and logs it by class name only', async () => {
    const s = setup([t('a'), t('b')]);
    s.client.removeTorrent.mockRejectedValueOnce(new ArrError('unauthorized', 'Session rejected by qBittorrent SECRET', 403));
    await s.cleaner.tick();
    expect(s.client.removeTorrent).toHaveBeenCalledTimes(1);
    expect(s.events()).toEqual([]);
    expect(s.lines).toHaveLength(1);
    expect(s.lines[0]).not.toContain('SECRET');
  });

  it('does nothing without qBittorrent', async () => {
    const s = setup([t('a')]);
    s.disconnect();
    await s.cleaner.tick();
    expect(s.client.removeTorrent).not.toHaveBeenCalled();
  });
});
