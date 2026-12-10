import { describe, expect, it } from 'vitest';
import { ArrError } from '../../../src/server/arr/http.js';
import { fakeConnector, release, seasonUnit } from './helpers.js';
import { harness, movies, unavailable } from './harness.js';

// Radarr answering 404 to everything (wrong base path, a proxy while it restarts) must never empty the library.
const notFound = () => new ArrError('http', 'Unexpected response (HTTP 404)', 404);

describe('a service that does not answer properly', () => {
  it('is left out of the batch when its listing failed, and the other service is scanned', async () => {
    const radarr = fakeConnector('radarr', movies(10, 5));
    const sonarr = fakeConnector('sonarr', [seasonUnit(1, 1)]);
    const h = harness([radarr, sonarr]);
    await h.sync();
    radarr.list = unavailable();
    sonarr.releases.set('sonarr:season:1:1', [release('pack')]);
    await h.ticks(4);
    expect(radarr.searches()).toEqual([]);
    expect(radarr.calls.filter((c) => c.startsWith('getUnit:'))).toEqual([]);
    expect(sonarr.searches()).toEqual(['sonarr:season:1:1']);
    expect(h.title('radarr:movie:1')).toBeDefined();
  });

  it('stays out of the batch after a restart', async () => {
    const radarr = fakeConnector('radarr', movies(10));
    const h = harness([radarr]);
    await h.sync();
    radarr.list = unavailable();
    await h.ticks(1);
    radarr.list = movies(10);
    const again = h.make();
    await again.tick();
    expect(radarr.calls).toEqual([]);
    expect(h.title('radarr:movie:1')).toBeDefined();
  });

  it('counts errors and removes nothing when every unit read fails: it pauses instead', async () => {
    const radarr = fakeConnector('radarr', movies(10, 9, 8, 7, 6, 5));
    for (let i = 1; i <= 6; i++) radarr.fresh.set(`radarr:movie:${i}`, notFound());
    const h = harness([radarr], undefined, { maxConsecutiveErrors: 3 });
    await h.ticks(8);
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM titles').get()).toEqual({ n: 6 });
    expect(h.batch()).toMatchObject({ errors: 3 });
    expect(h.progress().state).toMatchObject({ kind: 'paused', reason: 'errors' });
  });

  it('a rescan never removes a title the service says is gone: no listing confirms it', async () => {
    const radarr = fakeConnector('radarr', movies(10));
    const h = harness([radarr]);
    await h.sync();
    radarr.fresh.set('radarr:movie:1', null);
    await expect(h.scanner.rescan('radarr:movie:1')).rejects.toMatchObject({ code: 'GONE_UNCONFIRMED' });
    expect(h.title('radarr:movie:1')).toMatchObject({ scan_status: 'error' });
  });

  it('a rescan removes a title that left the service once a fresh listing confirms it', async () => {
    const radarr = fakeConnector('radarr', movies(10, 5));
    const h = harness([radarr]);
    await h.sync();
    radarr.fresh.set('radarr:movie:1', null);
    radarr.list = movies(10, 5).slice(1);
    await h.scanner.rescan('radarr:movie:1');
    expect(h.title('radarr:movie:1')).toBeUndefined();
    expect(h.title('radarr:movie:2')).toBeDefined();
  });

  it('a rescan keeps a gone title when the listing cannot be read', async () => {
    const radarr = fakeConnector('radarr', movies(10, 5));
    const h = harness([radarr]);
    await h.sync();
    radarr.fresh.set('radarr:movie:1', null);
    radarr.list = unavailable();
    await expect(h.scanner.rescan('radarr:movie:1')).rejects.toMatchObject({ code: 'GONE_UNCONFIRMED' });
    expect(h.title('radarr:movie:1')).toBeDefined();
  });

  it('a gone title is removed in a batch whose listing of the service succeeded', async () => {
    const radarr = fakeConnector('radarr', movies(10, 5));
    radarr.fresh.set('radarr:movie:1', null);
    const h = harness([radarr]);
    await h.ticks(2);
    expect(h.title('radarr:movie:1')).toBeUndefined();
    expect(h.batch()).toMatchObject({ errors: 0 });
  });
});
