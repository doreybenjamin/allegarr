# Development

Node.js 22.12 or newer (`.node-version` is `22`). Enable Corepack so the pnpm version in `package.json` is used.

```bash
pnpm install        # install dependencies
pnpm dev            # development server with reload (tsx)
pnpm local          # build, then run the compiled server
pnpm probe          # record Radarr/Sonarr responses as fixtures (below)
pnpm build          # compile the server and the web app
pnpm test           # Vitest
pnpm typecheck      # tsc --noEmit
pnpm run audit      # pnpm audit --prod
```

Copy `.env.example` to `.env` (never commit it) and set at least:

```
ALLEGARR_ENCRYPTION_KEY=<output of: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))">
ALLEGARR_PUBLIC_ORIGIN=http://localhost:8080
DATA_DIR=./data
ALLEGARR_TRUSTED_PROXIES=
HOST=127.0.0.1
```

Keep the encryption key: secrets already stored cannot be read with a different one. `pnpm local` builds, then listens on port 8080. `pnpm dev` reloads from `src/`. Open `http://localhost:8080`, create the account (username, password, confirmation; 12 characters minimum), then connect Radarr or Sonarr. Create that account before exposing the port.

## Probe

`pnpm probe` records real Radarr or Sonarr responses as fixtures. It reads the URL and API key from the connection saved in the app (Settings → Connections), using the same `ALLEGARR_ENCRYPTION_KEY` and `DATA_DIR` as the server (from `.env` or the shell). `RADARR_*` and `SONARR_*` are not read. The app must have been started and configured at least once.

Each command talks to a real instance. Run one only when you mean to.

```bash
pnpm probe read   --service radarr --id <id>                  # read-only: movie or series, files, releases
pnpm probe read   --service sonarr --id <id> --season <n>     # season is required for Sonarr
pnpm probe grab   --service radarr --release <number from read> # download a release
pnpm probe import --service radarr --download-id <id>         # manual import
```

`read` changes nothing on the instance. It writes scrubbed fixtures under `tests/fixtures/<service>/` and a local map at `.superpowers/probe/releases.json` (gitignored). `grab` and `import` print the target, the current file size, and the release (title, size, indexer), then wait for a typed confirmation (the first word of the title, or `yes`). Nothing is sent before that. The probe does not call a delete endpoint. Radarr or Sonarr can still replace the current file on import; the prompt says so.


## Publishing

The image is published to `ghcr.io/doreybenjamin/allegarr` on every `v*` tag by [`.github/workflows/publish.yml`](../.github/workflows/publish.yml), after typecheck, tests, and `pnpm run audit`. The tag `latest` moves only when the pushed tag is the highest stable `vX.Y.Z`. [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) runs the same checks on every pull request and every push to `main`.

To publish a version: bump `version` in `package.json` (commit `chore(release): X.Y.Z`), then push the tag `vX.Y.Z`. The publish workflow writes that tag into `package.json` before the image build, so the number shown in the app matches the tag.

A “!” next to the version means a newer stable image tag was seen on GHCR. That check runs only if `ALLEGARR_REGISTRY_TOKEN` is set (a classic GitHub token with `read:packages` only). The check lists tags; it does not pull or upgrade. With no token, nothing is queried. The image has to be readable with that token.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](../CONTRIBUTING.md) and, for a security problem, [SECURITY.md](../SECURITY.md).

Before sending a change, run `pnpm typecheck`, `pnpm test`, and `pnpm run audit`. Commits follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat(scanner): …`, `fix(auth): …`).

Tests must never call a real Radarr or Sonarr instance. A live probe is a manual step and needs an explicit go-ahead each time. Do not commit API keys, passwords, tokens, or `.env` files, and do not log or return API keys.

The design document is the reference for behaviour. If a change contradicts it, update the spec in the same change.

