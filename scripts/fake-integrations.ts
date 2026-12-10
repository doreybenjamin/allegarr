// Local stand-ins for qBittorrent and Prowlarr, for trying their connection screens by hand.
// Run with `pnpm tsx scripts/fake-integrations.ts [qbit-port] [prowlarr-port]`. Every name is invented, and nothing calls out.
// qBittorrent: user `demo`, password `fake-password`. Prowlarr: key `fake-key`.
import { createServer } from 'node:http';

const GB = 1024 ** 3;
const qbitPort = Number(process.argv[2] ?? 8081);
const prowlarrPort = Number(process.argv[3] ?? 9696);

const DAY = 86_400;
// Invented torrents, to see the cleanup page: three ready, one too young, one of another category.
const TORRENTS = [
  { hash: 'a'.repeat(40), name: 'Les.Marees.de.Fer.2021.MULTi.2160p.BluRay.x265-EXEMPLE', size: 41 * GB, progress: 1, seeding_time: 64 * DAY, ratio: 3.42, category: 'radarr', tracker: 'https://nord.example/announce/FAKE' },
  { hash: 'b'.repeat(40), name: 'Ombres.sur.Lisbonne.1991.MULTi.1080p.WEB-DL.x264-EXEMPLE', size: 9 * GB, progress: 1, seeding_time: 38 * DAY, ratio: 0.81, category: 'radarr', tracker: 'https://quai.example/announce/FAKE' },
  { hash: 'c'.repeat(40), name: 'Le.Dernier.Phare.S02.MULTi.1080p.WEB-DL.x265-EXEMPLE', size: 22 * GB, progress: 1, seeding_time: 31 * DAY, ratio: 1.05, category: 'sonarr', tracker: '' },
  { hash: 'd'.repeat(40), name: 'Trop.Jeune.2024.1080p', size: 5 * GB, progress: 1, seeding_time: 4 * DAY, ratio: 0.1, category: 'radarr', tracker: '' },
  { hash: 'e'.repeat(40), name: 'debian-13.iso', size: GB, progress: 1, seeding_time: 400 * DAY, ratio: 12, category: 'linux', tracker: '' },
];

const qbit = createServer((req, res) => {
  const send = (status: number, body: string, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'Content-Type': 'text/plain', ...headers });
    res.end(body);
  };
  const path = (req.url ?? '').split('?')[0];
  if (req.method === 'POST' && path === '/api/v2/auth/login') {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const form = new URLSearchParams(raw);
      const ok = form.get('username') === 'demo' && form.get('password') === 'fake-password';
      send(200, ok ? 'Ok.' : 'Fails.', ok ? { 'Set-Cookie': 'SID=fake-session; HttpOnly; path=/' } : {});
    });
    return;
  }
  if (!(req.headers.cookie ?? '').includes('SID=fake-session')) return send(403, 'Forbidden');
  if (req.method === 'GET' && path === '/api/v2/app/version') return send(200, 'v5.0.2');
  if (req.method === 'GET' && path === '/api/v2/torrents/info') {
    const hashes = new URL(req.url ?? '', 'http://x').searchParams.get('hashes');
    return send(200, JSON.stringify(hashes ? TORRENTS.filter((t) => t.hash === hashes) : TORRENTS), { 'Content-Type': 'application/json' });
  }
  if (req.method === 'POST' && path === '/api/v2/torrents/delete') {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const hash = new URLSearchParams(raw).get('hashes');
      const at = TORRENTS.findIndex((t) => t.hash === hash);
      if (at >= 0) TORRENTS.splice(at, 1);
      send(200, '');
    });
    return;
  }
  if (req.method === 'GET' && path === '/api/v2/sync/maindata') {
    return send(200, JSON.stringify({ rid: 1, full_update: true, torrents: {}, server_state: { free_space_on_disk: 286 * GB } }), { 'Content-Type': 'application/json' });
  }
  send(404, 'Not Found');
});

const INDEXERS = [
  { id: 1, name: 'NORD', enable: true, protocol: 'torrent', privacy: 'private' },
  { id: 2, name: 'Atelier', enable: true, protocol: 'torrent', privacy: 'private' },
  { id: 3, name: 'Quai Neuf', enable: true, protocol: 'torrent', privacy: 'semiPrivate' },
  { id: 4, name: 'UN-INDEXEUR-AU-NOM-TRES-LONG', enable: false, protocol: 'torrent', privacy: 'private' },
  { id: 5, name: 'Place publique', enable: true, protocol: 'torrent', privacy: 'public' },
];

const prowlarr = createServer((req, res) => {
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.headers['x-api-key'] !== 'fake-key') return json(401, { error: 'Unauthorized' });
  if (req.method === 'GET' && req.url === '/api/v1/system/status') return json(200, { appName: 'Prowlarr', version: '1.30.2.4939' });
  if (req.method === 'GET' && req.url === '/api/v1/indexer') return json(200, INDEXERS);
  json(404, { message: 'Not Found' });
});

qbit.listen(qbitPort, '127.0.0.1', () => console.log(`Fake qBittorrent on http://127.0.0.1:${qbitPort} (demo / fake-password)`));
prowlarr.listen(prowlarrPort, '127.0.0.1', () => console.log(`Fake Prowlarr on http://127.0.0.1:${prowlarrPort} (key: fake-key)`));
