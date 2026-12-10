// Reads the Radarr/Sonarr address and key from the connection saved in the application's database,
// loaded the way the application loads it (same ALLEGARR_ENCRYPTION_KEY and DATA_DIR).
// Never prints the key. RADARR_* and SONARR_* variables are not read.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readInstanceCredentials } from '../src/server/arr/instances.js';
import { loadConfig } from '../src/server/config.js';
import { DB_FILENAME, openDb } from '../src/server/db/index.js';
import { bindEnvCredentials, parseEnvCredentials } from '../src/server/env-credentials.js';
import { ensureEncryptionKey } from '../src/server/encryption-key.js';

export type ProbeService = 'radarr' | 'sonarr';

export function resolveCredentials(env: NodeJS.ProcessEnv, service: ProbeService): { baseUrl: string; apiKey: string } {
  const config = loadConfig(env);
  const encryptionKey = ensureEncryptionKey(config.dataDir, config.encryptionKey, config.encryptionKeyFile);
  const dbFile = join(config.dataDir, DB_FILENAME);
  // openDb would create an empty database: check first.
  if (!existsSync(dbFile)) {
    throw new Error(`No database found in ${config.dataDir}: start and configure the application first.`);
  }
  const db = openDb(dbFile);
  bindEnvCredentials(db, parseEnvCredentials(env));
  try {
    const creds = readInstanceCredentials(db, encryptionKey, service);
    if (!creds) {
      const name = service === 'radarr' ? 'Radarr' : 'Sonarr';
      throw new Error(`${name} is not configured (or it is disabled): connect it in Settings → Connections.`);
    }
    return { baseUrl: creds.url, apiKey: creds.apiKey };
  } finally {
    db.close();
  }
}
