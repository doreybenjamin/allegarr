import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/server/config.js';

const key = Buffer.alloc(32, 1).toString('base64');

const validEnv: NodeJS.ProcessEnv = {
  ALLEGARR_ENCRYPTION_KEY: key,
  ALLEGARR_PUBLIC_ORIGIN: 'https://allegarr.example.com',
};

describe('loadConfig', () => {
  it('reads the key file path, and treats an empty value as unset', () => {
    expect(loadConfig({ ...validEnv, ALLEGARR_ENCRYPTION_KEY_FILE: '/data/allegarr.key' }).encryptionKeyFile).toBe('/data/allegarr.key');
    expect(loadConfig({ ...validEnv, ALLEGARR_ENCRYPTION_KEY_FILE: '' }).encryptionKeyFile).toBeNull();
    expect(loadConfig(validEnv).encryptionKeyFile).toBeNull();
  });

  it('loads a valid environment with defaults', () => {
    const c = loadConfig(validEnv);
    expect(c.dataDir).toBe('/config');
    expect(c.port).toBe(8080);
    expect(c.encryptionKey).toHaveLength(32);
    expect(c.trustedProxies).toEqual([]);
    expect(c).not.toHaveProperty('radarr');
    expect(c).not.toHaveProperty('sonarr');
  });

  it('reads the time zone from TZ and defaults to the process zone', () => {
    expect(loadConfig({ ...validEnv, TZ: 'Europe/Paris' }).timeZone).toBe('Europe/Paris');
    expect(loadConfig({ ...validEnv, TZ: '' }).timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(loadConfig(validEnv).timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('refuses an unknown time zone without echoing it', () => {
    expect(() => loadConfig({ ...validEnv, TZ: 'Mars/Olympus' })).toThrow(/TZ must be a valid IANA time zone/);
    try {
      loadConfig({ ...validEnv, TZ: 'Mars/Olympus' });
    } catch (e) {
      expect((e as Error).message).not.toContain('Olympus');
    }
  });

  it('parses trusted proxies, port and data dir', () => {
    const c = loadConfig({
      ...validEnv,
      ALLEGARR_TRUSTED_PROXIES: '10.0.0.0/8, 172.16.0.0/12',
      PORT: '3000',
      DATA_DIR: '/data',
    });
    expect(c.trustedProxies).toEqual(['10.0.0.0/8', '172.16.0.0/12']);
    expect(c.port).toBe(3000);
    expect(c.dataDir).toBe('/data');
  });

  it('defaults HOST to 0.0.0.0, reads it, and treats empty as unset', () => {
    expect(loadConfig(validEnv).host).toBe('0.0.0.0');
    expect(loadConfig({ ...validEnv, HOST: '127.0.0.1' }).host).toBe('127.0.0.1');
    expect(loadConfig({ ...validEnv, HOST: '' }).host).toBe('0.0.0.0');
  });

  it('reads the optional registry token, and treats empty as unset', () => {
    expect(loadConfig(validEnv).registryToken).toBeNull();
    expect(loadConfig({ ...validEnv, ALLEGARR_REGISTRY_TOKEN: '' }).registryToken).toBeNull();
    expect(loadConfig({ ...validEnv, ALLEGARR_REGISTRY_TOKEN: ' ghp_example ' }).registryToken).toBe('ghp_example');
  });

  it('does not require Radarr or Sonarr variables', () => {
    expect(() => loadConfig(validEnv)).not.toThrow();
  });

  it('treats empty DATA_DIR and PORT as unset', () => {
    const c = loadConfig({ ...validEnv, DATA_DIR: '', PORT: '' });
    expect(c.dataDir).toBe('/config');
    expect(c.port).toBe(8080);
  });

  it('rejects a missing origin without printing the secret key', () => {
    let message = '';
    try {
      loadConfig({ ...validEnv, ALLEGARR_PUBLIC_ORIGIN: 'x', ALLEGARR_ENCRYPTION_KEY: 'topsecret' });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/ALLEGARR_PUBLIC_ORIGIN/);
    expect(message).not.toContain('topsecret');
  });

  it('starts without an encryption key or an origin', () => {
    const c = loadConfig({});
    expect(c.encryptionKey).toBeNull();
    expect(c.publicOrigin).toBe('http://localhost:8080');
    expect(c.registryToken).toBeNull();
  });

  it('rejects an encryption key that is not 32 bytes', () => {
    expect(() => loadConfig({ ...validEnv, ALLEGARR_ENCRYPTION_KEY: 'c2hvcnQ=' })).toThrow(/ALLEGARR_ENCRYPTION_KEY/);
  });
});
