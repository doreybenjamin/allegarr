import { describe, expect, it, vi } from 'vitest';
import * as passwordModule from '../../../src/server/auth/password.js';
import { verifyPassword } from '../../../src/server/auth/password.js';
import { createSession, listSessions } from '../../../src/server/auth/sessions.js';
import { authenticate } from '../../../src/server/auth/login.js';
import { changePassword, createAccount } from '../../../src/server/auth/setup.js';
import { openDb } from '../../../src/server/db/index.js';
import { KEY, PASSWORD, T0, at, dbWithAccount, login } from './helpers.js';

const account = (db: ReturnType<typeof openDb>) =>
  db.prepare('SELECT * FROM account WHERE id = 1').get() as Record<string, string | number | null> | undefined;

describe('createAccount', () => {
  it('creates the account without any secret and audits the username only', async () => {
    const db = openDb(':memory:');
    await createAccount(db, { username: ' admin ', password: PASSWORD });
    expect(account(db)!.username).toBe('admin');
    expect(account(db)!.password_hash).toMatch(/^\$argon2id\$/);
    const events = db.prepare('SELECT event, details FROM audit_log').all();
    expect(events).toEqual([{ event: 'account_created', details: '{"username":"admin"}' }]);
  });

  it('has no setup token column any more', () => {
    const db = openDb(':memory:');
    const columns = (db.prepare('PRAGMA table_info(account)').all() as Array<{ name: string }>).map((c) => c.name);
    expect(columns).not.toContain('setup_token_hash');
  });

  it('refuses when an account exists, and writes nothing', async () => {
    const db = await dbWithAccount();
    const snapshot = () => JSON.stringify([account(db), db.prepare('SELECT * FROM audit_log').all()]);
    const before = snapshot();
    await expect(createAccount(db, { username: 'evil', password: PASSWORD })).rejects.toThrow('Account already exists');
    expect(snapshot()).toBe(before);
  });

  it('lets only one of two concurrent calls win, and the loser is refused', async () => {
    const db = openDb(':memory:');
    const results = await Promise.allSettled([
      createAccount(db, { username: 'first', password: PASSWORD }),
      createAccount(db, { username: 'second', password: PASSWORD }),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect((results[1] as PromiseRejectedResult).reason.message).toBe('Account already exists');
    expect(account(db)!.username).toBe('first');
    expect(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE event = 'account_created'").get()).toEqual({ n: 1 });
  });

  it('does not hash again while a creation is in progress, and allows a retry after a failure', async () => {
    const spy = vi.spyOn(passwordModule, 'hashPassword');
    const db = openDb(':memory:');
    const first = createAccount(db, { username: 'first', password: PASSWORD });
    await expect(createAccount(db, { username: 'second', password: PASSWORD })).rejects.toThrow('Account already exists');
    await first;
    expect(spy).toHaveBeenCalledTimes(1);

    const other = openDb(':memory:');
    spy.mockRejectedValueOnce(new Error('boom'));
    await expect(createAccount(other, { username: 'a', password: PASSWORD })).rejects.toThrow('boom');
    await createAccount(other, { username: 'a', password: PASSWORD });
    expect(account(other)!.username).toBe('a');
    spy.mockRestore();
  });

  it('checks again inside the transaction, after hashing', async () => {
    const db = openDb(':memory:');
    const real = passwordModule.hashPassword;
    const spy = vi.spyOn(passwordModule, 'hashPassword').mockImplementationOnce(async (p) => {
      // Another writer gets in while this call is hashing.
      db.prepare("INSERT INTO account (id, username, password_hash) VALUES (1, 'rival', 'x')").run();
      return real(p);
    });
    await expect(createAccount(db, { username: 'late', password: PASSWORD })).rejects.toThrow('Account already exists');
    expect(account(db)!.username).toBe('rival');
    expect(db.prepare('SELECT COUNT(*) n FROM audit_log').get()).toEqual({ n: 0 });
    spy.mockRestore();
  });

  it('refuses passwords under 12 characters or over 1024, and empty usernames', async () => {
    const db = openDb(':memory:');
    await expect(createAccount(db, { username: 'admin', password: 'x'.repeat(11) })).rejects.toThrow(/at least 12/);
    await expect(createAccount(db, { username: 'admin', password: 'x'.repeat(1025) })).rejects.toThrow(/at most 1024/);
    await expect(createAccount(db, { username: '  ', password: PASSWORD })).rejects.toThrow(/username/i);
    await createAccount(db, { username: 'admin', password: PASSWORD });
  });

  it('does not keep the plaintext password anywhere', async () => {
    const db = openDb(':memory:');
    await createAccount(db, { username: 'admin', password: PASSWORD });
    const dump = JSON.stringify(db.prepare('SELECT * FROM account').all()) + JSON.stringify(db.prepare('SELECT * FROM audit_log').all());
    expect(dump).not.toContain(PASSWORD);
  });
});

describe('changePassword', () => {
  it('requires the current password and a new one of 12+ characters', async () => {
    const db = await dbWithAccount();
    await expect(changePassword(db, { current: 'wrong password!!', next: 'another long password', now: T0 })).rejects.toThrow('Invalid credentials');
    await expect(changePassword(db, { current: PASSWORD, next: 'short', now: T0 })).rejects.toThrow(/at least 12/);
    await changePassword(db, { current: PASSWORD, next: 'another long password', now: T0 });
    expect(await verifyPassword(account(db)!.password_hash as string, 'another long password')).toBe(true);
  });

  it('closes all sessions', async () => {
    const db = await dbWithAccount();
    createSession(db, T0);
    createSession(db, T0);
    await changePassword(db, { current: PASSWORD, next: 'another long password', now: T0 });
    expect(listSessions(db)).toEqual([]);
  });

  it('counts wrong current passwords against the account lockout', async () => {
    const db = await dbWithAccount();
    for (let i = 0; i < 5; i++) {
      await expect(changePassword(db, { current: 'wrong password!!', next: 'another long password', now: at(T0, i * 20) })).rejects.toThrow();
    }
    // 5th failure at +80 s locks for 900 s; a correct password at +100 s is still refused.
    await expect(changePassword(db, { current: PASSWORD, next: 'another long password', now: at(T0, 100) })).rejects.toMatchObject({
      retryAfterSeconds: 880,
    });
  });

  it('is not blocked by failed logins from someone else', async () => {
    const db = await dbWithAccount();
    for (let i = 0; i < 5; i++) {
      await authenticate(db, KEY, login(undefined, { password: 'definitely wrong', ip: `198.51.100.${i + 1}`, now: at(T0, i * 20) }));
    }
    // The login lock is on, yet the owner, already signed in, can still prove the password.
    await expect(changePassword(db, { current: PASSWORD, next: 'another long password', now: at(T0, 100) })).resolves.toBeUndefined();
  });
});
