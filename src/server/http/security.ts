import { BlockList, isIP } from 'node:net';
import type { MiddlewareHandler } from 'hono';

const buildCsp = () =>
  [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

/** Added to every response, errors included. */
export function securityHeaders(): MiddlewareHandler {
  const CSP = buildCsp();
  return async (c, next) => {
    await next();
    const h = c.res.headers;
    h.set('Content-Security-Policy', CSP);
    h.set('X-Content-Type-Options', 'nosniff');
    h.set('Referrer-Policy', 'no-referrer');
    h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    h.set('Cross-Origin-Opener-Policy', 'same-origin');
    // For the browsers that ignore frame-ancestors.
    h.set('X-Frame-Options', 'DENY');
    // Everything under /api is private and fresh, except the covers: public images the browser may keep for a week, for this session's user only.
    if (c.req.path !== '/api/sonder/poster' && (c.req.path === '/api' || c.req.path.startsWith('/api/'))) h.set('Cache-Control', 'no-store');
    h.delete('Server');
    h.delete('X-Powered-By');
  };
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Refuses any state-changing request whose Origin is not exactly the public origin. A missing Origin is refused. */
export function originCheck(publicOrigin: string): MiddlewareHandler {
  return async (c, next) => {
    if (MUTATING.has(c.req.method) && c.req.header('Origin') !== publicOrigin) {
      return c.json({ error: { code: 'FORBIDDEN_ORIGIN', message: 'Request origin rejected.' } }, 403);
    }
    await next();
  };
}

// --- Client address ---

/** Canonical text of an IP address (IPv4-mapped IPv6 becomes IPv4), or null if it is not one. */
function normalizeIp(raw: string): string | null {
  const value = raw.trim();
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(value);
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(value);
  let ip = value;
  if (dotted) ip = dotted[1]!;
  else if (hex) {
    const hi = parseInt(hex[1]!, 16);
    const lo = parseInt(hex[2]!, 16);
    ip = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return isIP(ip) ? ip : null;
}

type Matcher = (ip: string) => boolean;

/** Throws on an invalid entry. The message names the position only: entries may hold anything. */
function buildMatcher(entries: string[]): Matcher {
  const list = new BlockList();
  entries.forEach((entry, index) => {
    const invalid = () => new Error(`Invalid trusted proxy entry at position ${index + 1}`);
    const parts = entry.trim().split('/');
    if (parts.length > 2) throw invalid();
    const address = normalizeIp(parts[0]!);
    if (!address) throw invalid();
    const mapped = address !== parts[0]!.trim();
    const family = isIP(address) === 4 ? 'ipv4' : 'ipv6';
    if (parts.length === 1) {
      list.addAddress(address, family);
      return;
    }
    if (!/^\d{1,3}$/.test(parts[1]!)) throw invalid();
    // A prefix written against the IPv6 form of a mapped address counts 96 more bits.
    const prefix = Number(parts[1]) - (mapped ? 96 : 0);
    if (prefix < 0 || prefix > (family === 'ipv4' ? 32 : 128)) throw invalid();
    list.addSubnet(address, prefix, family);
  });
  return (ip) => list.check(ip, isIP(ip) === 4 ? 'ipv4' : 'ipv6');
}

const matchers = new Map<string, Matcher>();
/** Builds (and validates) the matcher for a list of trusted proxies; the same list is built once. */
export function trustedProxyMatcher(entries: string[]): Matcher {
  const cacheKey = JSON.stringify(entries);
  let matcher = matchers.get(cacheKey);
  if (!matcher) {
    matcher = buildMatcher(entries);
    matchers.set(cacheKey, matcher);
  }
  return matcher;
}

/** Some proxies write a hop with its port: `1.2.3.4:5678`, `[2001:db8::1]:443` or `[2001:db8::1]`. A bare IPv6 address is left as is. */
function withoutPort(hop: string): string {
  const value = hop.trim();
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(value);
  if (bracketed) return bracketed[1]!;
  const v4 = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(value);
  return v4 ? v4[1]! : value;
}

/**
 * The address of the real client. X-Forwarded-For is read only when the socket peer is a trusted proxy, and walked
 * from the right: each proxy appends the address it saw, so entries on the left can be forged by the client.
 * Anything malformed makes it fall back to the socket peer rather than guess.
 */
export function getClientIp(remoteAddress: string | undefined, xForwardedFor: string | undefined, trustedProxies: string[]): string {
  const isTrusted = trustedProxyMatcher(trustedProxies);
  const remote = remoteAddress ? normalizeIp(remoteAddress) : null;
  if (!remote) return 'unknown';
  if (!xForwardedFor || !isTrusted(remote)) return remote;

  const hops = xForwardedFor.split(',').map(withoutPort);
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = normalizeIp(hops[i]!);
    if (!hop) return remote;
    if (!isTrusted(hop)) return hop;
  }
  // Every hop is a trusted proxy: the request began inside the trusted network.
  return normalizeIp(hops[0]!) ?? remote;
}
