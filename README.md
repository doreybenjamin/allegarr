# Allegarr

Allegarr finds lighter releases of the movies and series already in Radarr and Sonarr, using the quality rules those apps already have, and replaces a file in one click. The current file stays in place while the new one downloads; Radarr or Sonarr removes it when they import the new one.

It is a self-hosted web app: one admin account, SQLite, one Docker image. Behaviour is specified in [the design document](docs/superpowers/specs/2026-11-06-allegarr-design.md).

## What it does

- **Scans your library at night**, in slices, and looks for lighter releases. The scan only searches: it never downloads or deletes anything.
- **Offers up to three choices per title** (space saved, indexer, score, quality, language, seeders), applying the rules already defined in Radarr and Sonarr.
- **Replaces one title per click.** The release is checked again just before the download, and the old file is not touched before the download has finished. If a forced import then fails, the old file may already be gone: Allegarr says so, and the downloaded file stays in the download client.
- **Cleans up qBittorrent seeds, manages tracker ratio and freeleech, and completes catalogues** on request. Every removal takes one title (or one torrent) at a time and is logged. The download of a replacement in progress is never removed.

Nothing starts without a click, except the scan's searches and the automatic qBittorrent cleanup when you turn it on (off by default).

## Screenshots

The real interface, running on the built-in demo: invented titles, and simulated Radarr, Sonarr, qBittorrent, Prowlarr and Tautulli (their versions end in `-demo`). Run it yourself with `pnpm demo`, then sign in with the account written to `.demo/login.txt`.

![Overview: space to save, space already saved, library map and replacements in progress](docs/screenshots/dashboard.png)

**Compare the releases.** Each title lists the lighter versions found, with the space saved, score, indexer and seeders.

![Replacements: two lighter releases for a movie, then a series season](docs/screenshots/scan-results.png)

**Replace one title.** *Replace…* opens a summary; nothing starts until you confirm.

![Confirmation shown before a replacement starts](docs/screenshots/replacement-details.png)

More screens: [a replacement waiting for your decision](docs/screenshots/in-progress.png), [finished replacements](docs/screenshots/history.png), [library cleanup](docs/screenshots/library.png), [connections](docs/screenshots/settings.png), [qBittorrent and Prowlarr settings](docs/screenshots/settings-qbittorrent.png).

## Quick start with Docker

Allegarr needs Docker with the Compose plugin. The script below asks a few questions and writes a `compose.yaml` here; it never overwrites a file and writes no secret.

```bash
bash scripts/docker-setup.sh        # from a clone of this repository
docker compose up -d
```

### Write the `compose.yaml` yourself

No clone? Create a folder, save this as `compose.yaml` in it, then run `docker compose up -d`:

```yaml
services:
  allegarr:
    image: ghcr.io/doreybenjamin/allegarr:v0.1.0  # pin a version rather than latest
    container_name: allegarr
    restart: unless-stopped
    user: "1000:1000"
    ports:
      - "127.0.0.1:8080:8080"                    # this machine only; see the reverse proxy note below
    environment:
      TZ: "Europe/Paris"                         # time zone of the scan window
      ALLEGARR_PUBLIC_ORIGIN: "http://localhost:8080"   # the exact address you open in the browser
    volumes:
      - config:/config                           # database and encryption key

volumes:
  config:
```

What to change:

- **`ALLEGARR_PUBLIC_ORIGIN`**: the address you type in the browser, scheme, host and port included (for example `https://allegarr.example.com` behind a proxy). Requests from another origin are refused.
- **`ports`**: `127.0.0.1:8080:8080` is reachable from this machine only. From another machine, use an HTTPS reverse proxy, or an SSH tunnel (`ssh -L 8080:127.0.0.1:8080 user@server`, then open `http://localhost:8080`). A plain `http://` address other than `localhost` cannot keep you signed in.
- **`TZ`**: your own zone, such as `America/New_York` or `UTC`.
- **Encryption key**: nothing to set. The first start writes `encryption.key` in the `config` volume. To keep it off the database volume, add a `keys` volume mounted on `/keys` and set `ALLEGARR_ENCRYPTION_KEY_FILE: "/keys/allegarr.key"`.

The container runs as user `1000:1000`. If you replace the `config` volume with a folder, give it to that user first (`sudo chown 1000:1000 ./config`), or the start stops on `EACCES`.

[`compose.example.yaml`](compose.example.yaml) is the same file with every option commented, and [Configuration](docs/configuration.md) lists all the variables.

Then open the address you chose and **create the account straight away**: until one exists, anyone who can reach the page can create it. Add Radarr or Sonarr under Settings → Connections (one is enough).

- The image is `ghcr.io/doreybenjamin/allegarr`. Version tags start with `v`, such as `v0.1.0`. Pin one rather than `latest`.
- The app listens on port 8080 and is published on `127.0.0.1` only. Put an HTTPS reverse proxy in front for other machines, and set `ALLEGARR_PUBLIC_ORIGIN` to the address you open.
- The database is in the `config` volume. Back it up, with the encryption key (see [Configuration](docs/configuration.md#encryption-key)).
- **Update:** change the tag, then `docker compose pull && docker compose up -d`. The database is migrated at start.
- **Forgotten password:** `docker compose exec allegarr node dist/server/cli/reset-password.js` (reads the new password from standard input, closes every session; add `--disable-2fa` if needed).

## Security in short

One administrator account (Argon2id, optional TOTP). There is no option that turns authentication off. Every route needs a session except sign-in, first setup and `GET /health`. State-changing requests must carry the expected `Origin`. Secrets are encrypted at rest and never returned by the API or written to logs. Allegarr sends no telemetry: it only talks to the services you configure, and to TMDB and Trakt if you connect them.

## More

- [Configuration](docs/configuration.md): environment variables, reverse proxy, encryption key.
- [Development](docs/development.md): local run, tests, the live probe, publishing.
- [Contributing](CONTRIBUTING.md) and [Security policy](SECURITY.md).
- [Design document](docs/superpowers/specs/2026-11-06-allegarr-design.md): the reference for behaviour.

Built with TypeScript, Node.js 22, Hono, React, Tailwind CSS and SQLite.

## License

Allegarr is licensed under the [Apache License, Version 2.0](LICENSE). Third-party notices are in [`NOTICE`](NOTICE).
