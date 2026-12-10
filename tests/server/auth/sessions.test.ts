import { describe, expect, it } from 'vitest';
import { createSession, listSessions, revokeAllSessions, revokeSession, validateSession } from '../../../src/server/auth/sessions.js';
import { openDb } from '../../../src/server/db/index.js';
import { T0, at } from './helpers.js';

const DAY = 86400;

describe('sessions', () => {
  it('stores only the session token hash', () => {
    const db = openDb(':memory:');
    const { token } = createSession(db, T0);
    const rows = db.prepare('SELECT * FROM sessions').all() as { token_hash: string }[];
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(rows[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(token.length).toBeGreaterThanOrEqual(43);
  });

  it('issues distinct tokens', () => {
    const db = openDb(':memory:');
    expect(createSession(db, T0).token).not.toBe(createSession(db, T0).token);
  });

  it('validates a live token and rejects unknown ones', () => {
    const db = openDb(':memory:');
    const { token, id } = createSession(db, T0);
    expect(validateSession(db, token, at(T0, 60))).toEqual({ id });
    expect(validateSession(db, 'nope', at(T0, 60))).toBeNull();
    expect(validateSession(db, '', at(T0, 60))).toBeNull();
  });

  it('expires after 7 idle days', () => {
    const db = openDb(':memory:');
    const { token } = createSession(db, T0);
    expect(validateSession(db, token, at(T0, 7 * DAY - 1))).not.toBeNull();
    // That use refreshed last_seen_at, so idle time restarts from there.
    expect(validateSession(db, token, at(T0, 14 * DAY - 2))).not.toBeNull();
    expect(validateSession(db, token, at(T0, 21 * DAY - 1))).toBeNull();
  });

  it('expires at 30 days at most, even with regular use', () => {
    const db = openDb(':memory:');
    const { token } = createSession(db, T0);
    for (let d = 1; d <= 29; d++) expect(validateSession(db, token, at(T0, d * DAY))).not.toBeNull();
    expect(validateSession(db, token, at(T0, 31 * DAY))).toBeNull();
    expect(db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  });

  it('refreshes last_seen_at on use', () => {
    const db = openDb(':memory:');
    const { token } = createSession(db, T0);
    validateSession(db, token, at(T0, 3600));
    expect((db.prepare('SELECT last_seen_at AS t FROM sessions').get() as { t: string }).t).toBe(at(T0, 3600).toISOString());
  });

  it('deletes other expired rows when validating', () => {
    const db = openDb(':memory:');
    createSession(db, T0);
    const live = createSession(db, at(T0, 8 * DAY));
    validateSession(db, live.token, at(T0, 8 * DAY + 1));
    expect(db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 1 });
  });

  it('lists, revokes one and revokes all without exposing hashes', () => {
    const db = openDb(':memory:');
    const a = createSession(db, T0, { ip: '203.0.113.1', userAgent: 'UA' });
    const b = createSession(db, T0);
    const list = listSessions(db);
    expect(list).toHaveLength(2);
    expect(list.find((s) => s.id === a.id)).toMatchObject({ ip: '203.0.113.1', userAgent: 'UA' });
    expect(JSON.stringify(list)).not.toMatch(/token/i);
    revokeSession(db, a.id);
    expect(validateSession(db, a.token, T0)).toBeNull();
    expect(validateSession(db, b.token, T0)).not.toBeNull();
    revokeAllSessions(db);
    expect(listSessions(db)).toEqual([]);
  });
});
