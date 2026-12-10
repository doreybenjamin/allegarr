import { describe, expect, it } from 'vitest';
import { createProwlarrClient } from '../../../src/server/prowlarr/client.js';
import { fakeFetch, json } from '../arr/helpers.js';

const CFG = { url: 'http://prowlarr:9696', apiKey: 'PROWLARR-KEY' };

// Shape of IndexerResource (Prowlarr.Api.V1), reduced to invented indexers.
const INDEXERS = [
  { id: 1, name: 'Tracker A', enable: true, protocol: 'torrent', privacy: 'private', implementation: 'Cardigann', definitionName: 'trackera', fields: [{ name: 'apikey', value: 'x' }] },
  { id: 2, name: 'Tracker B', enable: false, protocol: 'torrent', privacy: 'semiPrivate' },
  { id: 3, name: 'Public C', enable: true, protocol: 'torrent', privacy: 'public' },
  { id: 4, name: 'News D', enable: true, protocol: 'usenet', privacy: 'somethingNew' },
];

describe('Prowlarr client', () => {
  it.each([['a page instead of a version', '<html>'], ['an oversized string', '1.'.repeat(100)]])('gives no version for %s', async (_n, version) => {
    const f = fakeFetch({ 'GET /api/v1/system/status': { version } });
    expect(await createProwlarrClient(CFG, f.fetch).version()).toBeNull();
  });

  it('reads the version with the key in a header, never in the URL', async () => {
    const f = fakeFetch({ 'GET /api/v1/system/status': { appName: 'Prowlarr', version: '1.30.2.4939' } });
    expect(await createProwlarrClient(CFG, f.fetch).version()).toBe('1.30.2.4939');
    expect(f.calls[0]!.headers.get('x-api-key')).toBe('PROWLARR-KEY');
    expect(f.calls[0]!.url).not.toContain('PROWLARR-KEY');
  });

  it('lists the indexers with their privacy, and nothing of their settings', async () => {
    const f = fakeFetch({ 'GET /api/v1/indexer': INDEXERS });
    const list = await createProwlarrClient(CFG, f.fetch).listIndexers();
    expect(list).toEqual([
      { id: 1, name: 'Tracker A', enabled: true, protocol: 'torrent', privacy: 'private' },
      { id: 2, name: 'Tracker B', enabled: false, protocol: 'torrent', privacy: 'semiPrivate' },
      { id: 3, name: 'Public C', enabled: true, protocol: 'torrent', privacy: 'public' },
      { id: 4, name: 'News D', enabled: true, protocol: 'usenet', privacy: 'unknown' },
    ]);
  });

  it('skips an indexer it cannot read and keeps the others', async () => {
    const f = fakeFetch({ 'GET /api/v1/indexer': [{ name: 'no id' }, INDEXERS[0]] });
    expect((await createProwlarrClient(CFG, f.fetch).listIndexers()).map((i) => i.id)).toEqual([1]);
  });

  it('refuses a list that is not one', async () => {
    const f = fakeFetch({ 'GET /api/v1/indexer': { message: 'nope' } });
    await expect(createProwlarrClient(CFG, f.fetch).listIndexers()).rejects.toMatchObject({ kind: 'http' });
  });

  it('reports a refused key without quoting it', async () => {
    const f = fakeFetch({ 'GET /api/v1/system/status': () => json({}, 401) });
    const err = await createProwlarrClient(CFG, f.fetch).version().catch((e) => e);
    expect(err).toMatchObject({ kind: 'unauthorized' });
    expect(err.message).not.toContain('PROWLARR-KEY');
  });

  it('only sends GET', async () => {
    const f = fakeFetch({ 'GET /api/v1/system/status': { version: '1' }, 'GET /api/v1/indexer': [] });
    const client = createProwlarrClient(CFG, f.fetch);
    await client.version();
    await client.listIndexers();
    expect(f.calls.every((c) => c.method === 'GET')).toBe(true);
  });
});
