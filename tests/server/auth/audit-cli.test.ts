import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { audit } from '../../../src/server/auth/audit.js';
import { authenticate } from '../../../src/server/auth/login.js';
import { createSession, listSessions } from '../../../src/server/auth/sessions.js';
import { beginTotpEnrollment } from '../../../src/server/auth/totp.js';
import { readPasswordFromStream, readPasswordLine, resetPassword } from '../../../src/server/cli/reset-password.js';
import { DB_FILENAME, openDb, type Db } from '../../../src/server/db/index.js';
import { KEY, PASSWORD, T0, at, dbWithAccount, login } from './helpers.js';

const events = (db: Db) =>
  (db.prepare('SELECT event, details FROM audit_log ORDER BY id').all() as { event: string; details: string }[]).map((r) => ({
    event: r.event,
    details: JSON.parse(r.details) as Record<string, unknown>,
  }));

describe('audit', () => {
  it('stores the event, an ISO timestamp and JSON details', () => {
    const db = openDb(':memory:');
    audit(db, 'login_success', { ip: '203.0.113.9' }, T0);
    expect(db.prepare('SELECT at, event, details FROM audit_log').get()).toEqual({
      at: T0.toISOString(),
      event: 'login_success',
      details: '{"ip":"203.0.113.9"}',
    });
  });

  it('writes login, lock and account events without secrets', async () => {
    const db = openDb(':memory:');
    const { createAccount } = await import('../../../src/server/auth/setup.js');
    await createAccount(db, { username: 'admin', password: PASSWORD });
    const e = await beginTotpEnrollment(db, KEY);
    const wrong = 'hunter2-wrong-password';
    for (let i = 0; i < 5; i++) await authenticate(db, KEY, login('654321', { password: wrong, now: at(T0, i * 20) }));
    // Password right but the code is wrong and 2FA is not yet enabled: plain success.
    await authenticate(db, KEY, login(undefined, { now: at(T0, 2000) }));

    const log = events(db);
    const names = log.map((l) => l.event);
    expect(names).toContain('account_created');
    expect(names).toContain('login_failure');
    expect(names).toContain('login_locked');
    expect(names).toContain('login_success');

    const dump = JSON.stringify(db.prepare('SELECT * FROM audit_log').all());
    for (const secret of [PASSWORD, wrong, '654321', e.secret, ...e.recoveryCodes]) {
      expect(dump).not.toContain(secret);
    }
    expect(log.find((l) => l.event === 'login_failure')!.details).toMatchObject({ ip: '203.0.113.9' });
  });
});

describe('reset-password CLI', () => {
  it('resets the password from the CLI and closes all sessions', async () => {
    const db = await dbWithAccount();
    createSession(db, T0);
    for (let i = 0; i < 5; i++) await authenticate(db, KEY, login(undefined, { password: 'wrong password!!', now: at(T0, i * 20) }));
    expect(db.prepare('SELECT COUNT(*) AS n FROM login_attempts').get()).not.toEqual({ n: 0 });

    await resetPassword(db, 'a brand new passphrase', at(T0, 100));

    expect(listSessions(db)).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM login_attempts').get()).toEqual({ n: 0 });
    expect(await authenticate(db, KEY, login(undefined, { now: at(T0, 101) }))).toEqual({ ok: false });
    expect(await authenticate(db, KEY, login(undefined, { password: 'a brand new passphrase', now: at(T0, 140) }))).toEqual({ ok: true });
    expect(events(db).map((e) => e.event)).toContain('password_reset');
  });

  it('does not disable TOTP', async () => {
    const db = await dbWithAccount();
    db.prepare('UPDATE account SET totp_enabled = 1, encrypted_totp_secret = ? WHERE id = 1').run('blob');
    await resetPassword(db, 'a brand new passphrase', T0);
    expect(db.prepare('SELECT totp_enabled FROM account').get()).toEqual({ totp_enabled: 1 });
  });

  it('turns two-factor authentication off when asked, so a lost device or a taken-over setup can be recovered', async () => {
    const db = await dbWithAccount();
    db.prepare("UPDATE account SET totp_enabled = 1, encrypted_totp_secret = 'blob', recovery_codes = '[]', totp_last_step = 3 WHERE id = 1").run();
    await resetPassword(db, 'a brand new passphrase', T0, { disableTotp: true });
    expect(db.prepare('SELECT totp_enabled, encrypted_totp_secret, recovery_codes, totp_last_step FROM account').get()).toEqual({
      totp_enabled: 0,
      encrypted_totp_secret: null,
      recovery_codes: null,
      totp_last_step: null,
    });
    expect(await authenticate(db, KEY, login(undefined, { password: 'a brand new passphrase', now: at(T0, 1) }))).toEqual({ ok: true });
    expect(events(db).find((e) => e.event === 'password_reset')?.details).toEqual({ totpDisabled: 1 });
  });

  it('refuses short passwords and a missing account', async () => {
    const db = await dbWithAccount();
    await expect(resetPassword(db, 'short', T0)).rejects.toThrow(/at least 12/);
    await expect(resetPassword(openDb(':memory:'), 'a brand new passphrase', T0)).rejects.toThrow(/no account/i);
  });

  it('reads the password from stdin, stripping only the trailing newline', async () => {
    expect(await readPasswordFromStream(Readable.from(['a brand new ', 'passphrase\r\n']))).toBe('a brand new passphrase');
    expect(await readPasswordFromStream(Readable.from([' spaced pass phrase \n']))).toBe(' spaced pass phrase ');
  });

  it('does not split multibyte characters across chunks', async () => {
    const bytes = Buffer.from('mot de passe é€ 🔑 long\n');
    const cut = bytes.indexOf(0xc3) + 1; // inside the two-byte "é"
    expect(await readPasswordFromStream(Readable.from([bytes.subarray(0, cut), bytes.subarray(cut)]))).toBe('mot de passe é€ 🔑 long');
  });

  it('on a terminal, finishes at the first Enter without waiting for EOF', async () => {
    // The stream never ends: only the newline can finish the read.
    const input = new PassThrough();
    const pending = readPasswordLine(input);
    input.write('first line pass');
    input.write('phrase\nsecond line');
    expect(await pending).toBe('first line passphrase');
    input.destroy();
  });

  it('returns an empty string when the input ends without a line', async () => {
    expect(await readPasswordLine(Readable.from([]))).toBe('');
  });

  it('uses the shared database filename', () => {
    expect(DB_FILENAME).toBe('allegarr.db');
  });
});
