import { afterEach, describe, expect, it, vi } from 'vitest';
import { startTicks } from '../../src/server/ticks.js';

afterEach(() => vi.useRealTimers());

const gate = () => {
  let release!: () => void;
  const promise = new Promise<void>((r) => (release = r));
  return { promise, release };
};

describe('startTicks', () => {
  it('runs each job on every interval', async () => {
    vi.useFakeTimers();
    const job = vi.fn(async () => {});
    const ticks = startTicks([job], 100);
    await vi.advanceTimersByTimeAsync(350);
    expect(job).toHaveBeenCalledTimes(3);
    await ticks.stop();
    await vi.advanceTimersByTimeAsync(500);
    expect(job).toHaveBeenCalledTimes(3);
  });

  it('does not overlap a job with itself when it is slow, but other jobs keep running', async () => {
    vi.useFakeTimers();
    const g = gate();
    const slow = vi.fn(() => g.promise);
    const fast = vi.fn(async () => {});
    const ticks = startTicks([slow, fast], 100);
    await vi.advanceTimersByTimeAsync(450);
    expect(slow).toHaveBeenCalledTimes(1);
    expect(fast).toHaveBeenCalledTimes(4);
    g.release();
    await vi.advanceTimersByTimeAsync(100);
    expect(slow).toHaveBeenCalledTimes(2);
    await ticks.stop();
  });

  it('logs a failing job by class name only and retries it on the next tick', async () => {
    vi.useFakeTimers();
    class UpstreamError extends Error {}
    const job = vi.fn(async () => {
      throw new UpstreamError('secret-api-key-123');
    });
    const log = vi.fn();
    const ticks = startTicks([job], 100, log);
    await vi.advanceTimersByTimeAsync(250);
    expect(job).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls.join('\n')).toContain('UpstreamError');
    expect(log.mock.calls.join('\n')).not.toContain('secret-api-key-123');
    await ticks.stop();
  });

  it('stop(maxWait) gives up on a job that is too slow, and its late failure is not logged', async () => {
    vi.useFakeTimers();
    const g = gate();
    const job = vi.fn(async () => {
      await g.promise;
      throw new Error('database is closed');
    });
    const log = vi.fn();
    const ticks = startTicks([job], 100, log);
    await vi.advanceTimersByTimeAsync(100);
    const stopping = ticks.stop(10_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await stopping).toEqual({ timedOut: true });
    g.release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(log).not.toHaveBeenCalled();
    expect(job).toHaveBeenCalledTimes(1);
  });

  it('stop(maxWait) returns at once when the jobs end in time', async () => {
    vi.useFakeTimers();
    const ticks = startTicks([async () => {}], 100);
    await vi.advanceTimersByTimeAsync(100);
    expect(await ticks.stop(10_000)).toEqual({ timedOut: false });
  });

  it('stop() waits for a running job', async () => {
    vi.useFakeTimers();
    const g = gate();
    const job = vi.fn(() => g.promise);
    const ticks = startTicks([job], 100);
    await vi.advanceTimersByTimeAsync(100);
    let stopped = false;
    const stopping = ticks.stop().then(() => (stopped = true));
    await vi.advanceTimersByTimeAsync(50);
    expect(stopped).toBe(false);
    g.release();
    await stopping;
    expect(stopped).toBe(true);
  });
});
