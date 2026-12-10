import { describe, expect, it } from 'vitest';
import { createRadarrConnector } from '../../../src/server/arr/radarr.js';
import { openDb } from '../../../src/server/db/index.js';
import { beginLibraryRemove, endLibraryRemove } from '../../../src/server/library/remove-lock.js';
import { removeLibraryTitle } from '../../../src/server/library/cleanup-remove.js';
import { KEY as TITLE_KEY, harness, ok } from '../replacer-harness.js';

const KEY = Buffer.alloc(32, 1);
const movie = { title: 'Colony', hasFile: true, id: 1 };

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
    const pending = removeLibraryTitle(db, KEY, 'radarr:movie:1', { deleteFiles: true, addImportExclusion: false }, {
      connectors: () => [connector],
    });
    await gotGet;
    db.prepare("INSERT INTO replacements (title_key, service, candidate, state, created_at, updated_at) VALUES ('radarr:movie:1', 'radarr', '{}', 'downloading', 'x', 'x')").run();
    releaseGet();
    await expect(pending).rejects.toMatchObject({ code: 'REPLACEMENT_RUNNING' });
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
