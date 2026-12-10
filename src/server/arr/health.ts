import type { Db } from '../db/index.js';
import type { ServiceHealth } from '../../shared/types.js';
import type { Service } from './types.js';

// When each service last answered, or failed to. The dates come from the calls Allegarr makes anyway; nothing is called to know.

/**
 * What an answer says about the service. A refused key or a gateway that cannot reach it (401, 403, 502, 503, 504) says it is
 * out of reach; a success, or a refusal of one request (400, 409...), says it is there. A timeout does not: the search
 * did not finish, which is not the same as the service being down. Anything else, a 404 for a title that is gone, another
 * server error, a redirect, says nothing: the state stays as it was.
 */
export function contactOf(status: number): 'ok' | 'failed' | null {
  if (status === 401 || status === 403 || status === 502 || status === 503 || status === 504) return 'failed';
  if (status === 404) return null;
  return (status >= 200 && status < 300) || (status >= 400 && status < 500 && status !== 407) ? 'ok' : null;
}

/** Wraps a fetch so that each call notes its outcome on the instance it was made for. A change of address in between voids it. */
export function trackContacts(db: Db, service: Service, instance: { baseUrl: string; encryptedKey: string }, now: () => Date, inner?: typeof fetch): typeof fetch {
  // Matched on the address and the key the call started with: after a change, the answer is about another service. A
  // database that cannot be written never changes what the caller gets.
  const note = (ok: boolean) => {
    try {
      const column = ok ? 'last_contact_ok_at' : 'last_contact_failed_at';
      db.prepare(`UPDATE arr_instances SET ${column} = ? WHERE service = ? AND base_url = ? AND encrypted_api_key = ?`).run(now().toISOString(), service, instance.baseUrl, instance.encryptedKey);
    } catch {
      // Nothing to do: the date stays as it was.
    }
  };
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    let response: Response;
    try {
      response = await (inner ?? fetch)(input, init);
    } catch (e) {
      // A search that runs long is not proof the service is down: Radarr and Sonarr are up, the indexers are slow.
      // Only a missing connection notes a failure. The title still ends in error ("Request timed out").
      const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
      if (!timedOut) note(false);
      throw e;
    }
    const contact = contactOf(response.status);
    if (contact) note(contact === 'ok');
    return response;
  }) as typeof fetch;
}

const SERVICES: Service[] = ['radarr', 'sonarr'];

interface Row {
  service: Service;
  enabled: number;
  version: string | null;
  last_contact_ok_at: string | null;
  last_contact_failed_at: string | null;
}

export function connectionHealth(db: Db): ServiceHealth[] {
  const rows = db.prepare('SELECT service, enabled, version, last_contact_ok_at, last_contact_failed_at FROM arr_instances').all() as Row[];
  return SERVICES.map((service): ServiceHealth => {
    const row = rows.find((r) => r.service === service);
    if (!row) return { service, status: 'unconfigured', version: null, lastOkAt: null };
    const { last_contact_ok_at: ok, last_contact_failed_at: failed } = row;
    const status = row.enabled !== 1 ? 'disabled' : failed && (!ok || failed > ok) ? 'unreachable' : ok ? 'reachable' : 'unknown';
    return { service, status, version: row.version, lastOkAt: ok };
  });
}
