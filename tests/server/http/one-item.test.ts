import { describe, expect, it } from 'vitest';
import { call, loginCookie, makeApp } from './helpers.js';

// Every replacement, forced import and abandon is a choice on one single item: no route may act on several at once.
const ACTIONS = /candidates|replacements/;
const BULK = /(^|[/:_-])(all|batch|bulk|many|tous|toutes)([/_-]|$)/i;

describe('one item per action', () => {
  it('lists exactly three actions on candidates and replacements, each taking one id in the path', async () => {
    const { app } = await makeApp();
    const writes = app.routes.filter((r) => r.path.startsWith('/api') && r.method !== 'GET' && r.method !== 'ALL' && ACTIONS.test(r.path));
    expect(writes.map((r) => `${r.method} ${r.path}`).sort()).toEqual([
      'POST /api/candidates/:id/replace',
      'POST /api/replacements/:id/abandon',
      'POST /api/replacements/:id/force',
    ]);
    for (const r of writes) expect(r.path.match(/:\w+/g), r.path).toEqual([':id']);
  });

  it('has no route path in a bulk form', async () => {
    const { app } = await makeApp();
    for (const r of app.routes.filter((x) => x.path.startsWith('/api'))) expect(BULK.test(r.path), `${r.method} ${r.path}`).toBe(false);
  });

  it.each([
    ['POST', '/api/candidates/1/replace'],
    ['POST', '/api/replacements/1/force'],
    ['POST', '/api/replacements/1/abandon'],
  ])('%s %s refuses a list in the body and a list in the path', async (method, path) => {
    const { app } = await makeApp();
    const cookie = await loginCookie(app);
    for (const body of [[1, 2], { ids: [1, 2] }, { candidateIds: [1] }, { replacementIds: [1] }, { id: [1, 2] }]) {
      const res = await call(app, method, path, { cookie, body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    if (path.endsWith('/replace')) {
      const listed = await call(app, method, path, { cookie, body: { expected: [{ releaseTitle: 'a', sizeBytes: 1 }, { releaseTitle: 'b', sizeBytes: 2 }] } });
      expect(listed.status).toBe(400);
      const one = await call(app, method, path, { cookie, body: { expected: { releaseTitle: 'a', sizeBytes: 1 } } });
      expect(one.status).toBe(404);
    }
    for (const many of ['1,2', '1;2', '[1,2]', 'all']) {
      const res = await call(app, method, path.replace('/1/', `/${encodeURIComponent(many)}/`), { cookie });
      expect(res.status, many).toBe(404);
    }
  });

  it('removes one library title at a time, never a list or all', async () => {
    const { app } = await makeApp();
    const writes = app.routes.filter((r) => r.path.startsWith('/api/library-cleanup') && r.method !== 'GET' && r.method !== 'ALL');
    expect(writes.map((r) => `${r.method} ${r.path}`)).toEqual(['POST /api/library-cleanup/:id/remove']);
    const cookie = await loginCookie(app);
    for (const body of [[1, 2], { ids: [1, 2] }, { deleteFiles: false, addImportExclusion: false, ids: [1] }]) {
      expect((await call(app, 'POST', '/api/library-cleanup/radarr:movie:1/remove', { cookie, body })).status).toBe(400);
    }
    for (const many of ['all', 'radarr:movie:1,2', '1;2']) {
      expect((await call(app, 'POST', `/api/library-cleanup/${encodeURIComponent(many)}/remove`, { cookie, body: { deleteFiles: false, addImportExclusion: false } })).status).toBe(404);
    }
  });
});
