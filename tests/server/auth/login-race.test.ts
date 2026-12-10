import { describe, expect, it, vi } from 'vitest';

// Holds the first password verification until the test releases it, so a password change can land in between.
const gate = vi.hoisted(() => {
  let release: () => void = () => undefined;
  return {
    armed: false,
    held: new Promise<void>((resolve) => {
      release = resolve;
    }),
    release: () => release(),
  };
});

vi.mock('../../../src/server/auth/password.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/server/auth/password.js')>();
  return {
    ...real,
    verifyPassword: async (hash: string, password: string) => {
      if (gate.armed) {
        gate.armed = false;
        await gate.held;
      }
      return real.verifyPassword(hash, password);
    },
  };
});

const { authenticate } = await import('../../../src/server/auth/login.js');
const { changePassword } = await import('../../../src/server/auth/setup.js');
const { resetPassword } = await import('../../../src/server/cli/reset-password.js');
const { KEY, PASSWORD, T0, at, dbWithAccount, login } = await import('./helpers.js');

const NEXT = 'another long passphrase';

describe('a login verified while the password changes', () => {
  it('fails once the password it was checked against has been replaced', async () => {
    const db = await dbWithAccount();
    gate.armed = true;
    const pending = authenticate(db, KEY, login());
    await changePassword(db, { current: PASSWORD, next: NEXT, now: at(T0, 1) });
    gate.release();
    expect(await pending).toEqual({ ok: false });
    expect(await authenticate(db, KEY, login(undefined, { password: NEXT, now: at(T0, 60) }))).toEqual({ ok: true });
  });

  it('fails when the operator resets the password meanwhile', async () => {
    const db = await dbWithAccount();
    gate.held = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    gate.armed = true;
    const pending = authenticate(db, KEY, login());
    await resetPassword(db, NEXT, at(T0, 1));
    gate.release();
    expect(await pending).toEqual({ ok: false });
  });
});
