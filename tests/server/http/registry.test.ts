import { describe, expect, it } from 'vitest';
import { readRegistryToken } from '../../../src/server/secrets/registry.js';
import { KEY, call, loginCookie, makeApp } from './helpers.js';

describe('registry token', () => {
  it('stores the token encrypted, never returns it, and lets the environment win', async () => {
    const made = await makeApp();
    const cookie = await loginCookie(made.app);
    expect(await (await call(made.app, 'GET', '/api/registry', { cookie })).json()).toEqual({ configured: false, source: 'none' });

    const saved = await call(made.app, 'PUT', '/api/registry', { cookie, body: { token: 'ghp_saved' } });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ configured: true, source: 'database' });
    const again = await (await call(made.app, 'GET', '/api/registry', { cookie })).json();
    expect(JSON.stringify(again)).not.toContain('ghp_saved');
    expect(readRegistryToken(made.db, KEY, null)).toBe('ghp_saved');

    const locked = await makeApp({ registryToken: 'ghp_from_env' }, made.db);
    const lockedCookie = await loginCookie(locked.app);
    expect(await (await call(locked.app, 'GET', '/api/registry', { cookie: lockedCookie })).json()).toEqual({ configured: true, source: 'environment' });
    const refused = await call(locked.app, 'PUT', '/api/registry', { cookie: lockedCookie, body: { token: 'ghp_other' } });
    expect(refused.status).toBe(409);
    expect(JSON.stringify(await refused.json())).not.toContain('ghp_');
    expect(readRegistryToken(made.db, KEY, 'ghp_from_env')).toBe('ghp_from_env');
  });

  it('tests a token without storing it or echoing it', async () => {
    const fetchImpl = (async (input: string) => {
      const url = String(input);
      if (!url.startsWith('https://ghcr.io/token')) return new Response('no', { status: 404 });
      return Response.json({ token: 'bearer' });
    }) as unknown as typeof fetch;
    const { app } = await makeApp({ fetchImpl });
    const cookie = await loginCookie(app);
    const res = await call(app, 'POST', '/api/registry/test', { cookie, body: { token: 'ghp_try' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, error: null });
    expect(JSON.stringify(await (await call(app, 'GET', '/api/registry', { cookie })).json())).not.toContain('ghp_try');
  });
});
