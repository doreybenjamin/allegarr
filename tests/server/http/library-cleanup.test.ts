import { describe, expect, it } from 'vitest';
import { upsertInstance } from '../../../src/server/arr/instances.js';
import { upsertIntegration } from '../../../src/server/integrations/store.js';
import { updateSettings } from '../../../src/server/settings.js';
import { saveTokens } from '../../../src/server/trakt/store.js';
import { call, KEY, loginCookie, makeApp } from './helpers.js';

const movie = { title: 'Colony', hasFile: true, id: 1, tmdbId: 10 };
const tautulli = (body: { response: { result: string; data: unknown } }) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

function arrAndTautulli() {
  const deleted: string[] = [];
  const fetchImpl = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/v2' && url.searchParams.get('cmd') === 'get_users') {
      return tautulli({
        response: {
          result: 'success',
          data: [
            { user_id: 1, username: 'Ada', is_active: 1, keep_history: 1 },
            { user_id: 2, username: 'Bob', is_active: 1, keep_history: 1 },
          ],
        },
      });
    }
    if (url.pathname === '/api/v2' && url.searchParams.get('cmd') === 'get_history') {
      return tautulli({
        response: {
          result: 'success',
          data: {
            data: [
              { user_id: 1, media_type: 'movie', percent_complete: 90, rating_key: '1', Guid: [{ id: 'tmdb://10' }] },
              { user_id: 2, media_type: 'movie', percent_complete: 91, rating_key: '1', Guid: [{ id: 'tmdb://10' }] },
            ],
          },
        },
      });
    }
    if (url.pathname === '/api/v3/movie/1' && (init.method ?? 'GET') === 'GET') return new Response(JSON.stringify(movie));
    if (url.pathname === '/api/v3/movie/1' && init.method === 'DELETE') {
      deleted.push(url.search);
      return new Response('{}');
    }
    if (url.pathname === '/api/v3/system/status') return new Response(JSON.stringify({ version: '5' }));
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl, deleted };
}

async function signedIn(fetchImpl: typeof fetch) {
  const { app, db } = await makeApp({ fetchImpl });
  const cookie = await loginCookie(app);
  upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
  db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes, tmdb_id) VALUES ('radarr:movie:1', 'radarr', ?, 'Colony (2026)', 10, 10)").run(
    JSON.stringify({ kind: 'movie', movieId: 1 }),
  );
  upsertIntegration(db, KEY, { service: 'tautulli', baseUrl: 'http://tautulli:8181', secret: 'TAUTULLI-KEY' });
  return { app, db, cookie };
}

describe('GET /api/library-cleanup', () => {
  it('lists a film watched by almost every retained Tautulli account', async () => {
    const { fetchImpl } = arrAndTautulli();
    const { app, cookie } = await signedIn(fetchImpl);
    const body = await (await call(app, 'GET', '/api/library-cleanup?tab=watched', { cookie })).json();
    expect(body).toMatchObject({ tab: 'watched', neededWatchers: 1, selectedUserIds: [], tautulli: { status: 'ok' } });
    expect(body.users).toEqual([
      { id: 1, name: 'Ada' },
      { id: 2, name: 'Bob' },
    ]);
    expect(body.titles).toEqual([
      expect.objectContaining({ id: 'radarr:movie:1', title: 'Colony (2026)', watchers: ['Ada', 'Bob'] }),
    ]);
  });

  it('says so when Tautulli is not connected', async () => {
    const { app, cookie } = await makeApp().then(async ({ app, db }) => ({ app, db, cookie: await loginCookie(app) }));
    expect(await (await call(app, 'GET', '/api/library-cleanup', { cookie })).json()).toMatchObject({
      tautulli: { status: 'unconfigured' },
      titles: [],
    });
  });

  it('filters by watcher count, keeps almost-all as the default, and reuses Tautulli', async () => {
    let historyCalls = 0;
    const fetchImpl = (async (input: string, init: RequestInit = {}) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/v2' && url.searchParams.get('cmd') === 'get_users') {
        return tautulli({
          response: {
            result: 'success',
            data: [
              { user_id: 1, username: 'Ada', is_active: 1, keep_history: 1 },
              { user_id: 2, username: 'Bob', is_active: 1, keep_history: 1 },
              { user_id: 3, username: 'Chloé', is_active: 1, keep_history: 1 },
            ],
          },
        });
      }
      if (url.pathname === '/api/v2' && url.searchParams.get('cmd') === 'get_history') {
        historyCalls += 1;
        return tautulli({
          response: {
            result: 'success',
            data: {
              recordsFiltered: 1,
              data: [{ user_id: 1, media_type: 'movie', percent_complete: 90, rating_key: '1', Guid: [{ id: 'tmdb://10' }] }],
            },
          },
        });
      }
      if (url.pathname === '/api/v3/system/status') return new Response(JSON.stringify({ version: '5' }));
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;
    const { app, cookie } = await signedIn(fetchImpl);
    const almostAll = await (await call(app, 'GET', '/api/library-cleanup?tab=watched', { cookie })).json();
    expect(almostAll).toMatchObject({ neededWatchers: 2, tautulli: { status: 'ok' } });
    expect(almostAll.titles).toEqual([]);
    const one = await (await call(app, 'GET', '/api/library-cleanup?tab=watched&watchers=1', { cookie })).json();
    expect(one).toMatchObject({ neededWatchers: 1 });
    expect(one.titles).toEqual([expect.objectContaining({ id: 'radarr:movie:1', watchers: ['Ada'] })]);
    expect((await call(app, 'GET', '/api/library-cleanup?tab=watched&watchers=0', { cookie })).status).toBe(400);
    await call(app, 'GET', '/api/library-cleanup?tab=watched&watchers=2', { cookie });
    expect(historyCalls).toBe(1);
  });

  it('lists a personally rated Trakt film and skips one that only has community rating and votes', async () => {
    const fetchImpl = (async (input: string) => {
      const url = new URL(String(input));
      if (url.hostname === 'api.trakt.tv' && url.pathname === '/sync/ratings/movies') {
        return new Response(
          JSON.stringify([
            {
              rating: 1,
              votes: 15420,
              movie: {
                title: 'Empire of the Sun',
                year: 1987,
                ids: { trakt: 1, slug: 'empire-of-the-sun-1987', imdb: 'tt0092965', tmdb: 10110 },
                rating: 7.7,
                votes: 15420,
              },
            },
            {
              rated_at: '2014-09-01T09:10:11.000Z',
              rating: 2,
              type: 'movie',
              movie: { title: 'Colony', year: 2026, ids: { trakt: 99, imdb: 'tt34385135', tmdb: 10 } },
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json', 'X-Pagination-Page-Count': '1' } },
        );
      }
      if (url.hostname === 'api.trakt.tv' && url.pathname === '/sync/ratings/shows') {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json', 'X-Pagination-Page-Count': '1' } });
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;
    const { app, db } = await makeApp({ fetchImpl });
    const cookie = await loginCookie(app);
    upsertInstance(db, KEY, { service: 'radarr', baseUrl: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
    db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes, tmdb_id) VALUES ('radarr:movie:1', 'radarr', ?, 'Colony (2026)', 10, 10)").run(
      JSON.stringify({ kind: 'movie', movieId: 1 }),
    );
    db.prepare(
      "INSERT INTO titles (key, service, ref, title, size_bytes, tmdb_id, imdb_id) VALUES ('radarr:movie:2', 'radarr', ?, 'Empire of the Sun (1987)', 20, 10110, 'tt0092965')",
    ).run(JSON.stringify({ kind: 'movie', movieId: 2 }));
    upsertIntegration(db, KEY, { service: 'trakt', baseUrl: 'https://api.trakt.tv', username: 'cid', secret: 'trakt-secret' });
    saveTokens(db, KEY, 'https://api.trakt.tv', { accessToken: 'tok', refreshToken: 'ref', expiresAt: '2099-01-01T00:00:00.000Z' });
    const body = await (await call(app, 'GET', '/api/library-cleanup?tab=rated', { cookie })).json();
    expect(body).toMatchObject({ tab: 'rated', trakt: { status: 'ok' } });
    expect(body.titles).toEqual([
      expect.objectContaining({ id: 'radarr:movie:1', title: 'Colony (2026)', traktRating: 2, plexRating: null }),
    ]);
  });

  it('counts only the Tautulli accounts chosen in the settings, and all of them by default', async () => {
    const fetchImpl = (async (input: string) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/v2' && url.searchParams.get('cmd') === 'get_users') {
        return tautulli({
          response: {
            result: 'success',
            data: [
              { user_id: 1, username: 'Ada', is_active: 1, keep_history: 1 },
              { user_id: 2, username: 'Bob', is_active: 1, keep_history: 1 },
              { user_id: 3, username: 'Chloé', is_active: 1, keep_history: 1 },
            ],
          },
        });
      }
      if (url.pathname === '/api/v2' && url.searchParams.get('cmd') === 'get_history') {
        return tautulli({
          response: {
            result: 'success',
            data: {
              recordsFiltered: 2,
              data: [
                { user_id: 1, media_type: 'movie', percent_complete: 90, rating_key: '1', Guid: [{ id: 'tmdb://10' }] },
                { user_id: 2, media_type: 'movie', percent_complete: 91, rating_key: '1', Guid: [{ id: 'tmdb://10' }] },
              ],
            },
          },
        });
      }
      if (url.pathname === '/api/v3/system/status') return new Response(JSON.stringify({ version: '5' }));
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;
    const { app, db, cookie } = await signedIn(fetchImpl);
    const all = await (await call(app, 'GET', '/api/library-cleanup?tab=watched', { cookie })).json();
    expect(all).toMatchObject({ neededWatchers: 2, selectedUserIds: [] });
    expect(all.titles).toEqual([expect.objectContaining({ watchers: ['Ada', 'Bob'] })]);

    updateSettings(db, { libraryWatchUserIds: [1, 3] });
    const chosen = await (await call(app, 'GET', '/api/library-cleanup?tab=watched', { cookie })).json();
    expect(chosen).toMatchObject({ neededWatchers: 1, selectedUserIds: [1, 3] });
    expect(chosen.users).toEqual([
      { id: 1, name: 'Ada' },
      { id: 2, name: 'Bob' },
      { id: 3, name: 'Chloé' },
    ]);
    expect(chosen.titles).toEqual([expect.objectContaining({ watchers: ['Ada'] })]);
  });
});

describe('POST /api/library-cleanup/:id/remove', () => {
  it('deletes one film after a re-read, files off, and journals it', async () => {
    const { fetchImpl, deleted } = arrAndTautulli();
    const { app, db, cookie } = await signedIn(fetchImpl);
    const res = await call(app, 'POST', '/api/library-cleanup/radarr:movie:1/remove', { cookie, body: { title: 'Colony (2026)', deleteFiles: false, addImportExclusion: false } });
    expect(res.status).toBe(200);
    expect(deleted).toEqual(['?deleteFiles=false&addImportExclusion=false']);
    expect(db.prepare('SELECT COUNT(*) AS n FROM titles').get()).toEqual({ n: 0 });
    const row = db.prepare("SELECT details FROM audit_log WHERE event = 'library_title_removed'").get() as { details: string };
    expect(JSON.parse(row.details)).toEqual({ title: 'Colony (2026)', service: 'radarr', kind: 'movie', deleteFiles: 0, addImportExclusion: 0 });
  });

  it('refuses a list, all, and a missing title', async () => {
    const { fetchImpl } = arrAndTautulli();
    const { app, cookie } = await signedIn(fetchImpl);
    expect((await call(app, 'POST', '/api/library-cleanup/all/remove', { cookie, body: { title: 'Colony (2026)', deleteFiles: false, addImportExclusion: false } })).status).toBe(404);
    expect((await call(app, 'POST', '/api/library-cleanup/radarr:movie:1,2/remove', { cookie, body: { title: 'Colony (2026)', deleteFiles: false, addImportExclusion: false } })).status).toBe(404);
    const listed = await call(app, 'POST', '/api/library-cleanup/radarr:movie:1/remove', { cookie, body: { ids: [1, 2], title: 'Colony (2026)', deleteFiles: false, addImportExclusion: false } });
    expect(listed.status).toBe(400);
    const gone = await call(app, 'POST', '/api/library-cleanup/radarr:movie:9/remove', { cookie, body: { title: 'Colony (2026)', deleteFiles: false, addImportExclusion: false } });
    expect(gone.status).toBe(409);
  });
});
