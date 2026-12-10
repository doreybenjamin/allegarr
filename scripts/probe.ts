// Manual real-API probe. Run with `pnpm probe <read|grab|import> ...`.
// Reads the address and key from the connection saved in the application's database
// (ALLEGARR_ENCRYPTION_KEY and DATA_DIR, from .env or the shell). RADARR_*/SONARR_* are not read.
// Never run by tests and never against a real instance without the user's explicit go-ahead.
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { grabCommand, importCommand, parseCount, readCommand, type ProbeContext, type Service } from './probe-commands.js';
import { resolveCredentials } from './probe-credentials.js';

const USAGE = `Usage:
  pnpm probe read   --service radarr|sonarr --id <id> [--season <n>]   (season required for sonarr)
  pnpm probe grab   --service radarr|sonarr --release <number from read>
  pnpm probe import --service radarr|sonarr --download-id <id>`;

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      service: { type: 'string' },
      id: { type: 'string' },
      season: { type: 'string' },
      release: { type: 'string' },
      'download-id': { type: 'string' },
    },
  });
  const command = positionals[0];
  const service = values.service;
  if (service !== 'radarr' && service !== 'sonarr') return fail(USAGE);

  const { baseUrl, apiKey } = resolveCredentials(process.env, service);

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ctx: ProbeContext = {
    service: service as Service,
    baseUrl,
    apiKey,
    fetch,
    prompt: (q) => rl.question(q),
    log: (l) => console.log(l),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
    fixturesDir: `tests/fixtures/${service}`,
    mappingFile: '.superpowers/probe/releases.json',
    pollIntervalMs: 30_000,
    maxPollMs: 30 * 60_000,
  };
  const int = (v: string | undefined, name: string) => parseCount(v) ?? fail(`--${name} must be a number`);

  try {
    if (command === 'read') {
      await readCommand(ctx, {
        id: int(values.id, 'id'),
        ...(values.season !== undefined ? { season: int(values.season, 'season') } : {}),
      });
    } else if (command === 'grab') {
      await grabCommand(ctx, { release: int(values.release, 'release') });
    } else if (command === 'import') {
      if (!values['download-id']) return fail(USAGE);
      await importCommand(ctx, { downloadId: values['download-id'] });
    } else {
      fail(USAGE);
    }
  } finally {
    rl.close();
  }
}

main().catch((e: unknown) => fail(e instanceof Error ? e.message : 'Unexpected error'));
