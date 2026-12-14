import { describe, expect, it } from 'vitest';
import { createRadarrConnector } from '../../../src/server/arr/radarr.js';
import { openDb } from '../../../src/server/db/index.js';
import { beginLibraryRemove, endLibraryRemove } from '../../../src/server/library/remove-lock.js';
import { removeLibraryTitle } from '../../../src/server/library/cleanup-remove.js';
import { createSonarrConnector } from '../../../src/server/arr/sonarr.js';
import { KEY as TITLE_KEY, harness, ok } from '../replacer-harness.js';

const KEY = Buffer.alloc(32, 1);
const movie = { title: 'Colony', hasFile: true, id: 1, tmdbId: 10 };

describe('removeLibraryTitle', () => {
  it('does not DELETE if a replacement starts during the Arr re-read', async () => {
    const db = openDb(':memory:');
    db.prepare("INSERT INTO titles (key, service, ref, title, size_bytes, tmdb_id) VALUES ('radarr:movie:1', 'radarr', ?, 'Colony (2026)', 10, 10)").run(
      JSON.stringify({ kind: 'movie', movieId: 1 }),
    );
    let releaseGet!: () => void;
    const getHold = new Promise<void>((resolve) => {
      releaseGet = resolve;
    });
    let markGet!: () => void;
    const gotGet = new Promise<void>((resolve) => {
      markGet = resolve;
    });
    const deleted: string[] = [];
    const fetchImpl = (async (input: string, init: RequestInit = {}) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/v3/movie/1' && (init.method ?? 'GET') === 'GET') {
        markGet();
        await getHold;
        return new Response(JSON.stringify(movie));
      }
      if (url.pathname === '/api/v3/movie/1' && init.method === 'DELETE') {
        deleted.push(url.search);
        return new Response('{}');
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;
    const connector = createRadarrConnector({ url: 'http://radarr:7878', apiKey: 'k' }, fetchImpl);
    const pending = removeLibraryTitle(db, KEY, 'radarr:movie:1', { title: 'Colony (2026)', deleteFiles: true, addImportExclusion: false }, {
      connectors: () => [connector],
    });
    await gotGet;
    db.prepare("INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES ('radarr:movie:1', 'radarr', '{}', 'downloading', 'x', 'x')").run();
    releaseGet();
    await expect(pending).rejects.toMatchObject({ code: 'REPLACEMENT_RUNNING' });
    expect(deleted).toEqual([]);
  });
});

describe('removeLibraryTitle identity', () => {
  const answering = (body: unknown) => {
    const deleted: string[] = [];
    const fetchImpl = (async (input: string, init: RequestInit = {}) => {
      if (init.method === 'DELETE') deleted.push(new URL(String(input)).pathname);
      return new Response(JSON.stringify(body));
    }) as unknown as typeof fetch;
    return { fetchImpl, deleted };
  };
  const stored = (service: 'radarr' | 'sonarr', id: string, ref: object, ids: { tmdb?: number; tvdb?: number }) => {
    const db = openDb(':memory:');
    db.prepare('INSERT INTO titles (key, service, ref, title, size_bytes, tmdb_id, tvdb_id) VALUES (?, ?, ?, ?, 10, ?, ?)').run(
      id, service, JSON.stringify(ref), 'Colony (2026)', ids.tmdb ?? null, ids.tvdb ?? null,
    );
    return db;
  };
  const options = { title: 'Colony (2026)', deleteFiles: true, addImportExclusion: false };

  it.each([
    ['another film now has the id', { id: 1, tmdbId: 99 }, { tmdb: 10 }],
    ['no identifier was stored', { id: 1, tmdbId: 10 }, {}],
  ])('does not DELETE a film when %s', async (_name, answer, ids) => {
    const db = stored('radarr', 'radarr:movie:1', { kind: 'movie', movieId: 1 }, ids);
    const { fetchImpl, deleted } = answering(answer);
    const connector = createRadarrConnector({ url: 'http://radarr:7878', apiKey: 'k' }, fetchImpl);
    await expect(removeLibraryTitle(db, KEY, 'radarr:movie:1', options, { connectors: () => [connector] })).rejects.toMatchObject({ code: 'NOT_READY' });
    expect(deleted).toEqual([]);
  });

  it.each([
    ['another series now has the id', { id: 1, tvdbId: 99 }, false],
    ['the series is the same', { id: 1, tvdbId: 20 }, true],
  ])('compares the TVDB id of a series: %s', async (_name, answer, removed) => {
    const db = stored('sonarr', 'sonarr:season:1:1', { kind: 'season', seriesId: 1, seasonNumber: 1 }, { tvdb: 20 });
    const { fetchImpl, deleted } = answering(answer);
    const connector = createSonarrConnector({ url: 'http://sonarr:8989', apiKey: 'k' }, fetchImpl);
    const pending = removeLibraryTitle(db, KEY, 'sonarr:series:1', options, { connectors: () => [connector] });
    if (removed) await pending;
    else await expect(pending).rejects.toMatchObject({ code: 'NOT_READY' });
    expect(deleted).toEqual(removed ? ['/api/v3/series/1'] : []);
  });

  it('does not DELETE when the list shown named another title', async () => {
    const db = stored('radarr', 'radarr:movie:1', { kind: 'movie', movieId: 1 }, { tmdb: 10 });
    const { fetchImpl, deleted } = answering({ id: 1, tmdbId: 10 });
    const connector = createRadarrConnector({ url: 'http://radarr:7878', apiKey: 'k' }, fetchImpl);
    const pending = removeLibraryTitle(db, KEY, 'radarr:movie:1', { ...options, title: 'Old title (1999)' }, { connectors: () => [connector] });
    await expect(pending).rejects.toMatchObject({ code: 'NOT_READY' });
    expect(deleted).toEqual([]);
  });
});

describe('library remove lock', () => {
  it('refuses to claim a replacement while Library is removing the title', async () => {
    const h = harness();
    beginLibraryRemove({ kind: 'movie', id: TITLE_KEY, arrId: 1 });
    try {
      await expect(h.r.start(h.candidateId, ok)).rejects.toMatchObject({ code: 'ALREADY_RUNNING' });
      expect(h.fake.grab).not.toHaveBeenCalled();
      expect(h.rows()).toEqual([]);
    } finally {
      endLibraryRemove({ kind: 'movie', id: TITLE_KEY, arrId: 1 });
    }
  });
});
