import { instanceSecretContext } from '../arr/instances.js';
import type { Service } from '../arr/types.js';
import type { Db } from '../db/index.js';
import { integrationSecretContext } from '../integrations/store.js';
import type { IntegrationService } from '../../shared/types.js';
import { decryptLegacySecret, encryptSecret, isLegacySecret } from './crypto.js';
import { TOTP_SECRET_CONTEXT } from './totp.js';

/**
 * Runs at start-up. Secrets saved before they were bound to their place are encrypted again for their own row and address;
 * after that only bound blobs decrypt. A blob that cannot be read (the encryption key changed) is left as it is: reading it fails
 * as before, and the user types the secret again. Values never leave this function.
 */
export function bindLegacySecrets(db: Db, key: Buffer): { bound: number; unreadable: number } {
  let bound = 0;
  let unreadable = 0;
  const rebind = (blob: string, context: string, save: (next: string) => void) => {
    if (!isLegacySecret(blob)) return;
    let plain: string;
    try {
      plain = decryptLegacySecret(blob, key);
    } catch {
      unreadable += 1;
      return;
    }
    save(encryptSecret(plain, key, context));
    bound += 1;
  };

  db.transaction(() => {
    const arr = db.prepare('SELECT service, base_url, encrypted_api_key FROM arr_instances').all() as { service: Service; base_url: string; encrypted_api_key: string }[];
    const saveArr = db.prepare('UPDATE arr_instances SET encrypted_api_key = ? WHERE service = ?');
    for (const r of arr) rebind(r.encrypted_api_key, instanceSecretContext(r.service, r.base_url), (next) => saveArr.run(next, r.service));

    const integrations = db.prepare('SELECT service, base_url, encrypted_secret FROM integrations').all() as { service: IntegrationService; base_url: string; encrypted_secret: string }[];
    const saveIntegration = db.prepare('UPDATE integrations SET encrypted_secret = ? WHERE service = ?');
    for (const r of integrations) rebind(r.encrypted_secret, integrationSecretContext(r.service, r.base_url), (next) => saveIntegration.run(next, r.service));

    const account = db.prepare('SELECT encrypted_totp_secret FROM account WHERE id = 1').get() as { encrypted_totp_secret: string | null } | undefined;
    if (account?.encrypted_totp_secret) {
      rebind(account.encrypted_totp_secret, TOTP_SECRET_CONTEXT, (next) => db.prepare('UPDATE account SET encrypted_totp_secret = ? WHERE id = 1').run(next));
    }
  })();
  return { bound, unreadable };
}
