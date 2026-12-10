import { decryptSecret, encryptSecret } from '../auth/crypto.js';
import type { Db } from '../db/index.js';

const NAME = 'registry_token';
const CONTEXT = 'app_secrets:registry_token';

export interface RegistryStatus {
  configured: boolean;
  /** `environment` wins over the database and the form stays read-only. */
  source: 'environment' | 'database' | 'none';
}

export function registryStatus(db: Db, envToken: string | null): RegistryStatus {
  if (envToken) return { configured: true, source: 'environment' };
  const row = db.prepare('SELECT 1 FROM app_secrets WHERE name = ?').get(NAME);
  return row ? { configured: true, source: 'database' } : { configured: false, source: 'none' };
}

/** The token used to ask GHCR. The environment wins. Null when nothing is configured. Never logged. */
export function readRegistryToken(db: Db, key: Buffer, envToken: string | null): string | null {
  if (envToken) return envToken;
  const row = db.prepare('SELECT encrypted_value FROM app_secrets WHERE name = ?').get(NAME) as { encrypted_value: string } | undefined;
  if (!row) return null;
  return decryptSecret(row.encrypted_value, key, CONTEXT);
}

/** Saves or clears the database token. Refuses when the environment already defines one. An empty value clears it. */
export function writeRegistryToken(db: Db, key: Buffer, envToken: string | null, token: string, now = new Date()): RegistryStatus {
  if (envToken) throw new Error('DEFINED_BY_ENV');
  const value = token.trim();
  if (!value) {
    db.prepare('DELETE FROM app_secrets WHERE name = ?').run(NAME);
    return registryStatus(db, null);
  }
  if (value.length > 512 || /[\s]/.test(value)) throw new Error('INVALID_TOKEN');
  db.prepare(
    `INSERT INTO app_secrets (name, encrypted_value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (name) DO UPDATE SET encrypted_value = excluded.encrypted_value, updated_at = excluded.updated_at`,
  ).run(NAME, encryptSecret(value, key, CONTEXT), now.toISOString());
  return registryStatus(db, null);
}
