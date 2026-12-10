import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptLegacySecret, decryptSecret, encryptSecret } from '../../../src/server/auth/crypto.js';
import { legacyBlob } from './helpers.js';
import { hashPassword, verifyPassword } from '../../../src/server/auth/password.js';

describe('password hashing', () => {
  it('uses argon2id', async () => expect(await hashPassword('x'.repeat(12))).toMatch(/^\$argon2id\$/));

  it('uses at least 19 MiB, 2 iterations and parallelism 1', async () => {
    expect(await hashPassword('x'.repeat(12))).toMatch(/\$v=19\$m=(19\d{3}|[2-9]\d{4,}|\d{6,}),t=([2-9]|\d{2,}),p=1\$/);
  });

  it('verifies the right password and rejects the wrong one', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(await verifyPassword(hash, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(hash, 'correct horse batterz')).toBe(false);
  });

  it('returns false for a malformed hash or an oversized password instead of throwing', async () => {
    expect(await verifyPassword('not-a-hash', 'whatever')).toBe(false);
    const hash = await hashPassword('correct horse battery');
    expect(await verifyPassword(hash, 'a'.repeat(1025))).toBe(false);
  });
});

describe('secret encryption', () => {
  const key = randomBytes(32);
  const HERE = 'arr_instances:radarr:http://radarr:7878';

  it('round-trips and never stores the plaintext', () => {
    const blob = encryptSecret('JBSWY3DPEHPK3PXP', key, HERE);
    expect(blob).not.toContain('JBSWY3DPEHPK3PXP');
    expect(decryptSecret(blob, key, HERE)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('uses a fresh nonce each time', () => {
    expect(encryptSecret('same', key, HERE)).not.toBe(encryptSecret('same', key, HERE));
  });

  it('fails cleanly with a wrong key or a tampered blob', () => {
    const blob = encryptSecret('secret', key, HERE);
    expect(() => decryptSecret(blob, randomBytes(32), HERE)).toThrow('Unable to decrypt secret');
    const raw = Buffer.from(blob.slice(blob.indexOf(':') + 1), 'base64');
    raw[raw.length - 1] = raw[raw.length - 1]! ^ 1;
    expect(() => decryptSecret(`v2:${raw.toString('base64')}`, key, HERE)).toThrow('Unable to decrypt secret');
    expect(() => decryptSecret('x', key, HERE)).toThrow('Unable to decrypt secret');
  });

  it('is bound to where it was saved: another row or another address cannot read it', () => {
    const blob = encryptSecret('secret', key, HERE);
    expect(() => decryptSecret(blob, key, 'integrations:prowlarr:http://radarr:7878')).toThrow('Unable to decrypt secret');
    expect(() => decryptSecret(blob, key, 'arr_instances:radarr:http://evil.example')).toThrow('Unable to decrypt secret');
  });

  it('refuses an old, unbound blob, which only the upgrade at start-up reads', () => {
    const legacy = legacyBlob('secret', key);
    expect(() => decryptSecret(legacy, key, HERE)).toThrow('Unable to decrypt secret');
    expect(decryptLegacySecret(legacy, key)).toBe('secret');
  });

  it('rejects a key that is not 32 bytes', () => {
    expect(() => encryptSecret('s', Buffer.alloc(16), HERE)).toThrow();
  });
});
