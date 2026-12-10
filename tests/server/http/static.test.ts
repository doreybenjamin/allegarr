import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A web root with an index and one asset, next to a file that must never be served. */
function webRoot(withIndex = true) {
  const base = mkdtempSync(join(tmpdir(), 'allegarr-web-'));
  dirs.push(base);
  const root = join(base, 'web');
  mkdirSync(join(root, 'assets'), { recursive: true });
  if (withIndex) writeFileSync(join(root, 'index.html'), '<!doctype html><title>Allegarr</title>');
  writeFileSync(join(root, 'assets', 'app.js'), 'console.log(1)');
  writeFileSync(join(base, 'secret.txt'), 'TOP-SECRET');
  return root;
}

const get = async (root: string, path: string) => {
  const { app } = await makeApp({ webRoot: root });
  return app.request(path);
};

describe('static files', () => {
  it('serves index.html at the root and a file with its type', async () => {
    const root = webRoot();
    const index = await get(root, '/');
    expect(index.status).toBe(200);
    expect(index.headers.get('content-type')).toContain('text/html');
    expect(await index.text()).toContain('Allegarr');
    const js = await get(root, '/assets/app.js');
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toContain('javascript');
  });

  it('falls back to index.html for unknown client routes', async () => {
    const res = await get(webRoot(), '/settings/connections');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Allegarr');
  });

  // An old cached page asking for a bundle that a deploy removed must not get HTML in place of a script.
  it('answers the JSON 404 for a missing file, never index.html', async () => {
    const root = webRoot();
    for (const path of ['/assets/gone-123.js', '/assets/style-old.css', '/favicon.ico', '/assets/nested/']) {
      const res = await get(root, path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get('content-type') ?? '', path).not.toContain('text/html');
    }
  });

  it('never falls back for /api, and keeps /health', async () => {
    const root = webRoot();
    const api = await get(root, '/api/nothing-here');
    expect(api.status).toBe(401);
    expect(api.headers.get('content-type')).toContain('json');
    const bare = await get(root, '/api');
    expect(bare.headers.get('content-type') ?? '').not.toContain('text/html');
    const health = await get(root, '/health');
    expect(await health.json()).toEqual({ status: 'ok' });
  });

  it('applies the security headers to static responses', async () => {
    const res = await get(webRoot(), '/');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it.each([
    '/..%2fsecret.txt',
    '/%2e%2e/secret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/..%5csecret.txt',
    '/assets/%2e%2e%5c%2e%2e%5csecret.txt',
    '/%00',
    '/assets/app.js%00.png',
    '/%2e%2e%2f%2e%2e%2fsecret.txt',
    '/%',
  ])('cannot escape the web root: %s', async (path) => {
    const res = await get(webRoot(), path);
    expect(await res.text()).not.toContain('TOP-SECRET');
  });

  it('answers a non-GET request with the JSON 404', async () => {
    const { app } = await makeApp({ webRoot: webRoot() });
    const post = await app.request('/something', { method: 'POST', headers: { Origin: 'https://allegarr.example.com' } });
    expect(post.status).toBe(404);
    expect(post.headers.get('content-type')).toContain('json');
  });

  it('answers 503 with a short text when the web build is absent', async () => {
    const res = await get(webRoot(false), '/');
    expect(res.status).toBe(503);
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect((await res.text()).length).toBeLessThan(200);
  });
});

describe('static delivery', () => {
  const BIG = `console.log("${'allegarr '.repeat(600)}")`;
  function bigRoot() {
    const root = webRoot();
    writeFileSync(join(root, 'assets', 'big.js'), BIG);
    writeFileSync(join(root, 'assets', 'logo.png'), Buffer.alloc(3000, 7));
    writeFileSync(join(root, 'robots.txt'), 'User-agent: *\n'.repeat(200));
    return root;
  }
  const getWith = async (root: string, path: string, acceptEncoding?: string, method = 'GET') => {
    const { app } = await makeApp({ webRoot: root });
    return app.request(path, { method, headers: acceptEncoding ? { 'Accept-Encoding': acceptEncoding } : {} });
  };

  it('compresses text assets with gzip when the browser accepts it', async () => {
    const res = await getWith(bigRoot(), '/assets/big.js', 'gzip, deflate');
    expect(res.headers.get('content-encoding')).toBe('gzip');
    expect(res.headers.get('vary')).toContain('Accept-Encoding');
    expect(res.headers.get('content-type')).toContain('javascript');
    const body = Buffer.from(await res.arrayBuffer());
    expect(Number(res.headers.get('content-length'))).toBe(body.length);
    expect(body.length).toBeLessThan(BIG.length / 3);
    expect(gunzipSync(body).toString()).toBe(BIG);
  });

  it('prefers brotli over gzip when both are accepted', async () => {
    const res = await getWith(bigRoot(), '/assets/big.js', 'gzip, br');
    expect(res.headers.get('content-encoding')).toBe('br');
    expect(brotliDecompressSync(Buffer.from(await res.arrayBuffer())).toString()).toBe(BIG);
  });

  it('serves the file as it is when no encoding is accepted, or when it is refused with q=0', async () => {
    const plain = await getWith(bigRoot(), '/assets/big.js');
    expect(plain.headers.get('content-encoding')).toBeNull();
    expect(plain.headers.get('vary')).toContain('Accept-Encoding');
    expect(await plain.text()).toBe(BIG);
    const refused = await getWith(bigRoot(), '/assets/big.js', 'br;q=0, gzip;q=0');
    expect(refused.headers.get('content-encoding')).toBeNull();
  });

  it('compresses the index and other text files, but not images or tiny files', async () => {
    const root = bigRoot();
    expect((await getWith(root, '/robots.txt', 'gzip')).headers.get('content-encoding')).toBe('gzip');
    expect((await getWith(root, '/assets/logo.png', 'gzip')).headers.get('content-encoding')).toBeNull();
    expect((await getWith(root, '/assets/app.js', 'gzip')).headers.get('content-encoding')).toBeNull();
  });

  it('answers HEAD with the headers of the compressed body and no body', async () => {
    const res = await getWith(bigRoot(), '/assets/big.js', 'gzip', 'HEAD');
    expect(res.headers.get('content-encoding')).toBe('gzip');
    expect(await res.text()).toBe('');
  });

  it('lets the browser keep hashed assets for good, and nothing else', async () => {
    const root = bigRoot();
    const asset = await getWith(root, '/assets/big.js');
    expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect((await getWith(root, '/assets/big.js', 'gzip')).headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect((await getWith(root, '/')).headers.get('cache-control')).toBe('no-cache');
    expect((await getWith(root, '/remplacements')).headers.get('cache-control')).toBe('no-cache');
    expect((await getWith(root, '/robots.txt')).headers.get('cache-control')).toBeNull();
    // A missing asset is a 404, which must not be kept as an asset.
    const missing = await getWith(root, '/assets/missing.js');
    expect(missing.status).toBe(404);
    expect(missing.headers.get('cache-control') ?? '').not.toContain('immutable');
  });
});
