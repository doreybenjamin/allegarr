import type { Db } from '../db/index.js';
import { getSettings } from '../settings.js';

/**
 * The one way to search the indexers, shared by the scan, the rescan of a title and the re-search before a grab: one search
 * in flight at a time, and the pause of the settings between two. The last search is stamped before the call and again when
 * it ends, so a slow search is followed by a full pause. The scan skips its turn; a search the user asked for waits.
 */
export class SearchGate {
  private busy = false;
  private waiters: Array<() => void> = [];

  constructor(private readonly deps: { db: Db; now: () => Date; sleep?: (ms: number) => Promise<void> }) {}

  /** Seconds left before the pause since the last search is over. */
  secondsToWait(now = this.deps.now()): number {
    const ms = this.msToWait(now);
    return ms > 0 ? Math.ceil(ms / 1000) : 0;
  }

  /** Runs `search` at once, or answers null while a search runs or the pause is not over: the scan's own pace. */
  async tryRun<T>(search: () => Promise<T>): Promise<{ value: T } | null> {
    if (this.busy || this.msToWait(this.deps.now()) > 0) return null;
    this.busy = true;
    try {
      return { value: await this.stamped(search) };
    } finally {
      this.release();
    }
  }

  /** Waits for the search in flight and for the pause, then runs `search`. */
  async run<T>(search: () => Promise<T>): Promise<T> {
    while (this.busy) await new Promise<void>((resolve) => this.waiters.push(resolve));
    this.busy = true;
    try {
      for (let wait = this.msToWait(this.deps.now()); wait > 0; wait = this.msToWait(this.deps.now())) await this.sleep(wait);
      return await this.stamped(search);
    } finally {
      this.release();
    }
  }

  private async stamped<T>(search: () => Promise<T>): Promise<T> {
    const stamp = this.deps.db.prepare('UPDATE scan_state SET last_search_at = ? WHERE id = 1');
    stamp.run(this.deps.now().toISOString());
    try {
      return await search();
    } finally {
      stamp.run(this.deps.now().toISOString());
    }
  }

  private msToWait(now: Date): number {
    const { db } = this.deps;
    const last = (db.prepare('SELECT last_search_at FROM scan_state WHERE id = 1').get() as { last_search_at: string | null }).last_search_at;
    if (!last) return 0;
    return Date.parse(last) + getSettings(db).searchPauseSeconds * 1000 - now.getTime();
  }

  private sleep(ms: number): Promise<void> {
    if (this.deps.sleep) return this.deps.sleep(ms);
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private release(): void {
    this.busy = false;
    this.waiters.shift()?.();
  }
}
