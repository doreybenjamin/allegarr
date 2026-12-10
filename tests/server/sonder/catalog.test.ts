import { describe, expect, it } from 'vitest';
import { upsertIntegration } from '../../../src/server/integrations/store.js';
import { updateSettings } from '../../../src/server/settings.js';
import { readCatalog } from '../../../src/server/sonder/catalog.js';
import { KEY, dbWithAccount } from '../auth/helpers.js';

describe('readCatalog', () => {
  it('reads a network once for a few minutes, and still marks what the library holds now', async () => {
    const db = await dbWithAccount();
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    let tmdbCalls = 0;
    const fetchImpl = (async () => {
      tmdbCalls += 1;
      return Response.json({ page: 1, total_pages: 1, results: [{ id: 10, title: 'Witness', name: 'Witness', release_date: '2024-01-01', first_air_date: '2024-01-01' }] });
    }) as unknown as typeof fetch;
    const first = await readCatalog(db, KEY, 'apple-tv', fetchImpl);
    const callsAfterFirst = tmdbCalls;
    expect(first.movies[0]?.inLibrary).toBe(false);
    const at = new Date().toISOString();
    db.prepare(
      `INSERT INTO sonder_items (network_id, kind, tmdb_id, title, service, arr_id, quality_profile_id, status, created_at, updated_at)
       VALUES ('apple-tv', 'movie', 10, 'Witness', 'radarr', 1, 4, 'added', ?, ?)`,
    ).run(at, at);
    const second = await readCatalog(db, KEY, 'apple-tv', fetchImpl);
    expect(tmdbCalls).toBe(callsAfterFirst);
    expect(second.movies[0]?.inLibrary).toBe(true);
  });

  it('asks TMDB again on request, and keeps the last read when TMDB then fails', async () => {
    const db = await dbWithAccount();
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key-fresh' });
    let calls = 0;
    let down = false;
    const fetchImpl = (async () => {
      calls += 1;
      if (down) return new Response('no', { status: 500 });
      return Response.json({ page: 1, total_pages: 1, results: [{ id: 10, title: `Witness ${calls}`, name: 'S', release_date: '2024-01-01', first_air_date: '2024-01-01' }] });
    }) as unknown as typeof fetch;
    await readCatalog(db, KEY, 'apple-tv', fetchImpl);
    const first = calls;
    await readCatalog(db, KEY, 'apple-tv', fetchImpl);
    expect(calls).toBe(first);
    const again = await readCatalog(db, KEY, 'apple-tv', fetchImpl, true);
    expect(calls).toBeGreaterThan(first);
    expect(again.movies[0]?.title).not.toBe('Witness 1');
    down = true;
    expect((await readCatalog(db, KEY, 'apple-tv', fetchImpl, true)).movies[0]?.title).toBe(again.movies[0]?.title);
  });

  it('does not take a film for a series that shares its TMDB number', async () => {
    const db = await dbWithAccount();
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    db.prepare(`INSERT INTO titles (key, service, ref, title, size_bytes, tmdb_id) VALUES ('radarr:movie:1', 'radarr', '{"kind":"movie","movieId":1}', 'Un film', 100, 55)`).run();
    const fetchImpl = (async (input: string) => {
      const films = new URL(String(input)).pathname.endsWith('/movie');
      return Response.json({ page: 1, total_pages: 1, results: [{ id: 55, title: films ? 'Same movie' : 'Series', name: 'Series', release_date: '2020-01-01', first_air_date: '2020-01-01' }] });
    }) as unknown as typeof fetch;
    const catalog = await readCatalog(db, KEY, 'apple-tv', fetchImpl);
    expect(catalog.movies[0]?.inLibrary).toBe(true);
    expect(catalog.series[0]?.inLibrary).toBe(false);
  });
  it('marks a series Sonarr holds without a TMDB number by its title', async () => {
    const db = await dbWithAccount();
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    db.prepare(`INSERT INTO titles (key, service, ref, title, size_bytes) VALUES ('sonarr:1', 'sonarr', '{"kind":"series","seriesId":1}', 'Vrais voisins, faux amis', 100)`).run();
    const fetchImpl = (async (input: string) => {
      const films = new URL(String(input)).pathname.endsWith('/movie');
      return Response.json({ page: 1, total_pages: 1, results: films ? [] : [{ id: 77, name: 'Vrais voisins, faux amis', first_air_date: '2020-01-01' }] });
    }) as unknown as typeof fetch;
    expect((await readCatalog(db, KEY, 'apple-tv', fetchImpl)).series[0]?.inLibrary).toBe(true);
  });

  it('hides a title the user no longer wants offered', async () => {
    const db = await dbWithAccount();
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    db.prepare(`INSERT INTO sonder_known (kind, tmdb_id) VALUES ('series', 77)`).run();
    const fetchImpl = (async (input: string) => {
      const films = new URL(String(input)).pathname.endsWith('/movie');
      return Response.json({ page: 1, total_pages: 1, results: films ? [] : [{ id: 77, name: 'Autre nom', first_air_date: '2020-01-01' }] });
    }) as unknown as typeof fetch;
    expect((await readCatalog(db, KEY, 'apple-tv', fetchImpl)).series).toEqual([]);
  });

  it('tells a title Allegarr follows from one the library only holds', async () => {
    const db = await dbWithAccount();
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    db.prepare(`INSERT INTO titles (key, service, ref, title, size_bytes, tmdb_id) VALUES ('radarr:movie:1', 'radarr', '{"kind":"movie","movieId":1}', 'Un', 100, 10)`).run();
    const at = new Date().toISOString();
    db.prepare(`INSERT INTO sonder_items (network_id, kind, tmdb_id, title, service, arr_id, quality_profile_id, status, created_at, updated_at) VALUES ('apple-tv', 'movie', 11, 'Deux', 'radarr', 2, 4, 'added', ?, ?)`).run(at, at);
    const fetchImpl = (async (input: string) => {
      const films = new URL(String(input)).pathname.endsWith('/movie');
      return Response.json({ page: 1, total_pages: 1, results: films ? [{ id: 10, title: 'Un', release_date: '2020-01-01' }, { id: 11, title: 'Deux', release_date: '2020-01-01' }] : [] });
    }) as unknown as typeof fetch;
    const movies = (await readCatalog(db, KEY, 'apple-tv', fetchImpl)).movies;
    expect(movies.map((m) => [m.tmdbId, m.inLibrary, m.tracked])).toEqual([[11, true, true], [10, true, false]]);
  });

  it('gives a cover to an added title that had none', async () => {
    const db = await dbWithAccount();
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key' });
    const at = new Date().toISOString();
    db.prepare(
      `INSERT INTO sonder_items (network_id, kind, tmdb_id, title, service, arr_id, quality_profile_id, status, created_at, updated_at)
       VALUES ('apple-tv', 'movie', 10, 'Witness', 'radarr', 1, 4, 'added', ?, ?)`,
    ).run(at, at);
    const fetchImpl = (async () => Response.json({ page: 1, total_pages: 1, results: [{ id: 10, title: 'Witness', name: 'T', release_date: '2024-01-01', first_air_date: '2024-01-01', poster_path: '/abc.jpg', popularity: 5, vote_average: 7, vote_count: 10 }] })) as unknown as typeof fetch;
    await readCatalog(db, KEY, 'apple-tv', fetchImpl);
    expect((db.prepare('SELECT poster, votes FROM sonder_items').get() as { poster: string; votes: number })).toEqual({ poster: '/abc.jpg', votes: 10 });
  });

  it('asks TMDB again in the chosen language and leaves titles already stored from Radarr', async () => {
    const db = await dbWithAccount();
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key-lang' });
    const at = new Date().toISOString();
    db.prepare(
      `INSERT INTO sonder_items (network_id, kind, tmdb_id, title, service, arr_id, quality_profile_id, status, created_at, updated_at)
       VALUES ('apple-tv', 'movie', 10, 'From Radarr', 'radarr', 7, 4, 'added', ?, ?)`,
    ).run(at, at);
    db.prepare(`INSERT INTO titles (key, service, ref, title, size_bytes, tmdb_id) VALUES ('radarr:movie:7', 'radarr', '{"kind":"movie","movieId":7}', 'From Radarr', 1, 10)`).run();
    const languages: string[] = [];
    let calls = 0;
    const fetchImpl = (async (input: string) => {
      calls += 1;
      const url = new URL(String(input));
      languages.push(url.searchParams.get('language') ?? '');
      const title = url.searchParams.get('language') === 'fr-FR' ? 'Depuis TMDB' : 'From TMDB';
      return Response.json({ page: 1, total_pages: 1, results: [{ id: 10, title, name: title, release_date: '2024-01-01', first_air_date: '2024-01-01' }] });
    }) as unknown as typeof fetch;
    const first = await readCatalog(db, KEY, 'apple-tv', fetchImpl);
    expect(first.movies[0]?.title).toBe('From TMDB');
    const afterFirst = calls;
    updateSettings(db, { tmdbLanguage: 'fr-FR' });
    const second = await readCatalog(db, KEY, 'apple-tv', fetchImpl);
    expect(calls).toBeGreaterThan(afterFirst);
    expect(second.movies[0]?.title).toBe('Depuis TMDB');
    expect(languages).toContain('en-US');
    expect(languages).toContain('fr-FR');
    expect((db.prepare('SELECT title FROM sonder_items').get() as { title: string }).title).toBe('From Radarr');
    expect((db.prepare('SELECT title FROM titles').get() as { title: string }).title).toBe('From Radarr');
  });

  it('reads films in the chosen country, and asks again after a change', async () => {
    const db = await dbWithAccount();
    upsertIntegration(db, KEY, { service: 'tmdb', baseUrl: 'https://api.themoviedb.org', secret: 'tmdb-key-region' });
    const films: string[] = [];
    const series: (string | null)[] = [];
    const fetchImpl = (async (input: string) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/movie')) films.push(`${url.searchParams.get('watch_region')} ${url.searchParams.get('with_watch_providers')}`);
      else series.push(url.searchParams.get('watch_region'));
      return Response.json({ page: 1, total_pages: 1, results: [] });
    }) as unknown as typeof fetch;
    await readCatalog(db, KEY, 'prime-video', fetchImpl);
    updateSettings(db, { completionRegion: 'US' });
    await readCatalog(db, KEY, 'prime-video', fetchImpl);
    // Prime Video has one provider number in some countries and another elsewhere: both are asked.
    expect(films).toEqual(['FR 9|119', 'US 9|119']);
    expect(series).toEqual([null, null]);
  });
});
