import { activeConnectors } from '../arr/instances.js';
import type { ArrConnector } from '../arr/types.js';
import { audit } from '../auth/audit.js';
import type { Db } from '../db/index.js';
import { hasActiveReplacement } from '../replacer/queries.js';
import { ACTIVE_STATE_SQL } from '../replacer/model.js';
import { libraryCleanupItems } from './cleanup-items.js';
import { beginLibraryRemove, endLibraryRemove } from './remove-lock.js';

export class LibraryCleanupError extends Error {
  constructor(
    readonly code: 'NOT_FOUND' | 'NOT_READY' | 'REPLACEMENT_RUNNING' | 'NO_CONNECTOR',
    message: string,
  ) {
    super(message);
    this.name = 'LibraryCleanupError';
  }
}

const ID = /^(radarr:movie|sonarr:series):(\d{1,9})$/;

export function parseCleanupId(raw: string): { id: string; service: 'radarr' | 'sonarr'; kind: 'movie' | 'series'; arrId: number } | null {
  const m = ID.exec(raw);
  if (!m) return null;
  return {
    id: raw,
    service: m[1]!.startsWith('radarr') ? 'radarr' : 'sonarr',
    kind: m[1]!.endsWith('movie') ? 'movie' : 'series',
    arrId: Number(m[2]),
  };
}

function seriesKeys(db: Db, seriesId: number): string[] {
  return (db.prepare(`SELECT key FROM titles WHERE service = 'sonarr' AND json_extract(ref, '$.seriesId') = ?`).all(seriesId) as { key: string }[]).map((r) => r.key);
}

function blocked(db: Db, parsed: NonNullable<ReturnType<typeof parseCleanupId>>): boolean {
  if (parsed.kind === 'movie') return hasActiveReplacement(db, parsed.id);
  if (seriesKeys(db, parsed.arrId).some((key) => hasActiveReplacement(db, key))) return true;
  return !!db.prepare(`SELECT 1 FROM replacements WHERE service = 'sonarr' AND state ${ACTIVE_STATE_SQL} AND json_extract(ref, '$.seriesId') = ?`).get(parsed.arrId);
}

function dropLocal(db: Db, parsed: NonNullable<ReturnType<typeof parseCleanupId>>): void {
  if (parsed.kind === 'movie') {
    db.prepare('DELETE FROM titles WHERE key = ?').run(parsed.id);
    return;
  }
  db.prepare(`DELETE FROM titles WHERE service = 'sonarr' AND json_extract(ref, '$.seriesId') = ?`).run(parsed.arrId);
}

export async function removeLibraryTitle(
  db: Db,
  key: Buffer,
  rawId: string,
  options: { deleteFiles: boolean; addImportExclusion: boolean },
  deps: { fetchImpl?: typeof fetch; now?: Date; connectors?: () => ArrConnector[] } = {},
): Promise<void> {
  const parsed = parseCleanupId(rawId);
  if (!parsed) throw new LibraryCleanupError('NOT_FOUND', 'Title not found.');
  const item = libraryCleanupItems(db).find((row) => row.id === parsed.id);
  if (!item) throw new LibraryCleanupError('NOT_READY', "This title is no longer in the library: the list was refreshed.");
  if (blocked(db, parsed)) throw new LibraryCleanupError('REPLACEMENT_RUNNING', 'A replacement is running for this title.');

  const connectors = (deps.connectors ?? activeConnectors(db, key, { fetchImpl: deps.fetchImpl }))();
  const connector = connectors.find((c) => c.service === parsed.service);
  if (!connector) throw new LibraryCleanupError('NO_CONNECTOR', parsed.service === 'radarr' ? "Radarr is not connected." : "Sonarr is not connected.");

  const ref = parsed.kind === 'movie' ? ({ kind: 'movie' as const, movieId: parsed.arrId }) : ({ kind: 'series' as const, seriesId: parsed.arrId });
  const stillBlocked = () => {
    if (blocked(db, parsed)) throw new LibraryCleanupError('REPLACEMENT_RUNNING', 'A replacement is running for this title.');
  };
  beginLibraryRemove(parsed);
  try {
    stillBlocked();
    const removed = await connector.removeFromLibrary(ref, options, stillBlocked);
    if (!removed) {
      dropLocal(db, parsed);
      throw new LibraryCleanupError('NOT_READY', "This title is no longer in Radarr or Sonarr: the list was refreshed.");
    }
    dropLocal(db, parsed);
    audit(
      db,
      'library_title_removed',
      {
        title: item.title,
        service: parsed.service,
        kind: parsed.kind,
        deleteFiles: options.deleteFiles ? 1 : 0,
        addImportExclusion: options.addImportExclusion ? 1 : 0,
      },
      deps.now ?? new Date(),
    );
  } finally {
    endLibraryRemove(parsed);
  }
}
