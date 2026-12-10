import { accessSync, constants, mkdirSync } from 'node:fs';

/** The user the process runs as. The image's own user where the platform has no user ids. */
const owner = () => `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`;

/**
 * Stops the start with the fix when a mounted folder belongs to someone else. The image never runs as root, so it cannot
 * change the owner itself.
 */
export function assertWritableDir(dir: string): void {
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK | constants.X_OK);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== 'EACCES' && code !== 'EPERM' && code !== 'EROFS') throw e;
    throw new Error(
      `Allegarr cannot write to ${dir}: it runs as user ${owner()}, which has no write access there. ` +
        `On the host, give the folder mounted on ${dir} to that user, then restart: sudo chown -R ${owner()} <folder>`,
    );
  }
}
