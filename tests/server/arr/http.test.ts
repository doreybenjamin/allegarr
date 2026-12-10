import { describe, expect, it } from 'vitest';
import { ArrError, arrFetch, arrJson, fetchSystemStatus, isHttpRefusal } from '../../../src/server/arr/http.js';

const CFG = { url: 'http://radarr.private.lan:7878/radarr', apiKey: 'SECRET-KEY' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const impl = (fn: (url: string, init: RequestInit) => Promise<Response> | Response) => fn as unknown as typeof fetch;

async function failure(promise: Promise<unknown>): Promise<ArrError> {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(ArrError);
    return e as ArrError;
  }
  throw new Error('expected a rejection');
}

describe('arrFetch', () => {
  it('sends the api key as a header, never in the url or in errors', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = impl((url, init) => {
      calls.push({ url, init });
      return json({}, 500);
    });
    const err = await failure(arrFetch(CFG, '/api/v3/system/status', { headers: { 'X-Api-Key': 'other' } }, fetchImpl));
    expect(calls[0]!.url).toBe('http://radarr.private.lan:7878/radarr/api/v3/system/status');
    expect(new Headers(calls[0]!.init.headers).get('x-api-key')).toBe('SECRET-KEY');
    expect(calls[0]!.init.redirect).toBe('manual');
    expect(err.message).not.toContain('SECRET-KEY');
    expect(err.message).not.toContain('private.lan');
  });

  it('maps 401, timeouts and network failures to ArrError', async () => {
    const unauthorized = await failure(arrFetch(CFG, '/x', {}, impl(() => json({}, 401))));
    expect(unauthorized).toMatchObject({ kind: 'unauthorized', status: 401, message: 'API key rejected' });

    const forbidden = await failure(arrFetch(CFG, '/x', {}, impl(() => json({}, 403))));
    expect(forbidden.kind).toBe('unauthorized');

    const server = await failure(arrFetch(CFG, '/x', {}, impl(() => json({}, 502))));
    expect(server).toMatchObject({ kind: 'http', status: 502, message: 'Unexpected response (HTTP 502)' });

    const network = await failure(
      arrFetch(
        CFG,
        '/x',
        {},
        impl(() => {
          throw new TypeError('fetch failed: connect ECONNREFUSED radarr.private.lan SECRET-KEY');
        }),
      ),
    );
    expect(network).toMatchObject({ kind: 'unreachable', message: 'Unreachable', connectionRefused: false });

    const refused = await failure(
      arrFetch(
        CFG,
        '/x',
        {},
        impl(() => {
          throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }) });
        }),
      ),
    );
    expect(refused).toMatchObject({ kind: 'unreachable', message: 'Unreachable', connectionRefused: true });

    const reset = await failure(
      arrFetch(
        CFG,
        '/x',
        {},
        impl(() => {
          throw new TypeError('fetch failed', { cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }) });
        }),
      ),
    );
    expect(reset).toMatchObject({ kind: 'unreachable', connectionRefused: false });

    const hang = impl(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
        }),
    );
    const timeout = await failure(arrFetch(CFG, '/x', { timeoutMs: 20 }, hang));
    expect(timeout).toMatchObject({ kind: 'timeout', message: 'Request timed out' });
  });

  it('never quotes a malformed key in the error', async () => {
    const err = await failure(arrFetch({ url: CFG.url, apiKey: 'SECRET\nKEY' }, '/x', {}, impl(() => json({}))));
    expect(err.kind).toBe('http');
    expect(err.message).not.toContain('SECRET');
  });

  it('does not follow a redirect with the key', async () => {
    const err = await failure(arrFetch(CFG, '/x', {}, impl(() => new Response(null, { status: 302, headers: { location: 'http://evil.example/' } }))));
    expect(err).toMatchObject({ kind: 'http', status: 302 });
    expect(err.message).not.toContain('evil');
  });
});

describe('fetchSystemStatus', () => {
  it('reads the version, and tolerates a missing one', async () => {
    expect(await fetchSystemStatus(CFG, impl(() => json({ version: '5.3.6.9' })))).toEqual({ version: '5.3.6.9' });
    expect(await fetchSystemStatus(CFG, impl(() => json({ appName: 'Radarr' })))).toEqual({ version: null });
  });

  it('refuses a 200 that is not json', async () => {
    const err = await failure(fetchSystemStatus(CFG, impl(() => new Response('<html>login</html>', { status: 200 }))));
    expect(err).toMatchObject({ kind: 'http', message: 'Unexpected response (HTTP 200)' });
  });
});

/** A body that streams `chunks` blocks of 1 MiB, and says how many were read. */
function bigBody(chunks: number) {
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= chunks) return controller.close();
      sent += 1;
      controller.enqueue(new Uint8Array(1024 * 1024).fill(0x20));
    },
  });
  return { response: new Response(stream, { status: 200 }), sent: () => sent };
}

describe('response size', () => {
  it('stops reading a status answer past 1 MiB, without buffering the rest', async () => {
    const big = bigBody(50);
    const err = await failure(fetchSystemStatus(CFG, impl(() => big.response)));
    expect(err).toMatchObject({ kind: 'http', message: 'Response too large' });
    expect(big.sent()).toBeLessThan(5);
  });

  it('stops reading any answer past the size given', async () => {
    const big = bigBody(10);
    const err = await failure(arrJson(CFG, '/api/v3/queue', { method: 'GET', maxBytes: 2 * 1024 * 1024 }, impl(() => big.response)));
    expect(err).toMatchObject({ kind: 'http', message: 'Response too large' });
  });

  it('still reads an answer within the limit', async () => {
    expect(await arrJson(CFG, '/api/v3/queue', { method: 'GET', maxBytes: 100 }, impl(() => json({ ok: 1 })))).toEqual({ ok: 1 });
  });
});

describe('isHttpRefusal', () => {
  it('counts a 4xx as a refusal, except what a proxy may send after it passed the request on', () => {
    for (const status of [400, 404, 409, 422]) expect(isHttpRefusal(new ArrError('http', 'x', status))).toBe(true);
    // 408 (request timeout) and 429 (too many requests) may come from a proxy after the service got the request.
    for (const status of [408, 429, 500, 502]) expect(isHttpRefusal(new ArrError('http', 'x', status))).toBe(false);
    expect(isHttpRefusal(new ArrError('timeout', 'x'))).toBe(false);
  });
});
