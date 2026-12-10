export type ArrErrorKind = 'unreachable' | 'unauthorized' | 'http' | 'timeout';

/**
 * Failure talking to Radarr or Sonarr. Messages are short, in French, and may be stored and shown:
 * they never hold the key, the host or a response body.
 */
export class ArrError extends Error {
  constructor(
    readonly kind: ArrErrorKind,
    message: string,
    readonly status?: number,
    /** The connection was refused: the request cannot have reached the service. */
    readonly connectionRefused = false,
  ) {
    super(message);
    this.name = 'ArrError';
  }
}

// A proxy may answer these after it passed the request on: they do not prove the service did nothing.
const MAYBE_FORWARDED = new Set([408, 429]);

/** The service answered no: unlike a timeout, a lost connection or a cut-off response, this says the request did nothing. */
export const isHttpRefusal = (e: unknown): boolean =>
  e instanceof ArrError && e.status !== undefined && e.status >= 400 && e.status < 500 && !MAYBE_FORWARDED.has(e.status);

export interface ArrConfig {
  /** Normalized base URL, without trailing slash. */
  url: string;
  apiKey: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * The most an answer may weigh. A whole library listing of a large collection is tens of megabytes, so the default is generous:
 * it only bounds what a broken or hostile service could make Allegarr hold in memory. Small answers (status, version) ask for less.
 */
export const MAX_RESPONSE_BYTES = 128 * 1024 * 1024;
export const SMALL_RESPONSE_BYTES = 1024 * 1024;

export type ArrRequestInit = RequestInit & { timeoutMs?: number; maxBytes?: number };

/** Reads the body as text, and stops (cancelling the rest) as soon as it goes past `maxBytes`. */
export async function readText(response: Response, maxBytes: number = MAX_RESPONSE_BYTES): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ArrError('http', 'Response too large', response.status);
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** `readText` then JSON. A body that is not JSON is the caller's to report. */
export async function readJsonBody(response: Response, maxBytes?: number): Promise<unknown> {
  return JSON.parse(await readText(response, maxBytes));
}

export async function arrFetch(
  cfg: ArrConfig,
  path: string,
  init: ArrRequestInit = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, headers, signal, maxBytes: _maxBytes, ...rest } = init;
  const timeout = AbortSignal.timeout(timeoutMs);
  let merged: Headers;
  try {
    merged = new Headers(headers);
    merged.set('Accept', 'application/json');
    merged.set('X-Api-Key', cfg.apiKey);
  } catch {
    // The runtime's own message would quote the offending value, which is the key.
    throw new ArrError('http', 'Invalid API key');
  }

  let response: Response;
  try {
    response = await fetchImpl(`${cfg.url}${path}`, {
      ...rest,
      headers: merged,
      // The key must never follow a redirect to another origin.
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (e) {
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new ArrError('timeout', 'Request timed out');
    const refused = e instanceof Error && (e.cause as { code?: unknown } | undefined)?.code === 'ECONNREFUSED';
    throw new ArrError('unreachable', 'Unreachable', undefined, refused);
  }

  if (response.status === 401 || response.status === 403) throw new ArrError('unauthorized', 'API key rejected', response.status);
  if (!response.ok) throw new ArrError('http', `Unexpected response (HTTP ${response.status})`, response.status);
  return response;
}

export async function fetchSystemStatus(cfg: ArrConfig, fetchImpl?: typeof fetch): Promise<{ version: string | null }> {
  const response = await arrFetch(cfg, '/api/v3/system/status', { method: 'GET' }, fetchImpl);
  let body: unknown;
  try {
    body = await readJsonBody(response, SMALL_RESPONSE_BYTES);
  } catch (e) {
    if (e instanceof ArrError) throw e;
    // A 200 that is not JSON is typically a login page from a reverse proxy.
    throw new ArrError('http', `Unexpected response (HTTP ${response.status})`, response.status);
  }
  const version = (body as { version?: unknown } | null)?.version;
  return { version: typeof version === 'string' && version ? version : null };
}

/** The service answered, but not with what the documented API returns. Never quotes the payload. */
export const unexpectedResponse = (status?: number) =>
  new ArrError('http', status ? `Unexpected response (HTTP ${status})` : 'Unexpected response', status);

/** Same as `arrFetch`, then reads the JSON body. Any failure, including a body cut short, is an ArrError. */
export async function arrJson(
  cfg: ArrConfig,
  path: string,
  init: ArrRequestInit = {},
  fetchImpl?: typeof fetch,
): Promise<unknown> {
  const response = await arrFetch(cfg, path, init, fetchImpl);
  try {
    return await readJsonBody(response, init.maxBytes);
  } catch (e) {
    if (e instanceof ArrError) throw e;
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new ArrError('timeout', 'Request timed out');
    throw unexpectedResponse(response.status);
  }
}
