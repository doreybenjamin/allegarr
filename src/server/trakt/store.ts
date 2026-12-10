import { decryptSecret, encryptSecret } from '../auth/crypto.js';
import type { Db } from '../db/index.js';
import { createTraktClient, type TraktDeviceCodes, type TraktTokens } from './client.js';

const ROW = 1;
const accessCtx = (url: string) => `trakt:access:${url}`;
const refreshCtx = (url: string) => `trakt:refresh:${url}`;

interface Row {
  encrypted_access_token: string | null;
  encrypted_refresh_token: string | null;
  token_expires_at: string | null;
  pending_device_code: string | null;
  pending_user_code: string | null;
  pending_verification_url: string | null;
  pending_expires_at: string | null;
  pending_interval: number | null;
  updated_at: string;
}

const getRow = (db: Db) => db.prepare('SELECT * FROM trakt_oauth WHERE id = ?').get(ROW) as Row | undefined;

function ensureRow(db: Db, now: Date): Row {
  const existing = getRow(db);
  if (existing) return existing;
  db.prepare('INSERT INTO trakt_oauth (id, updated_at) VALUES (?, ?)').run(ROW, now.toISOString());
  return getRow(db)!;
}

export interface TraktStatus {
  pending: { userCode: string; verificationUrl: string; expiresAt: string; interval: number } | null;
  connected: boolean;
}

export function traktStatus(db: Db, now = new Date()): TraktStatus {
  const row = getRow(db);
  if (!row) return { pending: null, connected: false };
  const pending =
    row.pending_user_code && row.pending_verification_url && row.pending_expires_at && new Date(row.pending_expires_at) > now
      ? { userCode: row.pending_user_code, verificationUrl: row.pending_verification_url, expiresAt: row.pending_expires_at, interval: row.pending_interval ?? 5 }
      : null;
  return { pending, connected: !!row.encrypted_access_token };
}

export function saveDeviceChallenge(db: Db, codes: TraktDeviceCodes, now = new Date()): TraktStatus {
  ensureRow(db, now);
  const expiresAt = new Date(now.getTime() + codes.expiresIn * 1000).toISOString();
  db.prepare(
    `UPDATE trakt_oauth SET pending_device_code = ?, pending_user_code = ?, pending_verification_url = ?, pending_expires_at = ?, pending_interval = ?, updated_at = ? WHERE id = ?`,
  ).run(codes.deviceCode, codes.userCode, codes.verificationUrl, expiresAt, codes.interval, now.toISOString(), ROW);
  return traktStatus(db, now);
}

export function saveTokens(db: Db, key: Buffer, url: string, tokens: TraktTokens, now = new Date()): void {
  ensureRow(db, now);
  db.prepare(
    `UPDATE trakt_oauth SET encrypted_access_token = ?, encrypted_refresh_token = ?, token_expires_at = ?,
      pending_device_code = NULL, pending_user_code = NULL, pending_verification_url = NULL, pending_expires_at = NULL, pending_interval = NULL, updated_at = ? WHERE id = ?`,
  ).run(encryptSecret(tokens.accessToken, key, accessCtx(url)), encryptSecret(tokens.refreshToken, key, refreshCtx(url)), tokens.expiresAt, now.toISOString(), ROW);
}

export function clearTrakt(db: Db, now = new Date()): void {
  db.prepare('DELETE FROM trakt_oauth WHERE id = ?').run(ROW);
  ensureRow(db, now);
}

export async function readAccessToken(
  db: Db,
  key: Buffer,
  clientId: string,
  clientSecret: string,
  url: string,
  fetchImpl?: typeof fetch,
  now = new Date(),
): Promise<string | null> {
  const row = getRow(db);
  if (!row?.encrypted_access_token || !row.encrypted_refresh_token) return null;
  let access: string;
  let refresh: string;
  try {
    access = decryptSecret(row.encrypted_access_token, key, accessCtx(url));
    refresh = decryptSecret(row.encrypted_refresh_token, key, refreshCtx(url));
  } catch {
    return null;
  }
  const expires = row.token_expires_at ? new Date(row.token_expires_at) : null;
  if (expires && expires.getTime() - now.getTime() > 60_000) return access;
  try {
    const next = await createTraktClient(clientId, clientSecret, fetchImpl).refresh(refresh);
    saveTokens(db, key, url, next, now);
    return next.accessToken;
  } catch {
    return access;
  }
}

export function pendingDeviceCode(db: Db, now = new Date()): string | null {
  const row = getRow(db);
  if (!row?.pending_device_code || !row.pending_expires_at) return null;
  if (new Date(row.pending_expires_at) <= now) return null;
  return row.pending_device_code;
}
