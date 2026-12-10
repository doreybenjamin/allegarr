// `pnpm demo`: rebuilds the demo in `.demo/`, starts the simulated services and Allegarr on 127.0.0.1. Nothing of the shell or
// of `.env` is read, so a demo can never reach a real Radarr, Sonarr or qBittorrent. Stop it with Ctrl+C.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../src/server/main.js';
import { buildDemo } from './build.js';
import { keepFetchLocal, startFakeServices } from './services.js';

const PORT = 18090;
const origin = `http://localhost:${PORT}`;
const dir = fileURLToPath(new URL('../../.demo', import.meta.url));

const services = await startFakeServices({ radarr: 17878, sonarr: 18989, qbittorrent: 18081, prowlarr: 19696, tautulli: 18181, plex: 18400, tmdb: 18500 });
keepFetchLocal(services.urls);
const { username, password } = await buildDemo(dir, services.urls, new Date());
writeFileSync(join(dir, 'login.txt'), `${origin}\n${username}\n${password}\n`);
await startServer({ DATA_DIR: dir, PORT: String(PORT), HOST: '127.0.0.1', ALLEGARR_PUBLIC_ORIGIN: origin, TZ: 'UTC' });
console.log(`Demo ready: ${origin}\nSign in as "${username}" with the password on the third line of .demo/login.txt.\nRadarr, Sonarr, qBittorrent, Prowlarr, Tautulli, Plex and TMDB are simulated and read only.`);
