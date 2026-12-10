import { describe, expect, it } from 'vitest';
import { upsertInstance } from '../../../src/server/arr/instances.js';
import { titlePage } from '../../../src/server/sonder/open.js';
import { KEY, dbWithAccount } from '../auth/helpers.js';

async function world(publicUrl?: string, slug: unknown = 'silo-2023') {
  const db = await dbWithAccount();
  upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', apiKey: 'ARR-KEY', ...(publicUrl !== undefined ? { publicUrl } : {}) });
  const fetchImpl = (async (input: string) => (new URL(String(input)).pathname === '/api/v3/series/3' ? Response.json({ id: 3, titleSlug: slug }) : new Response('no', { status: 404 }))) as unknown as typeof fetch;
  return { db, page: () => titlePage(db, KEY, 'sonarr', 3, fetchImpl) };
}

describe('titlePage', () => {
  it('points at the public address when there is one, else at the connection', async () => {
    expect(await (await world('https://tv.example.net/sonarr/')).page()).toBe('https://tv.example.net/sonarr/series/silo-2023');
    expect(await (await world()).page()).toBe('http://sonarr:8989/series/silo-2023');
  });

  it('refuses a slug that is not one', async () => {
    await expect((await world(undefined, '../../x?y')).page()).rejects.toThrow(/unexpected/i);
  });

  it('refuses a public address with credentials, and an empty one clears it', async () => {
    const { db } = await world('https://tv.example.net');
    expect(() => upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', publicUrl: 'https://u:p@tv.example.net' })).toThrow(/browser address/);
    expect(upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989' }).publicUrl).toBe('https://tv.example.net');
    expect(upsertInstance(db, KEY, { service: 'sonarr', baseUrl: 'http://sonarr:8989', publicUrl: '' }).publicUrl).toBeNull();
  });
});
