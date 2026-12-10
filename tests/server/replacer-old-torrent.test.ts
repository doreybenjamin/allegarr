import { describe, expect, it, vi } from 'vitest';
import { ArrError } from '../../src/server/arr/http.js';
import type { QbitClient, QbitTorrent } from '../../src/server/qbit/client.js';
import { listReplacements } from '../../src/server/replacer/replacer.js';
import { GB, release } from './scanner/helpers.js';
import { harness, KEY, MINUTE, newFile, outage } from './replacer-harness.js';

// A freeleech replacement may ask, with its click, for the old torrent to leave qBittorrent once the title is replaced.
const OLD = 'a'.repeat(40);
const HOUR = 60 * MINUTE;

function fakeQbit(torrents: Partial<QbitTorrent>[] = [{ hash: OLD }]) {
  const list = torrents.map(
    (t): QbitTorrent => ({ hash: OLD, name: 'Old', sizeBytes: 10 * GB, complete: true, seedingSeconds: 1, completedAt: 1, ratio: 1, category: 'radarr', trackerHost: null, ...t }),
  );
  const client = {
    version: vi.fn(),
    freeSpaceBytes: vi.fn(),
    listTorrents: vi.fn(async () => list),
    getTorrent: vi.fn(async (hash: string) => list.find((t) => t.hash === hash.toLowerCase()) ?? null),
    removeTorrent: vi.fn(async () => {}),
  } satisfies QbitClient;
  return client;
}

/** Runs a replacement up to the tick that finishes it. `free`: the release is flagged freeleech at the re-search. */
async function replaced(opts: { removeOldTorrent?: boolean; removeOldFiles?: boolean } = {}, setup: { free?: boolean; qbit?: ReturnType<typeof fakeQbit> | null } = {}) {
  const h = harness();
  h.state.releases = [release('g1', { score: 150, indexerId: 7, sizeBytes: 4 * GB, freeleech: setup.free ?? true })];
  const qbit = setup.qbit === undefined ? fakeQbit() : setup.qbit;
  h.setQbit(() => qbit);
  const id = await h.started({}, opts);
  await h.r.tick();
  h.state.queue = [];
  h.state.unit = newFile();
  return { h, id, qbit };
}

describe('old torrent after a freeleech replacement', () => {
  it('removes the torrent that brought in the old file, once replaced, keeping its files, and says so', async () => {
    const { h, id, qbit } = await replaced({ removeOldTorrent: true });
    expect(h.row(id)).toMatchObject({ remove_old_torrent: 1, remove_old_files: 0, old_download_ids: JSON.stringify(['A'.repeat(40)]) });
    expect(h.fake.importDownloadIds).toHaveBeenCalledWith({ kind: 'movie', movieId: 1 }, [1]);
    expect(qbit!.removeTorrent).not.toHaveBeenCalled();
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'replaced', old_torrent_result: 'removed' });
    expect(qbit!.removeTorrent).toHaveBeenCalledTimes(1);
    expect(qbit!.removeTorrent).toHaveBeenCalledWith(OLD, { deleteFiles: false });
    expect(h.auditEvents().filter((a) => a.event === 'old_torrent_removed')).toEqual([{ event: 'old_torrent_removed', details: { titleKey: KEY, count: 1, deleteFiles: 0 } }]);
    expect(listReplacements(h.db, 10)[0]).toMatchObject({ state: 'replaced', oldTorrent: 'removed' });
    await h.r.tick();
    expect(qbit!.removeTorrent).toHaveBeenCalledTimes(1);
  });

  it('deletes its files too only when the click asked', async () => {
    const { h, qbit } = await replaced({ removeOldTorrent: true, removeOldFiles: true });
    await h.r.tick();
    expect(qbit!.removeTorrent).toHaveBeenCalledWith(OLD, { deleteFiles: true });
  });

  it('does nothing when the click did not ask, or when the release is not freeleech', async () => {
    for (const [opts, free] of [
      [{}, true],
      [{ removeOldTorrent: true, removeOldFiles: true }, false],
    ] as const) {
      const { h, id, qbit } = await replaced(opts, { free });
      await h.r.tick();
      expect(h.row(id)).toMatchObject({ state: 'replaced', remove_old_torrent: 0, old_torrent_result: null });
      expect(h.fake.importDownloadIds).not.toHaveBeenCalled();
      expect(qbit!.removeTorrent).not.toHaveBeenCalled();
      expect(listReplacements(h.db, 10)[0]!.oldTorrent).toBeNull();
    }
  });

  it('never removes the download of another replacement under way', async () => {
    const { h, id, qbit } = await replaced({ removeOldTorrent: true });
    h.db
      .prepare("INSERT INTO replacements (title_key, service, ref, title, candidate, state, old_size_bytes, download_id, created_at, updated_at) VALUES ('radarr:99', 'radarr', '{}', 't', '{}', 'needs_confirmation', 1, ?, 'x', 'x')")
      .run(OLD.toUpperCase());
    await h.r.tick();
    expect(qbit!.removeTorrent).not.toHaveBeenCalled();
    expect(h.row(id)).toMatchObject({ state: 'replaced', old_torrent_result: 'not_found' });
  });

  it('never removes before the replacement is over, nor for a replacement that failed or was abandoned', async () => {
    const h = harness();
    h.state.releases = [release('g1', { score: 150, indexerId: 7, sizeBytes: 4 * GB, freeleech: true })];
    const qbit = fakeQbit();
    h.setQbit(() => qbit);
    const id = await h.started({}, { removeOldTorrent: true });
    await h.r.tick();
    expect(h.row(id).state).toBe('downloading');
    h.state.queue = [{ downloadId: 'dl1', state: 'failed', message: 'Torrent removed', refKey: KEY }];
    await h.r.tick();
    await h.r.tick();
    expect(h.row(id).state).toBe('failed');
    expect(qbit.getTorrent).not.toHaveBeenCalled();
    expect(qbit.removeTorrent).not.toHaveBeenCalled();
  });

  it('leaves a torrent of another category, and says it found nothing to remove', async () => {
    const { h, id, qbit } = await replaced({ removeOldTorrent: true }, { qbit: fakeQbit([{ category: 'linux' }]) });
    await h.r.tick();
    expect(qbit!.removeTorrent).not.toHaveBeenCalled();
    expect(h.row(id).old_torrent_result).toBe('not_found');
    expect(h.auditEvents().filter((a) => a.event === 'old_torrent_not_removed')).toEqual([{ event: 'old_torrent_not_removed', details: { titleKey: KEY, reason: 'not_found' } }]);
  });

  it('never removes the new download, even if the history named it', async () => {
    const h = harness();
    h.state.releases = [release('g1', { score: 150, indexerId: 7, sizeBytes: 4 * GB, freeleech: true })];
    h.state.oldDownloads = ['B'.repeat(40)];
    const qbit = fakeQbit([{ hash: 'b'.repeat(40) }]);
    h.setQbit(() => qbit);
    const id = await h.started({ downloadId: 'B'.repeat(40) }, { removeOldTorrent: true });
    await h.r.tick();
    h.state.queue = [];
    h.state.unit = newFile();
    await h.r.tick();
    await h.r.tick();
    expect(h.row(id).state).toBe('replaced');
    expect(qbit.removeTorrent).not.toHaveBeenCalled();
    expect(h.row(id).old_torrent_result).toBe('not_found');
  });

  it('goes on with the replacement when the history does not answer, and says the old torrent stayed', async () => {
    const h = harness();
    h.state.releases = [release('g1', { score: 150, indexerId: 7, sizeBytes: 4 * GB, freeleech: true })];
    h.state.oldDownloads = outage();
    const qbit = fakeQbit();
    h.setQbit(() => qbit);
    const id = await h.started({}, { removeOldTorrent: true });
    expect(h.fake.grab).toHaveBeenCalledTimes(1);
    await h.r.tick();
    h.state.queue = [];
    h.state.unit = newFile();
    await h.r.tick();
    await h.r.tick();
    expect(h.row(id)).toMatchObject({ state: 'replaced', old_download_ids: '[]', old_torrent_result: 'not_found' });
    expect(qbit.removeTorrent).not.toHaveBeenCalled();
  });

  it('tries again while qBittorrent does not answer, gives up after a day, and stops at a refusal', async () => {
    const { h, id, qbit } = await replaced({ removeOldTorrent: true });
    qbit!.getTorrent.mockRejectedValue(outage());
    await h.r.tick();
    expect(h.row(id).old_torrent_result).toBeNull();
    h.advance(25 * HOUR);
    await h.r.tick();
    expect(h.row(id).old_torrent_result).toBe('failed');

    const other = await replaced({ removeOldTorrent: true });
    other.qbit!.removeTorrent.mockRejectedValue(new ArrError('unauthorized', 'Session rejected by qBittorrent', 403));
    await other.h.r.tick();
    expect(other.h.row(other.id).old_torrent_result).toBe('failed');
  });

  it('waits for qBittorrent to be connected, for a day', async () => {
    const { h, id } = await replaced({ removeOldTorrent: true }, { qbit: null });
    await h.r.tick();
    expect(h.row(id).old_torrent_result).toBeNull();
    h.advance(25 * HOUR);
    await h.r.tick();
    expect(h.row(id).old_torrent_result).toBe('failed');
  });
});
