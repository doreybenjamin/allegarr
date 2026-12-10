import { mkdirSync, readdirSync } from 'node:fs';

/** The demo seed writes into an empty directory only: a real data directory must never receive fictional titles. */
export function ensureEmptyDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
  if (readdirSync(dir).length > 0) throw new Error(`Folder ${dir} is not empty: choose an empty folder for the demo.`);
}
