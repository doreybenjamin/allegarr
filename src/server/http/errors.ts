import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { ArrError } from '../arr/http.js';
import { InstanceError, type InstanceErrorCode } from '../arr/instances.js';
import { ReplacementError, type ReplacementErrorCode } from '../replacer/replacer.js';
import { ScannerError, type ScannerErrorCode } from '../scanner/scanner.js';
import { SonderError, type SonderErrorCode } from '../sonder/errors.js';
import { SettingsValidationError } from '../settings.js';
import { TrackerError, type TrackerErrorCode } from '../trackers/store.js';
import type { ApiErrorBody } from '../../shared/types.js';

/** An expected failure with its own status and a English message that is safe to show. */
export class HttpError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    readonly extra: { field?: string; retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function errorResponse(c: Context, status: ContentfulStatusCode, code: string, message: string, extra: { field?: string; retryAfterSeconds?: number } = {}): Response {
  if (extra.retryAfterSeconds) c.header('Retry-After', String(extra.retryAfterSeconds));
  const body: ApiErrorBody = { error: { code, message, ...extra } };
  return c.json(body, status);
}

export const validationError = (field: string | undefined, message?: string) =>
  new HttpError(400, 'VALIDATION', message ?? (field ? `Invalid value for “${field}”.` : 'Invalid request.'), field ? { field } : {});

const INSTANCE_STATUS: Record<InstanceErrorCode, ContentfulStatusCode> = {
  INVALID_URL: 400,
  INVALID_PUBLIC_URL: 400,
  API_KEY_REQUIRED: 400,
  INVALID_API_KEY: 400,
  USERNAME_REQUIRED: 400,
  NOT_CONFIGURED: 404,
  REPLACEMENT_RUNNING: 409,
  DECRYPT_FAILED: 500,
  ENV_DEFINED: 409,
};

const REPLACEMENT_STATUS: Record<ReplacementErrorCode, ContentfulStatusCode> = {
  NOT_FOUND: 404,
  ALREADY_RUNNING: 409,
  CONFIRM_REQUIRED: 409,
  RELEASE_GONE: 409,
  FILE_CHANGED: 409,
  INVALID_STATE: 409,
  CANNOT_FORCE: 409,
  NO_CONNECTOR: 503,
};

const SCANNER_STATUS: Record<ScannerErrorCode, ContentfulStatusCode> = {
  NOT_FOUND: 404,
  NOT_RUNNING: 409,
  TOO_SOON: 429,
  REPLACEMENT_RUNNING: 409,
  GONE_UNCONFIRMED: 409,
  MANUAL_RUNNING: 409,
  NIGHT_RUNNING: 409,
  PAUSED: 409,
  NO_CONNECTOR: 503,
};

const TRACKER_STATUS: Record<TrackerErrorCode, ContentfulStatusCode> = { NOT_FOUND: 404, NAME_REQUIRED: 400, NAME_TAKEN: 409, INVALID_DATES: 400, INVALID_RATIO: 400 };

const SONDER_STATUS: Record<SonderErrorCode, ContentfulStatusCode> = {
  NOT_CONFIGURED: 404,
  UNKNOWN_NETWORK: 404,
  UNKNOWN_TITLE: 400,
  ALREADY_PRESENT: 409,
  ADD_FAILED: 502,
  NOT_FOUND: 404,
  RELEASE_GONE: 409,
  ALREADY_GRABBED: 409,
  HAS_DOWNLOAD: 409,
  ALREADY_FOLLOWED: 409,
  NOT_ONGOING: 409,
  FOLLOW_FAILED: 502,
  NO_CONNECTOR: 503,
  TMDB: 502,
  EMPTY_SELECTION: 400,
  TOO_MANY: 400,
  NOT_RETRYABLE: 409,
  BUSY: 409,
};

/** Parses a JSON body. Messages never echo the received values: they may hold secrets. */
export async function readJson<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw validationError(undefined, 'Invalid request body.');
  }
  return parseWith(schema, raw);
}

export function parseWith<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  // Unknown keys are client-chosen text, so they are not echoed back.
  if (issue.code === 'unrecognized_keys') throw validationError(undefined, 'Unknown field.');
  throw validationError(issue.path.join('.') || undefined);
}

export function handleError(err: Error, c: Context): Response {
  if (err instanceof HttpError) return errorResponse(c, err.status, err.code, err.message, err.extra);
  if (err instanceof InstanceError) return errorResponse(c, INSTANCE_STATUS[err.code], err.code, err.message);
  if (err instanceof TrackerError) return errorResponse(c, TRACKER_STATUS[err.code], err.code, err.message);
  if (err instanceof ReplacementError) return errorResponse(c, REPLACEMENT_STATUS[err.code], err.code, err.message);
  if (err instanceof ScannerError) {
    return errorResponse(c, SCANNER_STATUS[err.code], err.code, err.message, err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {});
  }
  // The service did not answer or refused: its short English message is made to be shown.
  if (err instanceof SonderError) return errorResponse(c, SONDER_STATUS[err.code], err.code, err.message);
  if (err instanceof ArrError) return errorResponse(c, 502, 'SERVICE_ERROR', err.message);
  if (err instanceof SettingsValidationError) return errorResponse(c, 400, 'VALIDATION', `Invalid value for setting “${err.field}”.`, { field: err.field });
  // The class and the route pattern only: messages, bodies and cookies may carry secrets.
  const route = c.req.matchedRoutes.at(-1)?.path ?? '?';
  console.error(`[http] unexpected ${err?.constructor?.name ?? 'error'} on ${c.req.method} ${route}`);
  return errorResponse(c, 500, 'INTERNAL', 'An internal error occurred.');
}
