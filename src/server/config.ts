import { z } from 'zod';
import { parseEnvCredentials, type EnvCredentials } from './env-credentials.js';
import { parseEncryptionKey } from './encryption-key.js';

export interface Config {
  /** Null when the environment does not set one: the server then reads or creates the file in the data directory. */
  encryptionKey: Buffer | null;
  /** Path of the key file when the environment sets one (on a volume apart from the database); null: the data directory. */
  encryptionKeyFile: string | null;
  publicOrigin: string;
  trustedProxies: string[];
  dataDir: string;
  port: number;
  host: string;
  /** IANA zone of the scan window. */
  timeZone: string;
  /** GitHub token (read:packages) used to look for a newer image; null: look in the database, or do not check. */
  registryToken: string | null;
  /** Service addresses and keys set in the environment. They override the database. */
  envCredentials: EnvCredentials;
}

const schema = z.object({
  ALLEGARR_ENCRYPTION_KEY: z.string().optional(),
  ALLEGARR_ENCRYPTION_KEY_FILE: z.string().optional(),
  ALLEGARR_PUBLIC_ORIGIN: z.string().optional(),
  ALLEGARR_TRUSTED_PROXIES: z.string().optional(),
  ALLEGARR_REGISTRY_TOKEN: z.string().optional(),
  DATA_DIR: z.string().min(1, 'DATA_DIR must not be empty').default('/config'),
  HOST: z.string().optional(),
  TZ: z
    .string()
    .refine((v) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: v });
        return true;
      } catch {
        return false;
      }
    }, 'TZ must be a valid IANA time zone')
    .optional(),
  PORT: z
    .string()
    .regex(/^\d+$/, 'PORT must be an integer between 1 and 65535')
    .transform(Number)
    .refine((n) => n >= 1 && n <= 65535, 'PORT must be an integer between 1 and 65535')
    .default(8080),
});

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  // Docker and .env files pass empty strings for unset variables.
  const cleaned = { ...env };
  for (const name of ['DATA_DIR', 'PORT', 'HOST', 'TZ', 'ALLEGARR_ENCRYPTION_KEY', 'ALLEGARR_ENCRYPTION_KEY_FILE', 'ALLEGARR_PUBLIC_ORIGIN', 'ALLEGARR_REGISTRY_TOKEN']) {
    if (cleaned[name] === '') delete cleaned[name];
  }
  const result = schema.safeParse(cleaned);
  if (!result.success) {
    const problems = result.error.issues.map((i) => i.message);
    throw new Error(`Invalid configuration: ${problems.join('; ')}`);
  }
  const e = result.data;
  let publicOrigin = 'http://localhost:8080';
  if (e.ALLEGARR_PUBLIC_ORIGIN) {
    try {
      const url = new URL(e.ALLEGARR_PUBLIC_ORIGIN);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('bad');
      publicOrigin = url.origin;
    } catch {
      throw new Error('Invalid configuration: ALLEGARR_PUBLIC_ORIGIN must be an http(s) URL');
    }
  }
  let encryptionKey: Buffer | null = null;
  if (e.ALLEGARR_ENCRYPTION_KEY) encryptionKey = parseEncryptionKey(e.ALLEGARR_ENCRYPTION_KEY);
  let envCredentials: EnvCredentials;
  try {
    envCredentials = parseEnvCredentials(cleaned);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid service environment';
    throw new Error(`Invalid configuration: ${message}`);
  }
  return {
    encryptionKey,
    encryptionKeyFile: e.ALLEGARR_ENCRYPTION_KEY_FILE ?? null,
    publicOrigin,
    trustedProxies: (e.ALLEGARR_TRUSTED_PROXIES ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    dataDir: e.DATA_DIR,
    port: e.PORT,
    host: e.HOST ?? '0.0.0.0',
    timeZone: e.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    registryToken: e.ALLEGARR_REGISTRY_TOKEN?.trim() || null,
    envCredentials,
  };
}
