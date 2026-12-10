import { arrJson } from '../arr/http.js';
import { readInstanceCredentials } from '../arr/instances.js';
import type { Db } from '../db/index.js';
import type { Service } from '../arr/types.js';
import type { SonderServiceOptions } from '../../shared/types.js';

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Profiles and root folders Radarr or Sonarr already has. Null when the service is not connected. */
export async function serviceOptions(db: Db, key: Buffer, service: Service, fetchImpl?: typeof fetch): Promise<SonderServiceOptions | null> {
  const cfg = readInstanceCredentials(db, key, service);
  if (!cfg) return null;
  const [profilesRaw, rootsRaw, tagsRaw] = await Promise.all([
    arrJson(cfg, '/api/v3/qualityprofile', {}, fetchImpl),
    arrJson(cfg, '/api/v3/rootfolder', {}, fetchImpl),
    arrJson(cfg, '/api/v3/tag', {}, fetchImpl),
  ]);
  return { profiles: profilesOf(profilesRaw), rootFolders: rootsOf(rootsRaw), tags: tagsOf(tagsRaw) };
}

function profilesOf(raw: unknown): SonderServiceOptions['profiles'] {
  if (!Array.isArray(raw)) return [];
  const profiles: SonderServiceOptions['profiles'] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.id !== 'number' || typeof item.name !== 'string' || !item.name.trim()) continue;
    profiles.push({ id: item.id, name: item.name.trim() });
  }
  return profiles.sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

function rootsOf(raw: unknown): SonderServiceOptions['rootFolders'] {
  if (!Array.isArray(raw)) return [];
  const roots: SonderServiceOptions['rootFolders'] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.path !== 'string' || !item.path) continue;
    if (item.accessible === false) continue;
    roots.push({ path: item.path });
  }
  return roots.sort((a, b) => a.path.localeCompare(b.path, 'en'));
}

/** The tags a service has. */
export async function serviceTags(cfg: { url: string; apiKey: string }, fetchImpl?: typeof fetch): Promise<SonderServiceOptions['tags']> {
  return tagsOf(await arrJson(cfg, '/api/v3/tag', {}, fetchImpl));
}

function tagsOf(raw: unknown): SonderServiceOptions['tags'] {
  if (!Array.isArray(raw)) return [];
  const tags: SonderServiceOptions['tags'] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.id !== 'number' || !Number.isInteger(item.id) || typeof item.label !== 'string' || !item.label.trim()) continue;
    tags.push({ id: item.id, label: item.label.trim() });
  }
  return tags.sort((a, b) => a.label.localeCompare(b.label, 'en'));
}

/** The profile and the folder must be ones the service just listed. */
export function knownChoice(options: SonderServiceOptions, profileId: number, rootFolder: string): boolean {
  return options.profiles.some((p) => p.id === profileId) && options.rootFolders.some((r) => r.path === rootFolder);
}

/** Every tag chosen must be one the service just listed. */
export const knownTags = (options: SonderServiceOptions, tags: readonly number[]): boolean => tags.every((id) => options.tags.some((t) => t.id === id));
