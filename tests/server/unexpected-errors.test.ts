import { afterEach, describe, expect, it, vi } from 'vitest';
import { startTicks } from '../../src/server/ticks.js';
import { call, loginCookie, makeApp } from './http/helpers.js';

afterEach(() => vi.restoreAllMocks());

describe('unexpected errors', () => {
  it('answers a generic 500 and logs the route pattern and the class of the error, never its message', async () => {
    const { app, db } = await makeApp();
    const cookie = await loginCookie(app);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.close();
    const res = await call(app, 'PATCH', '/api/settings', { cookie, body: { batchSize: 10 } });
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe('INTERNAL');
    expect(logged).toHaveBeenCalledTimes(1);
    const line = String(logged.mock.calls[0]![0]);
    expect(line).toContain('PATCH /api/settings');
    expect(line).not.toMatch(/database connection is not open/i);
  });

  it('does not log expected failures as unexpected', async () => {
    const { app } = await makeApp();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await call(app, 'POST', '/api/auth/login', { body: { username: 'admin' } });
    expect(res.status).toBe(400);
    expect(logged).not.toHaveBeenCalled();
  });

  it('logs a failing background job by the class of its error only, and keeps running', async () => {
    vi.useFakeTimers();
    const lines: string[] = [];
    const ticks = startTicks([async () => Promise.reject(new TypeError('secret detail'))], 100, (line) => lines.push(line));
    await vi.advanceTimersByTimeAsync(250);
    await ticks.stop();
    vi.useRealTimers();
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines[0]).toBe('Background job failed: TypeError');
    expect(lines.join('\n')).not.toContain('secret detail');
  });
});
