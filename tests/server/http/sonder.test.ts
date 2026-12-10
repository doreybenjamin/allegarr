import { describe, expect, it } from 'vitest';
import { call, loginCookie, makeApp } from './helpers.js';

describe('Sonder routes', () => {
  it('refuses an add from another origin and an unknown field', async () => {
    const { app } = await makeApp();
    const cookie = await loginCookie(app);
    const body = { networkId: 'apple-tv', movies: { rootFolder: '/films', items: [{ tmdbId: 1, qualityProfileId: 1 }] } };
    expect((await call(app, 'POST', '/api/sonder/add', { cookie, body, headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await call(app, 'POST', '/api/sonder/add', { cookie, body: { ...body, extra: true } })).status).toBe(400);
  });

  it('says TMDB is missing without calling it', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (input: string) => {
      urls.push(String(input));
      return new Response('no', { status: 500 });
    }) as unknown as typeof fetch;
    const { app } = await makeApp({ fetchImpl });
    const cookie = await loginCookie(app);
    const state = await (await call(app, 'GET', '/api/sonder', { cookie })).json();
    expect(state.tmdb).toBe('unconfigured');
    expect(state.networks.map((n: { name: string }) => n.name)).toContain('Apple TV+');
    expect(state.totalBytes).toBe(0);
    expect(urls).toEqual([]);
    expect((await call(app, 'GET', '/api/sonder/catalog?network=nope', { cookie })).status).toBe(404);
  });

  it('retries one title: needs a session and the origin, and answers 404 for a title that is gone', async () => {
    const { app } = await makeApp();
    expect((await call(app, 'POST', '/api/sonder/items/1/retry', { body: {} })).status).toBe(401);
    const cookie = await loginCookie(app);
    expect((await call(app, 'POST', '/api/sonder/items/1/retry', { cookie, body: {}, headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await call(app, 'POST', '/api/sonder/items/1/retry', { cookie, body: { all: true } })).status).toBe(400);
    expect((await call(app, 'POST', '/api/sonder/items/all/retry', { cookie, body: {} })).status).toBe(404);
    expect((await call(app, 'POST', '/api/sonder/items/99/retry', { cookie, body: {} })).status).toBe(404);
    expect((await call(app, 'POST', '/api/sonder/items/1/follow', { body: {} })).status).toBe(401);
    expect((await call(app, 'POST', '/api/sonder/items/1/follow', { cookie, body: {}, headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await call(app, 'POST', '/api/sonder/items/1/follow', { cookie, body: { all: true } })).status).toBe(400);
    expect((await call(app, 'POST', '/api/sonder/items/all/follow', { cookie, body: {} })).status).toBe(404);
    expect((await call(app, 'POST', '/api/sonder/items/99/follow', { cookie, body: {} })).status).toBe(404);
  });

  it('serves a cover from the TMDB image host only, for a session, and refuses any other path', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (input: string) => {
      urls.push(String(input));
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } });
    }) as unknown as typeof fetch;
    const { app } = await makeApp({ fetchImpl });
    expect((await call(app, 'GET', '/api/sonder/poster?path=/abc.jpg')).status).toBe(401);
    const cookie = await loginCookie(app);
    for (const bad of ['', '/a/b.jpg', '/..%2Fx.jpg', 'https://evil.example/x.jpg', '/abc.svg', '//evil.example/x.jpg']) {
      expect((await call(app, 'GET', `/api/sonder/poster?path=${encodeURIComponent(bad)}`, { cookie })).status).toBe(400);
    }
    expect(urls).toEqual([]);
    const ok = await call(app, 'GET', '/api/sonder/poster?path=/abc_1-2.jpg', { cookie });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/jpeg');
    expect(ok.headers.get('cache-control')).toContain('private');
    expect([...new Uint8Array(await ok.arrayBuffer())]).toEqual([1, 2, 3]);
    expect(urls).toEqual(['https://image.tmdb.org/t/p/w154/abc_1-2.jpg']);
  });

  it('does not pass on something that is not an image', async () => {
    const fetchImpl = (async () => new Response('<html>', { headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch;
    const { app } = await makeApp({ fetchImpl });
    const cookie = await loginCookie(app);
    expect((await call(app, 'GET', '/api/sonder/poster?path=/abc.jpg', { cookie })).status).toBe(502);
  });

  it('removes one title from the list: needs a session and the origin, and knows only one title at a time', async () => {
    const { app } = await makeApp();
    expect((await call(app, 'DELETE', '/api/sonder/items/1')).status).toBe(401);
    const cookie = await loginCookie(app);
    expect((await call(app, 'DELETE', '/api/sonder/items/1', { cookie, headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await call(app, 'DELETE', '/api/sonder/items/all', { cookie })).status).toBe(404);
    expect((await call(app, 'DELETE', '/api/sonder/items/99', { cookie })).status).toBe(404);
  });

  it('reads and writes the tags of one title: needs a session and the origin, and refuses a body that says more', async () => {
    const { app } = await makeApp();
    expect((await call(app, 'GET', '/api/sonder/items/1/tags')).status).toBe(401);
    const cookie = await loginCookie(app);
    expect((await call(app, 'PUT', '/api/sonder/items/1/tags', { cookie, body: { tags: [] }, headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await call(app, 'PUT', '/api/sonder/items/1/tags', { cookie, body: { tags: [], all: true } })).status).toBe(400);
    expect((await call(app, 'PUT', '/api/sonder/items/all/tags', { cookie, body: { tags: [] } })).status).toBe(404);
    expect((await call(app, 'GET', '/api/sonder/items/99/tags', { cookie })).status).toBe(404);
  });

  it('changes the profile of one title: needs a session and the origin, and refuses a body that says more', async () => {
    const { app } = await makeApp();
    expect((await call(app, 'PUT', '/api/sonder/items/1/profile', { body: { qualityProfileId: 5 } })).status).toBe(401);
    const cookie = await loginCookie(app);
    expect((await call(app, 'PUT', '/api/sonder/items/1/profile', { cookie, body: { qualityProfileId: 5 }, headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await call(app, 'PUT', '/api/sonder/items/1/profile', { cookie, body: { qualityProfileId: 5, all: true } })).status).toBe(400);
    expect((await call(app, 'PUT', '/api/sonder/items/all/profile', { cookie, body: { qualityProfileId: 5 } })).status).toBe(404);
    expect((await call(app, 'PUT', '/api/sonder/items/99/profile', { cookie, body: { qualityProfileId: 5 } })).status).toBe(404);
  });

  it('opens the page of a title only with a session, and only for a known service and id', async () => {
    const { app } = await makeApp();
    expect((await call(app, 'GET', '/api/open/radarr/3')).status).toBe(401);
    const cookie = await loginCookie(app);
    expect((await call(app, 'GET', '/api/open/plex/3', { cookie })).status).toBe(404);
    expect((await call(app, 'GET', '/api/open/radarr/all', { cookie })).status).toBe(404);
    expect((await call(app, 'GET', '/api/open/radarr/3', { cookie })).status).toBe(503);
  });
});
