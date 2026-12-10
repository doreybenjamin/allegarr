import { hash, verify } from '@node-rs/argon2';

export const MIN_PASSWORD_LENGTH = 12;
// Bounds the argon2 work an unauthenticated request can trigger.
export const MAX_PASSWORD_LENGTH = 1024;

// argon2id (the library default, checked by a test), 19 MiB, 2 iterations, parallelism 1 (OWASP minimum).
const ARGON2 = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export class PasswordPolicyError extends Error {}

export function assertPasswordPolicy(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) throw new PasswordPolicyError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  if (password.length > MAX_PASSWORD_LENGTH) throw new PasswordPolicyError(`Password must be at most ${MAX_PASSWORD_LENGTH} characters`);
}

export function hashPassword(password: string): Promise<string> {
  assertPasswordPolicy(password);
  return hash(password, ARGON2);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  if (password.length > MAX_PASSWORD_LENGTH) return false;
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | undefined;
/** Verifies against a throwaway hash, so an unknown user costs the same as a wrong password. */
export async function verifyDummy(password: string): Promise<false> {
  dummyHash ??= hash('allegarr-dummy-password', ARGON2);
  await verifyPassword(await dummyHash, password);
  return false;
}
