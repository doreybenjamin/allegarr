import type { Db } from '../db/index.js';
import { readServiceTitles } from './held.js';
import { recordProfile } from './profile.js';
import { hasLaunched } from './title.js';

interface Row {
  id: number;
  arrId: number;
  profileId: number;
}

/**
 * Radarr and Sonarr own the profile of a title: it may be changed there at any time. Each followed title takes the one its service
 * lists, and one with nothing downloaded is estimated again. Reads only; a list older than the last change of a title says nothing.
 */
export async function syncProfiles(db: Db, key: Buffer, fetchImpl: typeof fetch | undefined, now: Date): Promise<void> {
  for (const service of ['radarr', 'sonarr'] as const) {
    if (!db.prepare('SELECT 1 FROM sonder_items WHERE service = ?').get(service)) continue;
    const { readAt, titles } = await readServiceTitles(db, key, service, fetchImpl);
    const byId = new Map(titles.map((t) => [t.arrId, t]));
    db.transaction(() => {
      for (const item of db.prepare('SELECT id, arr_id AS arrId, quality_profile_id AS profileId FROM sonder_items WHERE service = ? AND updated_at <= ?').all(service, readAt) as Row[]) {
        const there = byId.get(item.arrId);
        if (!there?.profileId || there.profileId === item.profileId) continue;
        recordProfile(db, item.id, there.profileId, there.empty && !hasLaunched(db, item.id), now);
      }
    })();
  }
}
