import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import type { Context } from 'hono';

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/** Types worth compressing: text. Images and fonts are already compressed. */
const isCompressible = (type: string): boolean => type.startsWith('text/') || type.includes('json') || type.includes('svg') || type.includes('javascript');

/** Below this, the headers cost more than the bytes saved. */
const MIN_COMPRESSED_BYTES = 1024;

type Encoding = 'br' | 'gzip';

/** The best encoding an Accept-Encoding header allows: brotli, then gzip, none if refused or not named. */
function pickEncoding(header: string | undefined): Encoding | null {
  if (!header) return null;
  const quality = new Map<string, number>();
  for (const part of header.split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';');
    if (!name) continue;
    const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    const value = q ? Number(q.slice(2)) : 1;
    quality.set(name, Number.isNaN(value) ? 0 : value);
  }
  const allowed = (name: string) => (quality.get(name) ?? quality.get('*') ?? 0) > 0;
  if (allowed('br')) return 'br';
  if (allowed('gzip')) return 'gzip';
  return null;
}

/** The web build is a few files that change only with a deploy: each compressed body is made once. */
const compressed = new Map<string, Buffer>();
const MAX_CACHED = 64;

async function compress(key: string, body: Buffer, encoding: Encoding): Promise<Buffer> {
  const cacheKey = `${encoding}:${key}`;
  const known = compressed.get(cacheKey);
  if (known) return known;
  const out =
    encoding === 'br'
      ? await brotliAsync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } })
      : await gzipAsync(body, { level: 9 });
  if (compressed.size >= MAX_CACHED) compressed.clear();
  compressed.set(cacheKey, out);
  return out;
}

/** The file a request path names inside `root`, or null if it names nothing safe inside it. */
function resolveInside(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const target = resolve(root, `.${decoded}`);
  return target === root || target.startsWith(root + sep) ? target : null;
}


interface Loaded {
  body: Buffer;
  /** Changes when the file does, so a compressed copy is never served for an older one. */
  version: string;
}

async function readIfFile(path: string): Promise<Loaded | null> {
  try {
    const info = await stat(path);
    if (!info.isFile()) return null;
    return { body: await readFile(path), version: `${path}:${info.mtimeMs}:${info.size}` };
  } catch {
    return null;
  }
}

/**
 * Serves the web build for GET and HEAD requests that no route claimed, with index.html as the fallback for client-side
 * routes. Returns null for anything that is not for the web build (API, health, other methods).
 */
export async function serveWeb(c: Context, webRoot: string): Promise<Response | null> {
  const path = c.req.path;
  const isApi = path === '/api' || path.startsWith('/api/');
  const isHealth = path === '/health' || path.startsWith('/health/');
  if (isApi || isHealth || (c.req.method !== 'GET' && c.req.method !== 'HEAD')) return null;

  const root = resolve(webRoot);
  const file = resolveInside(root, path);
  let loaded = file ? await readIfFile(file) : null;
  let type = file ? (TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream') : '';
  let isIndex = false;
  if (!loaded) {
    // Only a client route gets the page. A missing file stays a 404: an old cached page would otherwise run HTML as a script.
    if (path.startsWith('/assets/') || extname(path) !== '') return null;
    loaded = await readIfFile(join(root, 'index.html'));
    type = TYPES['.html']!;
    isIndex = true;
  }
  if (!loaded) return c.text('The UI is not available: the web build is missing.', 503);

  const headers: Record<string, string> = { 'Content-Type': type };
  if (isIndex || type.startsWith('text/html')) headers['Cache-Control'] = 'no-cache';
  // Built files under /assets/ carry a hash of their content in their name: a changed file has a new name.
  else if (!isIndex && path.startsWith('/assets/')) headers['Cache-Control'] = 'public, max-age=31536000, immutable';

  let body = loaded.body;
  if (isCompressible(type) && body.length >= MIN_COMPRESSED_BYTES) {
    headers['Vary'] = 'Accept-Encoding';
    const encoding = pickEncoding(c.req.header('accept-encoding'));
    if (encoding) {
      body = await compress(loaded.version, body, encoding);
      headers['Content-Encoding'] = encoding;
    }
  }
  headers['Content-Length'] = String(body.length);
  return new Response(c.req.method === 'HEAD' ? null : new Uint8Array(body), { headers });
}
