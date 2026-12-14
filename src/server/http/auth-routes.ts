import type { Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { audit } from '../auth/audit.js';
import { issueDeviceToken } from '../auth/device.js';
import { AuthError, SecondFactorError } from '../auth/errors.js';
import { authenticate } from '../auth/login.js';
import { MAX_PASSWORD_LENGTH, PasswordPolicyError } from '../auth/password.js';
import { ABSOLUTE_EXPIRY_MS, createSession, listSessions, revokeAllSessions, revokeOtherSessions, revokeSession, validateSession } from '../auth/sessions.js';
import { changePassword, confirmPassword, createAccount, getAccount } from '../auth/setup.js';
import { beginTotpEnrollment, confirmTotpEnrollment, disableTotp } from '../auth/totp.js';
import type { MeResponse, OkResponse, SessionsResponse, SetupStatusResponse, TotpEnrollmentResponse } from '../../shared/types.js';
import { errorResponse, HttpError, readJson, validationError } from './errors.js';
import type { AppEnv, HttpContext } from './types.js';

export const SESSION_COOKIE = '__Host-allegarr_session';
const DEVICE_COOKIE = '__Host-allegarr_device';
const DEVICE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
const OK: OkResponse = { ok: true };

const password = z.string().max(MAX_PASSWORD_LENGTH);
const loginBody = z.object({ username: z.string().max(64), password, code: z.string().max(64).optional() }).strict();
const setupBody = z.object({ username: z.string().trim().min(1).max(64), password }).strict();
const changePasswordBody = z.object({ current: password, next: password }).strict();
const beginBody = z.object({ confirmPassword: password }).strict();
const confirmBody = z.object({ code: z.string().max(64) }).strict();
const disableBody = z.object({ password, code: z.string().min(1).max(64) }).strict();

function startSession(c: Context, ctx: HttpContext, ip: string): void {
  const { token } = createSession(ctx.db, ctx.now(), { ip, userAgent: c.req.header('User-Agent')?.slice(0, 256) });
  const cookie = { httpOnly: true, secure: true, sameSite: 'Strict', path: '/' } as const;
  setCookie(c, SESSION_COOKIE, token, { ...cookie, maxAge: ABSOLUTE_EXPIRY_MS / 1000 });
  const device = issueDeviceToken(ctx.db, ctx.key);
  if (device) setCookie(c, DEVICE_COOKIE, device, { ...cookie, maxAge: DEVICE_COOKIE_MAX_AGE });
}

const clearSessionCookie = (c: Context) => deleteCookie(c, SESSION_COOKIE, { path: '/', secure: true });

/** A wrong password and a lockout look alike on purpose; the delay, when there is one, tells the user to wait. */
function passwordRefused(e: unknown): never {
  if (e instanceof SecondFactorError) {
    throw new HttpError(403, 'INVALID_CODE', 'Invalid code or too many attempts.', e.retryAfterSeconds ? { retryAfterSeconds: e.retryAfterSeconds } : {});
  }
  if (e instanceof AuthError) {
    throw new HttpError(403, 'INVALID_PASSWORD', 'Incorrect password or too many attempts.', e.retryAfterSeconds ? { retryAfterSeconds: e.retryAfterSeconds } : {});
  }
  throw e;
}

export function registerAuthRoutes(app: Hono<AppEnv>, ctx: HttpContext): void {
  const { db, key } = ctx;

  app.get('/api/setup/status', (c) => c.json({ needsSetup: !getAccount(db)?.password_hash } satisfies SetupStatusResponse));

  app.post('/api/setup', async (c) => {
    const body = await readJson(c, setupBody);
    const ip = ctx.clientIp(c);
    try {
      await createAccount(db, { ...body, now: ctx.now() });
    } catch (e) {
      if (e instanceof PasswordPolicyError) throw validationError('password', 'Password must be 12 to 1024 characters.');
      if (e instanceof AuthError) throw new HttpError(403, 'SETUP_CLOSED', 'The account already exists.');
      throw e;
    }
    startSession(c, ctx, ip);
    return c.json(OK);
  });

  app.post('/api/auth/login', async (c) => {
    const body = await readJson(c, loginBody);
    const ip = ctx.clientIp(c);
    const result = await authenticate(db, key, { ...body, ip, now: ctx.now(), device: getCookie(c, DEVICE_COOKIE) });
    if (!result.ok) {
      return errorResponse(c, 401, 'INVALID_CREDENTIALS', 'Invalid credentials.', result.retryAfterSeconds ? { retryAfterSeconds: result.retryAfterSeconds } : {});
    }
    // A new session at every login; the one this browser presented, if any, is dropped.
    const previous = getCookie(c, SESSION_COOKIE);
    const old = previous ? validateSession(db, previous, ctx.now()) : null;
    if (old) revokeSession(db, old.id);
    startSession(c, ctx, ip);
    return c.json(OK);
  });

  app.post('/api/auth/logout', (c) => {
    revokeSession(db, c.get('sessionId'));
    audit(db, 'logout', {}, ctx.now());
    clearSessionCookie(c);
    return c.json(OK);
  });

  app.get('/api/auth/me', (c) => {
    const account = getAccount(db) as unknown as { username: string; totp_enabled: number };
    return c.json({ username: account.username, totpEnabled: account.totp_enabled === 1, sessionId: c.get('sessionId') } satisfies MeResponse);
  });

  app.post('/api/auth/password', async (c) => {
    const body = await readJson(c, changePasswordBody);
    try {
      await changePassword(db, { ...body, now: ctx.now() });
    } catch (e) {
      if (e instanceof PasswordPolicyError) throw validationError('next', 'New password must be 12 to 1024 characters.');
      passwordRefused(e);
    }
    // Every session is closed, this one included: the user signs in again with the new password.
    clearSessionCookie(c);
    return c.json(OK);
  });

  app.get('/api/auth/sessions', (c) => {
    const current = c.get('sessionId');
    return c.json({ sessions: listSessions(db).map((s) => ({ ...s, current: s.id === current })) } satisfies SessionsResponse);
  });

  app.delete('/api/auth/sessions', (c) => {
    revokeAllSessions(db);
    audit(db, 'session_revoked', { scope: 'all' }, ctx.now());
    clearSessionCookie(c);
    return c.json(OK);
  });

  app.delete('/api/auth/sessions/:id', (c) => {
    const raw = c.req.param('id');
    if (!/^\d{1,15}$/.test(raw)) throw validationError('id');
    const id = Number(raw);
    if (!listSessions(db).some((s) => s.id === id)) throw new HttpError(404, 'NOT_FOUND', 'Session not found.');
    revokeSession(db, id);
    audit(db, 'session_revoked', { scope: 'one' }, ctx.now());
    if (id === c.get('sessionId')) clearSessionCookie(c);
    return c.json(OK);
  });

  app.post('/api/auth/totp/begin', async (c) => {
    // The password is asked again: a stolen session alone must not be able to enroll its own second factor.
    const body = await readJson(c, beginBody);
    try {
      await confirmPassword(db, body.confirmPassword, ctx.now());
    } catch (e) {
      passwordRefused(e);
    }
    try {
      return c.json((await beginTotpEnrollment(db, key)) satisfies TotpEnrollmentResponse);
    } catch (e) {
      if (e instanceof AuthError) throw new HttpError(409, 'TOTP_UNAVAILABLE', 'Two-factor authentication is already enabled.');
      throw e;
    }
  });

  app.post('/api/auth/totp/confirm', async (c) => {
    const body = await readJson(c, confirmBody);
    try {
      await confirmTotpEnrollment(db, key, { code: body.code, now: ctx.now() });
    } catch (e) {
      if (e instanceof AuthError) throw new HttpError(400, 'INVALID_CODE', 'Invalid code, or no enrollment in progress.');
      throw e;
    }
    // A session opened with the password alone, before the second factor, must not outlive it.
    revokeOtherSessions(db, c.get('sessionId'));
    return c.json(OK);
  });

  app.post('/api/auth/totp/disable', async (c) => {
    const body = await readJson(c, disableBody);
    try {
      await disableTotp(db, key, { password: body.password, code: body.code, now: ctx.now() });
    } catch (e) {
      passwordRefused(e);
    }
    return c.json(OK);
  });
}
