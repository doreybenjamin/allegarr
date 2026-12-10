import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { audit } from '../auth/audit.js';
import { AuthError } from '../auth/errors.js';
import { assertPasswordPolicy, hashPassword } from '../auth/password.js';
import { revokeAllSessions } from '../auth/sessions.js';
import { getAccount } from '../auth/setup.js';
import { DB_FILENAME, openDb, type Db } from '../db/index.js';

/**
 * Sets a new password, clears the login lockouts and closes every session. Two-factor authentication stays as it is, unless
 * `disableTotp`: for a lost device, or an account someone else created first.
 */
export async function resetPassword(db: Db, newPassword: string, now: Date = new Date(), opts: { disableTotp?: boolean } = {}): Promise<void> {
  assertPasswordPolicy(newPassword);
  if (!getAccount(db)?.password_hash) throw new AuthError('No account exists yet');
  const passwordHash = await hashPassword(newPassword);
  db.transaction(() => {
    db.prepare('UPDATE account SET password_hash = ? WHERE id = 1').run(passwordHash);
    db.prepare('DELETE FROM login_attempts').run();
    revokeAllSessions(db);
    if (opts.disableTotp) {
      db.prepare('UPDATE account SET totp_enabled = 0, encrypted_totp_secret = NULL, recovery_codes = NULL, totp_last_step = NULL WHERE id = 1').run();
    }
    audit(db, 'password_reset', opts.disableTotp ? { totpDisabled: 1 } : {}, now);
  })();
}

/** Piped input: reads to EOF and strips one trailing newline. Chunks are joined as bytes so multibyte characters stay whole. */
export async function readPasswordFromStream(stream: AsyncIterable<Buffer | string>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}

/** Terminal input: reads one line, so Enter finishes. With `terminal`, nothing is echoed back. */
export async function readPasswordLine(input: NodeJS.ReadableStream, terminal = false): Promise<string> {
  const silent = new Writable({ write: (_chunk, _enc, done) => done() });
  const rl = createInterface({ input, output: terminal ? silent : undefined, terminal });
  try {
    for await (const line of rl) return line;
    return '';
  } finally {
    rl.close();
  }
}

// Usage: node dist/server/cli/reset-password.js [--disable-2fa] < the new password on stdin. Never pass it as an argument.
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== '--disable-2fa');
  if (unknown.length > 0) throw new Error('Usage: reset-password [--disable-2fa], with the new password on stdin');
  const disableTotp = args.includes('--disable-2fa');
  if (process.stdin.isTTY) process.stderr.write('New password (12 characters minimum), then Enter: ');
  const password = process.stdin.isTTY ? await readPasswordLine(process.stdin, true) : await readPasswordFromStream(process.stdin);
  if (process.stdin.isTTY) process.stderr.write('\n');
  const db = openDb(join(process.env.DATA_DIR || '/config', DB_FILENAME));
  try {
    await resetPassword(db, password, new Date(), { disableTotp });
  } finally {
    db.close();
  }
  console.log(disableTotp ? 'Password reset. All sessions are closed and two-factor authentication is off.' : 'Password reset. All sessions are closed.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : 'Password reset failed');
    process.exit(1);
  });
}
