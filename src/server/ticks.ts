/**
 * Runs each job every `intervalMs`. A job never overlaps with itself: a tick is skipped while its previous run is
 * still going, but jobs do not wait for each other. A failing job is logged by class name only (messages may carry
 * secrets) and retried on the next tick.
 *
 * `stop` waits for the running jobs, at most `maxWaitMs` when given, and says whether it gave up. A job that ends after
 * `stop` has been called fails silently: its database may be closed by then.
 */
export function startTicks(
  jobs: Array<() => Promise<void>>,
  intervalMs: number,
  log: (line: string) => void = console.error,
): { stop(maxWaitMs?: number): Promise<{ timedOut: boolean }>; runNow(job: () => Promise<void>): void } {
  const running = new Map<() => Promise<void>, Promise<void>>();
  let stopped = false;

  const launch = (job: () => Promise<void>) => {
    if (running.has(job) || stopped) return;
    const run = (async () => {
      try {
        await job();
      } catch (e) {
        if (!stopped) {
          log(`Background job failed: ${e instanceof Error ? e.constructor.name : typeof e}`);
        }
      }
    })().finally(() => running.delete(job));
    running.set(job, run);
  };
  const tick = () => {
    for (const job of jobs) launch(job);
  };

  const timer = setInterval(tick, intervalMs);
  return {
    /** Runs a job once, now, under the same rules: never twice at once, waited for by `stop`. */
    runNow: launch,
    async stop(maxWaitMs = Infinity) {
      clearInterval(timer);
      stopped = true;
      let timeout: NodeJS.Timeout | undefined;
      const limit = new Promise<'timeout'>((resolve) => {
        if (Number.isFinite(maxWaitMs)) timeout = setTimeout(() => resolve('timeout'), maxWaitMs);
      });
      try {
        const outcome = await Promise.race([Promise.all(running.values()).then(() => 'done' as const), limit]);
        return { timedOut: outcome === 'timeout' };
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}
