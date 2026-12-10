import { describe, expect, it } from 'vitest';
import { mapReleases } from '../../../src/server/arr/map.js';
import { fixture } from './helpers.js';

// The recorded answers of the real services: Radarr names its flags, Sonarr packs them in a number.
describe('freeleech in recorded releases', () => {
  it.each(['radarr', 'sonarr'])('reads the flag of every %s release as the service sent it', (service) => {
    const raw = fixture(`${service}/release.json`) as { guid: string; indexerFlags?: unknown }[];
    const flagged = new Set(raw.filter((r) => (Array.isArray(r.indexerFlags) ? r.indexerFlags.includes('G_Freeleech') : r.indexerFlags === 1)).map((r) => r.guid));
    const mapped = mapReleases(raw);
    expect(mapped.length).toBeGreaterThan(0);
    expect(flagged.size).toBeGreaterThan(0);
    for (const release of mapped) expect(release.freeleech, release.guid).toBe(flagged.has(release.guid));
  });
});
