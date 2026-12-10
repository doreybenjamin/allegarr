import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { upsertInstance } from '../../src/server/arr/instances.js';
import { bindEnvCredentials, parseEnvCredentials } from '../../src/server/env-credentials.js';
import { listInstances } from '../../src/server/arr/instances.js';
import { openDb } from '../../src/server/db/index.js';

const key = randomBytes(32);

describe('environment credentials', () => {
  it('reads a complete pair and ignores empty values', () => {
    const parsed = parseEnvCredentials({
      ALLEGARR_RADARR_URL: ' http://radarr:7878/ ',
      ALLEGARR_RADARR_API_KEY: 'abc123',
      ALLEGARR_TMDB_API_KEY: 'tmdb-key',
      ALLEGARR_SONARR_URL: '',
      ALLEGARR_SONARR_API_KEY: '',
    });
    expect(parsed.arr.radarr).toEqual({ baseUrl: 'http://radarr:7878', apiKey: 'abc123' });
    expect(parsed.arr.sonarr).toBeUndefined();
    expect(parsed.integrations.tmdb).toEqual({ baseUrl: 'https://api.themoviedb.org', username: '', secret: 'tmdb-key' });
  });

  it('refuses a half pair without echoing the secret', () => {
    expect(() => parseEnvCredentials({ ALLEGARR_RADARR_URL: 'http://radarr:7878', ALLEGARR_RADARR_API_KEY: '' })).toThrow(/ALLEGARR_RADARR_URL and ALLEGARR_RADARR_API_KEY/);
    try {
      parseEnvCredentials({ ALLEGARR_PLEX_TOKEN: 'super-secret-token' });
    } catch (e) {
      expect((e as Error).message).not.toContain('super-secret-token');
    }
  });

  it('shows the environment connection instead of the saved one, and refuses a change', async () => {
    const db = openDb(':memory:');
    upsertInstance(db, key, { service: 'radarr', baseUrl: 'http://saved:7878', apiKey: 'saved-key' });
    bindEnvCredentials(db, parseEnvCredentials({ ALLEGARR_RADARR_URL: 'http://from-env:7878', ALLEGARR_RADARR_API_KEY: 'env-key' }));
    const listed = listInstances(db);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ baseUrl: 'http://from-env:7878', definedByEnv: true, hasApiKey: true });
    expect(JSON.stringify(listed)).not.toContain('env-key');
    expect(JSON.stringify(listed)).not.toContain('saved-key');
    expect(() => upsertInstance(db, key, { service: 'radarr', baseUrl: 'http://other:7878', apiKey: 'new' })).toThrow(/defined by the environment/);
    expect(listInstances(db)[0]?.baseUrl).toBe('http://from-env:7878');
  });
});
