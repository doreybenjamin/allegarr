import { generateSync } from 'otplib';
import { describe, expect, it } from 'vitest';
import { decryptSecret } from '../../../src/server/auth/crypto.js';
import { authenticate } from '../../../src/server/auth/login.js';
import { issueDeviceToken } from '../../../src/server/auth/device.js';
import { changePassword, confirmPassword } from '../../../src/server/auth/setup.js';
import { beginTotpEnrollment, confirmTotpEnrollment, disableTotp } from '../../../src/server/auth/totp.js';
import { openDb, type Db } from '../../../src/server/db/index.js';
import { KEY, PASSWORD, T0, at, dbWithAccount, login } from './helpers.js';

const bad = (o: Record<string, unknown> = {}) => login(undefined, { password: 'definitely wrong', ...o });
const epoch = (d: Date) => Math.floor(d.getTime() / 1000);
const attempts = (db: Db, scope: string) =>
  db.prepare('SELECT failures FROM login_attempts WHERE scope = ?').get(scope) as { failures: number } | undefined;

async function enroll(db: Db, now = T0) {
  const e = await beginTotpEnrollment(db, KEY);
  await confirmTotpEnrollment(db, KEY, { code: generateSync({ secret: e.secret, epoch: epoch(now) }), now });
  return e;
}

describe('authenticate', () => {
  it('accepts the right credentials', async () => {
    const db = await dbWithAccount();
    expect(await authenticate(db, KEY, login())).toEqual({ ok: true });
  });

  it('returns the same result for an unknown user, a wrong password and a wrong code', async () => {
    // Fresh database each time: the lockout state depends on the count, never on the cause.
    const unknown = await authenticate(await dbWithAccount(), KEY, login(undefined, { username: 'nobody' }));
    const wrongPassword = await authenticate(await dbWithAccount(), KEY, bad());
    const db = await dbWithAccount();
    await enroll(db);
    const wrongCode = await authenticate(db, KEY, login('000000', { now: at(T0, 5) }));
    const db2 = await dbWithAccount();
    await enroll(db2);
    const noCode = await authenticate(db2, KEY, login(undefined, { now: at(T0, 5) }));
    expect(unknown).toEqual({ ok: false });
    expect([wrongPassword, wrongCode, noCode]).toEqual([unknown, unknown, unknown]);
  });

  it('still verifies a password for an unknown user', async () => {
    const db = await dbWithAccount();
    await authenticate(db, KEY, bad({ ip: '198.51.100.9' })); // warm up the native module and the dummy hash
    const start = performance.now();
    await authenticate(db, KEY, login(undefined, { username: 'nobody', ip: '198.51.100.8', now: at(T0, 100) }));
    // An early return takes microseconds; a real argon2id verification takes several milliseconds (about 4.7 ms on a fast CI runner).
    expect(performance.now() - start).toBeGreaterThan(1);
  });

  it('fails when no account exists yet, and counts it', async () => {
    const db = openDb(':memory:');
    expect(await authenticate(db, KEY, login())).toEqual({ ok: false });
    expect(attempts(db, 'ip')).toEqual({ failures: 1 });
  });

  it('refuses oversized passwords without hashing them', async () => {
    const db = await dbWithAccount();
    expect(await authenticate(db, KEY, login(undefined, { password: 'a'.repeat(5000) }))).toEqual({ ok: false });
  });
});

describe('rate limiting', () => {
  it('increases the delay before the lock, then locks for 15 minutes', async () => {
    const db = await dbWithAccount();
    const delays: (number | undefined)[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await authenticate(db, KEY, bad({ now: at(T0, i * 20) }));
      expect(r.ok).toBe(false);
      delays.push((r as { retryAfterSeconds?: number }).retryAfterSeconds);
    }
    expect(delays).toEqual([undefined, 2, 5, 15, 900]);
  });

  it('refuses attempts during a delay without verifying or extending it', async () => {
    const db = await dbWithAccount();
    await authenticate(db, KEY, bad());
    await authenticate(db, KEY, bad()); // 2nd failure: 2 s delay
    const during = await authenticate(db, KEY, login(undefined, { now: at(T0, 1) })); // correct password, still refused
    expect(during).toEqual({ ok: false, retryAfterSeconds: 1 });
    expect(attempts(db, 'account')).toEqual({ failures: 2 });
    expect(await authenticate(db, KEY, login(undefined, { now: at(T0, 2) }))).toEqual({ ok: true });
  });

  it('locks the ip after 5 failures for 15 minutes, and only slows the account down', async () => {
    const db = await dbWithAccount();
    for (let i = 0; i < 5; i++) await authenticate(db, KEY, bad({ now: at(T0, i * 20) }));
    const lockedAt = at(T0, 80);
    // Same ip: refused even with the right password, and the lock is not extended.
    expect(await authenticate(db, KEY, login(undefined, { now: at(lockedAt, 60) }))).toEqual({ ok: false, retryAfterSeconds: 840 });
    expect(await authenticate(db, KEY, login(undefined, { now: at(lockedAt, 61) }))).toEqual({ ok: false, retryAfterSeconds: 839 });
    // Another ip: the account delay is over after 15 s at most, and the right password gets in.
    expect(await authenticate(db, KEY, login(undefined, { ip: '198.51.100.77', now: at(lockedAt, 15) }))).toEqual({ ok: true });
    // Allowed on the first ip once the 15 minutes have elapsed.
    expect(await authenticate(db, KEY, login(undefined, { now: at(lockedAt, 900) }))).toEqual({ ok: true });
  });

  it('never lets failures from other addresses keep the owner out', async () => {
    const db = await dbWithAccount();
    // A stranger spreads failures over many addresses, as fast as the account delay lets them through.
    let t = 0;
    for (let i = 0; i < 20; i++) {
      const r = await authenticate(db, KEY, bad({ ip: `198.51.100.${i + 1}`, now: at(T0, t) }));
      t += (r as { retryAfterSeconds?: number }).retryAfterSeconds ?? 1;
    }
    expect(attempts(db, 'account')!.failures).toBe(20);
    // One more failure right before the owner tries: the account delay never grows past 15 s, so the owner, on their own
    // address, gets in once it is over.
    expect(await authenticate(db, KEY, bad({ ip: '198.51.100.200', now: at(T0, t) }))).toEqual({ ok: false, retryAfterSeconds: 15 });
    expect(await authenticate(db, KEY, login(undefined, { now: at(T0, t + 15) }))).toEqual({ ok: true });
  });

  it('relocks for 15 minutes on a failure right after a lock expires', async () => {
    const db = await dbWithAccount();
    for (let i = 0; i < 5; i++) await authenticate(db, KEY, bad({ now: at(T0, i * 20) }));
    expect(await authenticate(db, KEY, bad({ now: at(T0, 80 + 900) }))).toEqual({ ok: false, retryAfterSeconds: 900 });
  });

  it('ignores failures older than one hour', async () => {
    const db = await dbWithAccount();
    for (let i = 0; i < 4; i++) await authenticate(db, KEY, bad({ now: at(T0, i * 20) })); // 4 failures, last at +60 s
    // One hour and a second after the last one: this is a first failure again, not a 5th.
    expect(await authenticate(db, KEY, bad({ now: at(T0, 60 + 3601) }))).toEqual({ ok: false });
    expect(attempts(db, 'account')).toEqual({ failures: 1 });
  });

  it('never locks failures spaced more than an hour apart', async () => {
    const db = await dbWithAccount();
    for (let i = 0; i < 8; i++) expect(await authenticate(db, KEY, bad({ now: at(T0, i * 3601) }))).toEqual({ ok: false });
  });

  it('keeps escalating inside the one hour window, also right after a lock expires', async () => {
    const db = await dbWithAccount();
    for (let i = 0; i < 5; i++) await authenticate(db, KEY, bad({ now: at(T0, i * 20) })); // locked at +80 s until +980 s
    expect(await authenticate(db, KEY, bad({ now: at(T0, 981) }))).toEqual({ ok: false, retryAfterSeconds: 900 });
  });

  it('a success clears the ip and account counters', async () => {
    const db = await dbWithAccount();
    await authenticate(db, KEY, bad());
    await authenticate(db, KEY, bad({ now: at(T0, 10) }));
    expect(await authenticate(db, KEY, login(undefined, { now: at(T0, 20) }))).toEqual({ ok: true });
    expect(db.prepare('SELECT COUNT(*) AS n FROM login_attempts').get()).toEqual({ n: 0 });
  });

  it('a wrong password does not burn a valid recovery code', async () => {
    const db = await dbWithAccount();
    const { recoveryCodes } = await enroll(db);
    await authenticate(db, KEY, bad({ code: recoveryCodes[0], now: at(T0, 5) }));
    expect(await authenticate(db, KEY, login(recoveryCodes[0], { now: at(T0, 60) }))).toEqual({ ok: true });
  });

  it('parallel guesses cannot all pass the lock check', async () => {
    const db = await dbWithAccount();
    const results = await Promise.all(Array.from({ length: 8 }, () => authenticate(db, KEY, bad())));
    // Attempt 1 passes (0 s delay), attempt 2 passes and sets a 2 s delay, the other six are refused up front.
    expect(results.filter((r) => 'retryAfterSeconds' in r && r.retryAfterSeconds !== undefined && r.retryAfterSeconds > 0).length).toBeGreaterThanOrEqual(6);
    expect(attempts(db, 'account')!.failures).toBe(2);
  });
});

describe('known device', () => {
  // Strangers, one address each, until the shared delay is running at T0 + the returned number of seconds.
  async function strangers(db: Db): Promise<number> {
    let t = 0;
    for (let i = 0; i < 6; i++) {
      const r = await authenticate(db, KEY, bad({ ip: `198.51.100.${i + 1}`, now: at(T0, t) }));
      if (i < 5) t += (r as { retryAfterSeconds?: number }).retryAfterSeconds ?? 1;
    }
    return t;
  }

  it('is not held back by the delay strangers build up', async () => {
    const db = await dbWithAccount();
    const device = issueDeviceToken(db, KEY)!;
    const t = await strangers(db);
    expect(await authenticate(db, KEY, login(undefined, { now: at(T0, t + 1) }))).toEqual({ ok: false, retryAfterSeconds: 14 });
    expect(await authenticate(db, KEY, login(undefined, { now: at(T0, t + 1), device }))).toEqual({ ok: true });
    // The strangers' count stays: the owner signing in does not give them their speed back.
    expect(attempts(db, 'account')!.failures).toBe(6);
  });

  it('has its own lock after 5 failures, whatever the address', async () => {
    const db = await dbWithAccount();
    const device = issueDeviceToken(db, KEY)!;
    for (let i = 0; i < 5; i++) await authenticate(db, KEY, bad({ device, ip: `198.51.100.${i + 1}`, now: at(T0, i * 20) }));
    expect(await authenticate(db, KEY, login(undefined, { device, now: at(T0, 140) }))).toMatchObject({ ok: false, retryAfterSeconds: expect.any(Number) });
  });

  it.each([
    ['made up', async () => 'abc.def'],
    ['signed with another key', async (db: Db) => issueDeviceToken(db, Buffer.alloc(32, 1))!],
    [
      'issued before the password changed',
      async (db: Db) => {
        const device = issueDeviceToken(db, KEY)!;
        await changePassword(db, { current: PASSWORD, next: 'another long password', now: T0 });
        await changePassword(db, { current: 'another long password', next: PASSWORD, now: T0 });
        return device;
      },
    ],
  ])('is not recognised when %s', async (_name, token) => {
    const db = await dbWithAccount();
    const device = await token(db);
    const t = await strangers(db);
    expect(await authenticate(db, KEY, login(undefined, { now: at(T0, t + 1), device }))).toEqual({ ok: false, retryAfterSeconds: 14 });
  });
});

describe('TOTP', () => {
  it('encrypts the secret at rest and returns an otpauth URI and 10 recovery codes', async () => {
    const db = await dbWithAccount();
    const e = await beginTotpEnrollment(db, KEY);
    expect(e.uri).toMatch(/^otpauth:\/\/totp\/.+secret=/);
    expect(e.uri).toContain(e.secret);
    expect(e.recoveryCodes).toHaveLength(10);
    expect(new Set(e.recoveryCodes).size).toBe(10);
    const row = db.prepare('SELECT * FROM account').get() as { encrypted_totp_secret: string; recovery_codes: string; totp_enabled: number };
    expect(row.totp_enabled).toBe(0);
    expect(JSON.stringify(row)).not.toContain(e.secret);
    for (const c of e.recoveryCodes) expect(row.recovery_codes).not.toContain(c);
    expect(decryptSecret(row.encrypted_totp_secret, KEY, 'account:totp')).toBe(e.secret);
  });

  it('is not enforced until the enrollment is confirmed with a valid code', async () => {
    const db = await dbWithAccount();
    const e = await beginTotpEnrollment(db, KEY);
    expect(await authenticate(db, KEY, login())).toEqual({ ok: true });
    await expect(confirmTotpEnrollment(db, KEY, { code: '000000', now: T0 })).rejects.toThrow('Invalid code');
    await confirmTotpEnrollment(db, KEY, { code: generateSync({ secret: e.secret, epoch: epoch(T0) }), now: T0 });
    expect(await authenticate(db, KEY, login(undefined, { now: at(T0, 1) }))).toEqual({ ok: false });
  });

  it.each([
    ['the previous step', 30, true],
    ['the next step', 90, true],
    ['two steps in the future', 120, false],
    ['two steps in the past', 0, false],
  ])('window: %s', async (_name, codeAt, accepted) => {
    const db = await dbWithAccount();
    const e = await beginTotpEnrollment(db, KEY);
    // Confirm one step before T0, so a code for T0 is not a replay. T0 is on a step boundary.
    await confirmTotpEnrollment(db, KEY, { code: generateSync({ secret: e.secret, epoch: epoch(at(T0, -30)) }), now: at(T0, -30) });
    const code = generateSync({ secret: e.secret, epoch: epoch(at(T0, codeAt)) });
    const r = await authenticate(db, KEY, login(code, { now: at(T0, 60) }));
    expect(r.ok).toBe(accepted);
  });

  it('refuses reuse of the same code and of older steps', async () => {
    const db = await dbWithAccount();
    const e = await beginTotpEnrollment(db, KEY);
    const code = (s: number) => generateSync({ secret: e.secret, epoch: epoch(at(T0, s)) });
    await confirmTotpEnrollment(db, KEY, { code: code(0), now: T0 });
    expect(await authenticate(db, KEY, login(code(0), { now: at(T0, 1) }))).toEqual({ ok: false }); // confirmation code counts as used
    expect(await authenticate(db, KEY, login(code(30), { now: at(T0, 40) }))).toEqual({ ok: true });
    expect(await authenticate(db, KEY, login(code(30), { now: at(T0, 50) }))).toEqual({ ok: false }); // replay
    expect(await authenticate(db, KEY, login(code(0), { now: at(T0, 60) }))).toMatchObject({ ok: false }); // older step
  });

  it('consumes a recovery code once', async () => {
    const db = await dbWithAccount();
    const { recoveryCodes } = await enroll(db);
    expect(await authenticate(db, KEY, login(recoveryCodes[3], { now: at(T0, 5) }))).toEqual({ ok: true });
    expect(await authenticate(db, KEY, login(recoveryCodes[3], { now: at(T0, 10) }))).toEqual({ ok: false });
    // Other codes still work, tolerant of case and surrounding space.
    expect(await authenticate(db, KEY, login(` ${recoveryCodes[4]!.toUpperCase()} `, { now: at(T0, 40) }))).toEqual({ ok: true });
    const row = db.prepare('SELECT recovery_codes FROM account').get() as { recovery_codes: string };
    expect(JSON.parse(row.recovery_codes)).toHaveLength(8);
  });

  it('fails cleanly when the stored secret cannot be decrypted', async () => {
    const db = await dbWithAccount();
    await enroll(db);
    expect(await authenticate(db, Buffer.alloc(32, 1), login('123456', { now: at(T0, 5) }))).toEqual({ ok: false });
  });

  it('requires the current password and a code to disable 2FA, and clears the secret and codes', async () => {
    const db = await dbWithAccount();
    const e = await enroll(db);
    const code = (t: Date) => generateSync({ secret: e.secret, epoch: epoch(t) });
    await expect(disableTotp(db, KEY, { password: 'wrong password!!', code: code(at(T0, 60)), now: at(T0, 60) })).rejects.toThrow('Invalid credentials');
    await expect(disableTotp(db, KEY, { password: PASSWORD, code: '000000', now: at(T0, 70) })).rejects.toThrow('Invalid code');
    expect(db.prepare('SELECT totp_enabled FROM account').get()).toEqual({ totp_enabled: 1 });
    await disableTotp(db, KEY, { password: PASSWORD, code: code(at(T0, 100)), now: at(T0, 100) });
    expect(db.prepare('SELECT * FROM account').get()).toMatchObject({ totp_enabled: 0, encrypted_totp_secret: null, recovery_codes: null });
    expect(await authenticate(db, KEY, login(undefined, { now: at(T0, 105) }))).toEqual({ ok: true });
  });

  it('counts wrong codes at the disable, so a session and a password cannot try every code', async () => {
    const db = await dbWithAccount();
    await enroll(db);
    for (let i = 0; i < 5; i++) {
      await expect(disableTotp(db, KEY, { password: PASSWORD, code: '000000', now: at(T0, 60 + i * 20) })).rejects.toThrow();
    }
    // Locked: even a right code is refused for now.
    await expect(disableTotp(db, KEY, { password: PASSWORD, code: '000000', now: at(T0, 160) })).rejects.toMatchObject({ retryAfterSeconds: expect.any(Number) });
  });

  it('keeps counting wrong codes when a password-only confirmation succeeds in between', async () => {
    const db = await dbWithAccount();
    const e = await enroll(db);
    for (let i = 0; i < 5; i++) {
      await expect(disableTotp(db, KEY, { password: PASSWORD, code: '000000', now: at(T0, 60 + i * 20) })).rejects.toThrow('Invalid code');
      await confirmPassword(db, PASSWORD, at(T0, 70 + i * 20));
    }
    const now = at(T0, 180);
    const code = generateSync({ secret: e.secret, epoch: epoch(now) });
    await expect(disableTotp(db, KEY, { password: PASSWORD, code, now })).rejects.toThrow('Too many attempts');
    expect(db.prepare('SELECT totp_enabled FROM account').get()).toEqual({ totp_enabled: 1 });
  });

  it('refuses to begin enrollment when already enabled', async () => {
    const db = await dbWithAccount();
    await enroll(db);
    await expect(beginTotpEnrollment(db, KEY)).rejects.toThrow(/already/i);
  });
});
