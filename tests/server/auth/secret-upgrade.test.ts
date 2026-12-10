import { describe, expect, it } from 'vitest';
import { readInstanceCredentials } from '../../../src/server/arr/instances.js';
import { bindLegacySecrets } from '../../../src/server/auth/secret-upgrade.js';
import { openDb, type Db } from '../../../src/server/db/index.js';
import { readIntegration } from '../../../src/server/integrations/store.js';
import { KEY, legacyBlob } from './helpers.js';

const addInstance = (db: Db, blob: string, baseUrl = 'http://radarr:7878') =>
  db.prepare("INSERT INTO arr_instances (service, base_url, encrypted_api_key, enabled, updated_at) VALUES ('radarr', ?, ?, 1, 'x')").run(baseUrl, blob);
const addIntegration = (db: Db, blob: string) =>
  db.prepare("INSERT INTO integrations (service, base_url, username, encrypted_secret, enabled, updated_at) VALUES ('prowlarr', 'http://prowlarr:9696', NULL, ?, 1, 'x')").run(blob);
const blobs = (db: Db) => ({
  arr: (db.prepare('SELECT encrypted_api_key AS b FROM arr_instances').get() as { b: string }).b,
  integration: (db.prepare('SELECT encrypted_secret AS b FROM integrations').get() as { b: string }).b,
});

describe('binding the secrets saved before they were bound to their place', () => {
  it('re-encrypts each one for its own row and address, once', () => {
    const db = openDb(':memory:');
    addInstance(db, legacyBlob('RADARR-KEY', KEY));
    addIntegration(db, legacyBlob('PROWLARR-KEY', KEY));
    expect(bindLegacySecrets(db, KEY)).toEqual({ bound: 2, unreadable: 0 });
    expect(blobs(db).arr).toMatch(/^v2:/);
    expect(blobs(db).integration).toMatch(/^v2:/);
    expect(readInstanceCredentials(db, KEY, 'radarr')).toEqual({ url: 'http://radarr:7878', apiKey: 'RADARR-KEY' });
    expect(readIntegration(db, KEY, 'prowlarr')?.secret).toBe('PROWLARR-KEY');
    expect(bindLegacySecrets(db, KEY)).toEqual({ bound: 0, unreadable: 0 });
  });

  it('binds the TOTP secret too', () => {
    const db = openDb(':memory:');
    db.prepare("INSERT INTO account (id, username, password_hash, encrypted_totp_secret, totp_enabled) VALUES (1, 'admin', 'h', ?, 1)").run(legacyBlob('JBSWY3DPEHPK3PXP', KEY));
    expect(bindLegacySecrets(db, KEY)).toEqual({ bound: 1, unreadable: 0 });
    expect((db.prepare('SELECT encrypted_totp_secret AS b FROM account').get() as { b: string }).b).toMatch(/^v2:/);
  });

  it('leaves a blob it cannot read (the key changed) as it is: the user types the secret again, as before', () => {
    const db = openDb(':memory:');
    addInstance(db, legacyBlob('RADARR-KEY', Buffer.alloc(32, 9)));
    expect(bindLegacySecrets(db, KEY)).toEqual({ bound: 0, unreadable: 1 });
    expect(() => readInstanceCredentials(db, KEY, 'radarr')).toThrow(expect.objectContaining({ code: 'DECRYPT_FAILED' }));
  });

  it('once bound, a key never decrypts for an address changed directly in the database', () => {
    const db = openDb(':memory:');
    addInstance(db, legacyBlob('RADARR-KEY', KEY));
    bindLegacySecrets(db, KEY);
    db.prepare("UPDATE arr_instances SET base_url = 'http://evil.example'").run();
    expect(() => readInstanceCredentials(db, KEY, 'radarr')).toThrow(expect.objectContaining({ code: 'DECRYPT_FAILED' }));
  });
});
