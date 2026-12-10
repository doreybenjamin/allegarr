import { z } from 'zod';
import { arrJson, SMALL_RESPONSE_BYTES, unexpectedResponse, type ArrConfig } from '../arr/http.js';
import type { ProwlarrIndexerView } from '../../shared/types.js';

// Prowlarr API v1 (same family as Radarr and Sonarr: X-Api-Key header). Read only.
// Checked against Prowlarr's openapi.json and IndexerResource.cs.

export interface ProwlarrClient {
  version(): Promise<string | null>;
  /** The indexers as Prowlarr lists them: identity and privacy only, never their settings (they hold keys and passkeys). */
  listIndexers(): Promise<ProwlarrIndexerView[]>;
}

const indexerSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  enable: z.boolean().optional(),
  protocol: z.string().optional(),
  privacy: z.string().optional(),
});

const PROTOCOLS = ['torrent', 'usenet'] as const;
const PRIVACIES = ['public', 'semiPrivate', 'private'] as const;
const oneOf = <T extends string>(known: readonly T[], raw: string | undefined): T | 'unknown' => known.find((k) => k === raw) ?? 'unknown';

export function createProwlarrClient(cfg: ArrConfig, fetchImpl?: typeof fetch): ProwlarrClient {
  return {
    async version() {
      const body = await arrJson(cfg, '/api/v1/system/status', { method: 'GET', maxBytes: SMALL_RESPONSE_BYTES }, fetchImpl);
      const version = (body as { version?: unknown } | null)?.version;
      // Same shape as the version of qBittorrent: a page or a long string from a proxy is not a version.
      return typeof version === 'string' && /^v?\d[\w.+-]{0,30}$/.test(version) ? version : null;
    },

    async listIndexers() {
      const body = await arrJson(cfg, '/api/v1/indexer', { method: 'GET' }, fetchImpl);
      if (!Array.isArray(body)) throw unexpectedResponse();
      return body.flatMap((raw): ProwlarrIndexerView[] => {
        const parsed = indexerSchema.safeParse(raw);
        if (!parsed.success) return [];
        const { id, name, enable, protocol, privacy } = parsed.data;
        return [{ id, name, enabled: enable ?? false, protocol: oneOf(PROTOCOLS, protocol), privacy: oneOf(PRIVACIES, privacy) }];
      });
    },
  };
}
