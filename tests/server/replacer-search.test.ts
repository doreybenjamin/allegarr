import { describe, expect, it } from 'vitest';
import { GB, release } from './scanner/helpers.js';
import { baseUnit, harness, KEY, MINUTE, ok } from './replacer-harness.js';

// The re-search before a grab goes through the same gate as the scan: one search at a time, the pause between two.
const lastSearch = (h: ReturnType<typeof harness>) => (h.db.prepare('SELECT last_search_at FROM scan_state WHERE id = 1').get() as { last_search_at: string | null }).last_search_at;

describe('the re-search before a grab', () => {
  it('stamps the last search, like a scan search', async () => {
    const h = harness();
    await h.r.start(h.candidateId, ok);
    expect(lastSearch(h)).not.toBeNull();
  });

  it('waits for the pause after a recent search instead of searching at once', async () => {
    const h = harness();
    h.db.prepare('UPDATE scan_state SET last_search_at = ? WHERE id = 1').run(h.clock().toISOString());
    const before = h.clock().getTime();
    let searchedAt = 0;
    h.fake.search.mockImplementation(async () => {
      searchedAt = h.clock().getTime();
      return h.state.releases;
    });
    await h.r.start(h.candidateId, ok);
    expect(searchedAt - before).toBeGreaterThanOrEqual(30_000);
  });

  it('two quick clicks on two titles give two searches one after the other', async () => {
    const h = harness();
    const other = baseUnit({ key: 'radarr:movie:2', ref: { kind: 'movie', movieId: 2 }, title: 'Movie 2' });
    h.addTitle(other);
    const otherCandidate = h.addCandidate(other.key);
    const events: string[] = [];
    let release1!: () => void;
    h.fake.search.mockImplementationOnce(async () => {
      events.push('search 1 starts');
      await new Promise<void>((r) => (release1 = r));
      events.push('search 1 ends');
      return h.state.releases;
    });
    h.fake.search.mockImplementationOnce(async () => {
      events.push('search 2 starts');
      return h.state.releases;
    });
    const first = h.r.start(h.candidateId, ok);
    const second = h.r.start(otherCandidate, ok);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(events).toEqual(['search 1 starts']);
    release1();
    await Promise.allSettled([first, second]);
    expect(events).toEqual(['search 1 starts', 'search 1 ends', 'search 2 starts']);
  });

  it('searches again for the confirmation of a lower score, even right after the first click', async () => {
    const h = harness();
    h.state.releases = [release('g1', { score: 100, sizeBytes: 4 * GB })];
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'CONFIRM_REQUIRED' });
    h.advance(MINUTE);
    // The release is checked again just before the download, whatever the last search said.
    h.state.releases = [release('g1', { score: 100, sizeBytes: 4 * GB, rejections: ['Raw Bluray/DVD release'] })];
    await expect(h.r.start(h.candidateId, { confirmLowerScore: true })).rejects.toMatchObject({ code: 'RELEASE_GONE' });
    expect(h.fake.search).toHaveBeenCalledTimes(2);
    expect(h.fake.grab).not.toHaveBeenCalled();
  });
});

describe('a release gone at the re-search', () => {
  it('stores the choices selected from the fresh results for the title', async () => {
    const h = harness();
    h.state.releases = [release('fresh-a', { score: 150, sizeBytes: 5 * GB }), release('fresh-b', { score: 160, sizeBytes: 6 * GB }), release('tiny-gain', { sizeBytes: 9 * GB })];
    await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'RELEASE_GONE' });
    const left = h.db.prepare('SELECT guid FROM candidates WHERE title_key = ? ORDER BY id').all(KEY) as { guid: string }[];
    expect(left.map((c) => c.guid).sort()).toEqual(['fresh-a', 'fresh-b']);
  });
});
