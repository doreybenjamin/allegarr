import { describe, expect, it } from 'vitest';
import { PUBLIC_API_ROUTES } from '../../../src/server/http/public-routes.js';
import { makeApp, ORIGIN } from './helpers.js';

const fill = (path: string) => path.replace(':service', 'radarr').replace(':id', '1').replace(':key', 'radarr:1');

describe('route coverage', () => {
  it('declares exactly the expected public routes', () => {
    expect([...PUBLIC_API_ROUTES].sort()).toEqual(['GET /api/setup/status', 'GET /health', 'POST /api/auth/login', 'POST /api/setup']);
  });

  it('refuses every non-public API route without a session', async () => {
    const { app } = await makeApp();
    const routes = app.routes.filter((r) => r.path.startsWith('/api') && r.method !== 'ALL');
    expect(routes.length).toBeGreaterThan(28);
    for (const r of routes) {
      if (PUBLIC_API_ROUTES.includes(`${r.method} ${r.path}`)) continue;
      const res = await app.request(fill(r.path), { method: r.method, headers: { Origin: ORIGIN } });
      expect(res.status, `${r.method} ${r.path}`).toBe(401);
    }
  });

  it('has a handler for every public route (no stale exemption)', async () => {
    const { app } = await makeApp();
    const registered = new Set(app.routes.map((r) => `${r.method} ${r.path}`));
    for (const route of PUBLIC_API_ROUTES) expect(registered.has(route), route).toBe(true);
  });

  it('keeps /health outside /api', async () => {
    const { app } = await makeApp();
    expect(app.routes.some((r) => r.path === '/health' && r.method === 'GET')).toBe(true);
  });
});
