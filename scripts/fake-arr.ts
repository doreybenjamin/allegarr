// A local stand-in for Radarr or Sonarr, for trying the connection screen by hand. Run with `pnpm tsx scripts/fake-arr.ts [port]`.
// It answers one request only: GET /api/v3/system/status with the key `fake-key`. Nothing else, and it never calls out.
import { createServer } from 'node:http';

const KEY = 'fake-key';
const port = Number(process.argv[2] ?? 7878);

const server = createServer((req, res) => {
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'GET' || req.url !== '/api/v3/system/status') return json(404, { message: 'Not Found' });
  if (req.headers['x-api-key'] !== KEY) return json(401, { error: 'Unauthorized' });
  json(200, { version: '5.0.0' });
});

server.listen(port, '127.0.0.1', () => console.log(`Fake Radarr/Sonarr on http://127.0.0.1:${port} (key: ${KEY})`));
