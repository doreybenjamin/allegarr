import { readFileSync } from 'node:fs';

export const fixture = (path: string): any => JSON.parse(readFileSync(new URL(`../../fixtures/${path}`, import.meta.url), 'utf8'));

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export interface Call {
  method: string;
  /** Path and query, without the host. */
  url: string;
  headers: Headers;
  body: any;
}

type Handler = unknown | ((call: Call) => unknown);

/** Fake fetch: routes are matched on "METHOD path" (query ignored) and answer 200 JSON; an unknown route answers 404. */
export function fakeFetch(routes: Record<string, Handler>) {
  const calls: Call[] = [];
  const impl = (async (input: string, init: RequestInit = {}) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, '');
    const method = init.method ?? 'GET';
    const call: Call = { method, url, headers: new Headers(init.headers), body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const route = routes[`${method} ${url.split('?')[0]}`];
    if (route === undefined) return json({ message: 'NotFound' }, 404);
    const out = typeof route === 'function' ? (route as (c: Call) => unknown)(call) : route;
    return out instanceof Response ? out : json(out);
  }) as unknown as typeof fetch;
  return { fetch: impl, calls };
}
