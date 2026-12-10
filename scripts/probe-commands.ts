// Commands of the manual real-API probe. Nothing here deletes anything: the
// HTTP method type does not even allow it. Every file written goes through sanitize().
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { sanitize } from './sanitize.js';

export type Service = 'radarr' | 'sonarr';
type Json = Record<string, unknown>;

export interface ProbeContext {
  service: Service;
  baseUrl: string;
  apiKey: string;
  fetch: typeof fetch;
  prompt: (question: string) => Promise<string>;
  log: (line: string) => void;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  fixturesDir: string;
  mappingFile: string;
  pollIntervalMs: number;
  maxPollMs: number;
}

interface MappedRelease {
  index: number;
  guid: string;
  indexerId: number;
  title: string;
  size: number;
  indexer: string;
}
interface Target {
  title: string;
  /** Size of the current file(s) of the title (or of the season); null when unknown. */
  fileBytes: number | null;
}
interface Mapping {
  service: Service;
  id: number;
  season?: number;
  target?: Target;
  releases: MappedRelease[];
}

/** A non-negative integer made of digits only; anything else (empty, signs, decimals, exponent) is null. */
export function parseCount(value: string | undefined): number | null {
  return value !== undefined && /^\d+$/.test(value) ? Number(value) : null;
}

const ENTITY = {
  radarr: { idParam: 'movieId', queueKey: 'movieId', item: 'movie', files: 'moviefile' },
  sonarr: { idParam: 'seriesId', queueKey: 'seriesId', item: 'series', files: 'episodefile' },
} as const;

async function api(
  ctx: ProbeContext,
  method: 'GET' | 'POST',
  path: string,
  query: Record<string, string | number | undefined> = {},
  body?: unknown,
): Promise<unknown> {
  const url = new URL(`/api/v3/${path}`, ctx.baseUrl);
  for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));
  const headers: Record<string, string> = { 'X-Api-Key': ctx.apiKey, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await ctx.fetch(url.toString(), {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (e) {
    throw new Error(`${method} /${path} failed: ${e instanceof Error ? e.message : 'network error'}`);
  }
  if (!res.ok) {
    // The reason for a refusal is in the body: keep it (sanitized), never put it in the message.
    const errorBody: unknown = await res.json().catch(() => null);
    let n = 1;
    while (await exists(join(ctx.fixturesDir, `error-${ctx.service}-${n}.json`))) n += 1;
    const name = `error-${ctx.service}-${n}`;
    await writeFixture(ctx, name, errorBody);
    throw new Error(
      `${method} /${path} failed with HTTP ${res.status}; response body saved to ${join(ctx.fixturesDir, `${name}.json`)}`,
    );
  }
  return res.json();
}

const exists = (file: string) => access(file).then(() => true, () => false);

async function writeFixture(ctx: ProbeContext, name: string, data: unknown): Promise<void> {
  await mkdir(ctx.fixturesDir, { recursive: true });
  await writeFile(join(ctx.fixturesDir, `${name}.json`), `${JSON.stringify(sanitize(data), null, 2)}\n`);
}

// Release names come from indexers: strip control characters before printing them.
const printable = (s: unknown) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '');

const isRecord = (v: unknown): v is Json => v !== null && typeof v === 'object' && !Array.isArray(v);
const asRecords = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isRecord) : []);
const gib = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(2)} GiB`;

// Size of what a replacement would remove: the movie file, or the files of the season.
function currentBytes(service: Service, files: unknown, season?: number): number | null {
  const list = asRecords(files).filter((f) => service === 'radarr' || f.seasonNumber === season);
  return list.length === 0 ? null : list.reduce((sum, f) => sum + Number(f.size ?? 0), 0);
}

const describeTarget = (target: Target | undefined, season?: number) =>
  target
    ? `Target: ${printable(target.title)}${season !== undefined ? `, season ${season}` : ''}\nCurrent file size: ${target.fileBytes === null ? 'unknown' : gib(target.fileBytes)}`
    : 'Target: unknown (run read again)';

async function searchReleases(ctx: ProbeContext, id: number, season?: number): Promise<Json[]> {
  const e = ENTITY[ctx.service];
  return asRecords(await api(ctx, 'GET', 'release', { [e.idParam]: id, seasonNumber: season }));
}

export async function readCommand(ctx: ProbeContext, opts: { id: number; season?: number }): Promise<void> {
  const e = ENTITY[ctx.service];
  if (ctx.service === 'sonarr' && opts.season === undefined) throw new Error('sonarr read needs --season <number>');

  const item = await api(ctx, 'GET', `${e.item}/${opts.id}`);
  const files = await api(ctx, 'GET', e.files, { [e.idParam]: opts.id });
  const profileId = isRecord(item) ? item.qualityProfileId : undefined;
  const qualityProfile = profileId === undefined ? null : await api(ctx, 'GET', `qualityprofile/${String(profileId)}`);
  await writeFixture(ctx, 'library', { item, files, qualityProfile });
  const target: Target = {
    title: isRecord(item) ? String(item.title ?? '') : '',
    fileBytes: currentBytes(ctx.service, files, opts.season),
  };

  const releases = await searchReleases(ctx, opts.id, opts.season);
  await writeFixture(ctx, 'release', releases);

  const mapping: Mapping = {
    service: ctx.service,
    id: opts.id,
    ...(opts.season !== undefined ? { season: opts.season } : {}),
    target,
    releases: releases.map((r, i) => ({
      index: i + 1,
      guid: String(r.guid),
      indexerId: Number(r.indexerId),
      title: String(r.title ?? ''),
      size: Number(r.size ?? 0),
      indexer: String(r.indexer ?? ''),
    })),
  };
  await mkdir(dirname(ctx.mappingFile), { recursive: true });
  await writeFile(ctx.mappingFile, `${JSON.stringify(mapping, null, 2)}\n`);

  ctx.log('#   indexer | title | GiB | score | seeders | rejections');
  releases.forEach((r, i) => {
    const size = (Number(r.size ?? 0) / 1024 ** 3).toFixed(2);
    const rejections = Array.isArray(r.rejections) ? r.rejections.map(printable).join('; ') : '';
    ctx.log(
      `${i + 1}   ${printable(r.indexer)} | ${printable(r.title)} | ${size} | ${printable(r.customFormatScore)} | ${printable(r.seeders)} | ${rejections}`,
    );
  });
  ctx.log(`Fixtures written to ${ctx.fixturesDir}. Release mapping kept in ${ctx.mappingFile} (git-ignored).`);
}

const firstWord = (title: string) => title.split(/[\s._-]+/).find(Boolean) ?? '';

const REPLACE_NOTICE = "Radarr or Sonarr may replace the current file on import.";

async function confirm(ctx: ProbeContext, action: string, title: string): Promise<void> {
  const word = firstWord(title);
  const answer = (await ctx.prompt(`${action}\n${REPLACE_NOTICE}\nType "${word}" or "yes" to confirm, anything else aborts: `))
    .trim()
    .toLowerCase();
  if (answer !== 'yes' && !(word && answer === word.toLowerCase())) throw new Error('Aborted: nothing was sent.');
}

async function loadMapping(ctx: ProbeContext): Promise<Mapping> {
  let raw: string;
  try {
    raw = await readFile(ctx.mappingFile, 'utf8');
  } catch {
    throw new Error('No release mapping found: run the read command first.');
  }
  // Fixed message: the file may hold passkeys, none of it is echoed.
  const unreadable = () => new Error('The saved release mapping is unreadable: run the read command again.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw unreadable();
  }
  if (!isRecord(parsed) || typeof parsed.service !== 'string' || typeof parsed.id !== 'number' || !Array.isArray(parsed.releases) || !parsed.releases.every(isRecord)) {
    throw unreadable();
  }
  const mapping = parsed as unknown as Mapping;
  if (mapping.service !== ctx.service) throw new Error(`The saved mapping is for ${mapping.service}: run read for ${ctx.service} first.`);
  return mapping;
}

// Progress fields (sizeleft, timeleft) change on every poll and are left out on purpose.
const stateSignature = (records: Json[]) =>
  JSON.stringify(
    records.map((r) => [r.id, r.status, r.trackedDownloadStatus, r.trackedDownloadState, r.errorMessage, r.statusMessages]),
  );

async function followQueue(ctx: ProbeContext, id: number): Promise<void> {
  const key = ENTITY[ctx.service].queueKey;
  const start = ctx.now();
  let seen = false;
  let last: string | undefined;
  let n = 0;
  for (;;) {
    const body = await api(ctx, 'GET', 'queue', { pageSize: 200 });
    const records = asRecords(isRecord(body) ? body.records : []).filter((r) => r[key] === id);
    if (records.length > 0) {
      seen = true;
      const sig = stateSignature(records);
      if (sig !== last) {
        last = sig;
        n += 1;
        await writeFixture(ctx, `queue-${n}`, records);
        ctx.log(`Queue state ${n}: ${records.map((r) => printable(r.trackedDownloadState ?? r.status)).join(', ')}`);
      }
    } else if (seen) {
      ctx.log('The item left the queue.');
      return;
    }
    if (ctx.now() - start >= ctx.maxPollMs) {
      ctx.log('Max polling duration reached, stopping.');
      return;
    }
    await ctx.sleep(ctx.pollIntervalMs);
  }
}

export async function grabCommand(ctx: ProbeContext, opts: { release: number }): Promise<void> {
  const mapping = await loadMapping(ctx);
  const chosen = mapping.releases.find((r) => r.index === opts.release);
  if (!chosen) throw new Error(`No release ${opts.release} in the last read (1 to ${mapping.releases.length}).`);

  await confirm(
    ctx,
    [
      describeTarget(mapping.target, mapping.season),
      `Release ${chosen.index}: ${printable(chosen.title)}`,
      `Release size: ${gib(Number(chosen.size ?? 0))} | indexer: ${printable(chosen.indexer) || 'unknown'}`,
      'Grab this release?',
    ].join('\n'),
    chosen.title,
  );

  // Radarr and Sonarr only accept a guid they returned recently: search again, match on guid.
  const fresh = (await searchReleases(ctx, mapping.id, mapping.season)).find((r) => r.guid === chosen.guid);
  if (!fresh) {
    throw new Error(`Release ${chosen.index} is no longer returned by ${ctx.service}. Nothing was sent: run read again.`);
  }
  const response = await api(ctx, 'POST', 'release', {}, { guid: chosen.guid, indexerId: Number(fresh.indexerId) });
  await writeFixture(ctx, 'grab-response', response);
  ctx.log('Grab accepted, following the queue.');
  await followQueue(ctx, mapping.id);
}

function importFile(service: Service, item: Json, downloadId: string): Json {
  const common = {
    path: item.path,
    quality: item.quality,
    languages: item.languages,
    releaseGroup: item.releaseGroup,
    indexerFlags: item.indexerFlags,
    downloadId,
  };
  if (service === 'radarr') {
    return { ...common, folderName: item.folderName, movieId: isRecord(item.movie) ? item.movie.id : undefined };
  }
  return {
    ...common,
    seriesId: isRecord(item.series) ? item.series.id : undefined,
    episodeIds: asRecords(item.episodes).map((ep) => ep.id),
    releaseType: item.releaseType,
  };
}

export async function importCommand(ctx: ProbeContext, opts: { downloadId: string }): Promise<void> {
  const items = asRecords(await api(ctx, 'GET', 'manualimport', { downloadId: opts.downloadId }));
  await writeFixture(ctx, 'manualimport', items);
  if (items.length === 0) throw new Error('Nothing to import for this download id.');
  items.forEach((it, i) => ctx.log(`${i + 1}   ${printable(it.name)}`));

  const first = items[0] ?? {};
  const owner = ctx.service === 'radarr' ? first.movie : first.series;
  const ownerId = isRecord(owner) ? owner.id : undefined;
  const e = ENTITY[ctx.service];
  const season = typeof first.seasonNumber === 'number' ? first.seasonNumber : undefined;
  const files = typeof ownerId === 'number' ? await api(ctx, 'GET', e.files, { [e.idParam]: ownerId }) : [];
  const target: Target = {
    title: isRecord(owner) ? String(owner.title ?? '') : '',
    fileBytes: currentBytes(ctx.service, files, season),
  };
  const incoming = items.reduce((sum, it) => sum + Number(it.size ?? 0), 0);
  await confirm(
    ctx,
    [
      describeTarget(target, season),
      `Download: ${printable(first.name)}`,
      `Download size: ${gib(incoming)} | indexer: unknown (not given by manual import)`,
      `Manual import of ${items.length} file(s)?`,
    ].join('\n'),
    printable(first.name),
  );

  const command = await api(
    ctx,
    'POST',
    'command',
    {},
    {
      name: 'ManualImport',
      importMode: 'auto',
      files: items.map((it) => importFile(ctx.service, it, opts.downloadId)),
    },
  );
  await writeFixture(ctx, 'import-command', command);
  ctx.log('ManualImport command sent.');
}
