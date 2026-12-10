/**
 * The only requests served without a session. Each entry is "METHOD path", matched exactly.
 * A new exception must be added here with its justification, and the route-coverage test must still pass.
 */
export const PUBLIC_API_ROUTES: readonly string[] = [
  'GET /health', // liveness probe for the container, answers only { status: 'ok' }
  'GET /api/setup/status', // lets the login screen know whether to show first-time setup
  'POST /api/setup', // first-time account creation, open until the account exists, then refused
  'POST /api/auth/login', // there is no session before logging in
];

export const isPublicRoute = (method: string, path: string): boolean => PUBLIC_API_ROUTES.includes(`${method} ${path}`);
