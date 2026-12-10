import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie } from 'hono/cookie';
import { validateSession } from '../auth/sessions.js';
import { registerApiRoutes } from './api-routes.js';
import { registerAuthRoutes, SESSION_COOKIE } from './auth-routes.js';
import { registerCleanupRoutes } from './cleanup-routes.js';
import { registerIntegrationRoutes } from './integration-routes.js';
import { registerLibraryCleanupRoutes } from './library-cleanup-routes.js';
import { registerLibraryRoutes } from './library-routes.js';
import { registerSonderRoutes } from './sonder-routes.js';
import { errorResponse, handleError } from './errors.js';
import { isPublicRoute } from './public-routes.js';
import { serveWeb } from './static.js';
import { getClientIp, originCheck, securityHeaders, trustedProxyMatcher } from './security.js';
import type { AppDeps, AppEnv, HttpContext } from './types.js';

export type { AppDeps } from './types.js';
export type App = Hono<AppEnv>;

const MAX_BODY_BYTES = 64 * 1024;

/** The Node server's view of the connection; absent when the app is called without a server (tests). */
const nodeRemoteAddress: NonNullable<AppDeps['getRemoteAddress']> = (c) => {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    return undefined;
  }
};

/** Builds the whole HTTP application. It never listens on a port: the caller serves it. */
export function createApp(deps: AppDeps): App {
  // Fails at start-up on a bad entry rather than at the first request.
  trustedProxyMatcher(deps.trustedProxies);
  const publicOrigin = new URL(deps.publicOrigin).origin;
  const getRemote = deps.getRemoteAddress ?? nodeRemoteAddress;

  const ctx: HttpContext = {
    db: deps.db,
    key: deps.encryptionKey,
    now: deps.now ?? (() => new Date()),
    clientIp: (c) => getClientIp(getRemote(c), c.req.header('X-Forwarded-For'), deps.trustedProxies),
    fetchImpl: deps.fetchImpl,
    isReplacementRunning: deps.isReplacementRunning,
    scanner: deps.scanner,
    replacer: deps.replacer,
    sonder: deps.sonder,
    timeZone: deps.timeZone,
    onConnectionSaved: deps.onConnectionSaved ?? (() => undefined),
    newerVersion: deps.newerVersion ?? (() => null),
    registryToken: deps.registryToken ?? null,
  };

  const app = new Hono<AppEnv>();

  app.use('*', securityHeaders());
  // Before everything else, the session lookup included.
  app.use('*', originCheck(publicOrigin));

  // Every API route needs a session unless it is declared in PUBLIC_API_ROUTES. Unknown paths are covered too.
  app.use('/api/*', async (c, next) => {
    if (isPublicRoute(c.req.method, c.req.path)) return next();
    const token = getCookie(c, SESSION_COOKIE);
    const session = token ? validateSession(ctx.db, token, ctx.now()) : null;
    if (!session) return errorResponse(c, 401, 'UNAUTHENTICATED', 'Sign-in required.');
    c.set('sessionId', session.id);
    return next();
  });
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => errorResponse(c, 413, 'PAYLOAD_TOO_LARGE', 'The request is too large.'),
    }),
  );

  app.get('/health', (c) => c.json({ status: 'ok' }));
  registerAuthRoutes(app, ctx);
  registerApiRoutes(app, ctx);
  registerLibraryRoutes(app, ctx);
  registerIntegrationRoutes(app, ctx);
  registerCleanupRoutes(app, ctx);
  registerLibraryCleanupRoutes(app, ctx);
  registerSonderRoutes(app, ctx);

  // Runs inside the middleware chain, so the security headers apply to static responses too.
  app.notFound(async (c) => {
    const web = deps.webRoot ? await serveWeb(c, deps.webRoot) : null;
    return web ?? errorResponse(c, 404, 'NOT_FOUND', 'Resource not found.');
  });
  app.onError(handleError);
  return app;
}
