# Allegarr

Allegarr finds lighter releases of the movies and series already in Radarr and Sonarr, using the quality rules those apps already have, and replaces a file in one click. The current file stays in place while the new one downloads; Radarr or Sonarr removes it when they import the new one.

It is a self-hosted web app: one admin account, SQLite, one Docker image. Behaviour is specified in [the design document](docs/superpowers/specs/2026-11-06-allegarr-design.md).

## Why not just search in Radarr?

Radarr and Sonarr are built to upgrade a library, not to slim it down: nothing tells you which titles could weigh less. Doing it by hand means doing this for one title after another:

| By hand, in Radarr or Sonarr | With Allegarr |
|---|---|
| Guess which titles are worth a look | The whole library is listed by space to gain, biggest first |
| Open a title, click the search icon, wait for the indexers | The searches ran during the night: the results are already there |
| Compare size, score, quality, language and seeders by eye, and skip rejected releases | Up to three releases per title, already filtered by your quality profiles and ranked |
| Check what the download costs on your tracker ratio | Freeleech and the effect on your ratio are written on the choice |
| Grab, then force the import when the lighter file is "not an upgrade" | One click: Allegarr checks the release again, follows the download, checks the received file and imports it, or asks you when something does not match |

## What it does

- **Finds the lighter releases for you.** The library is scanned at night, in slices. The scan only searches: it never downloads or deletes anything.
- **Offers the best choices of each title** (space saved, indexer, score, quality, language, seeders), applying the rules already defined in Radarr and Sonarr.
- **Replaces one title per click.** The release is checked again just before the download, and the old file is not touched before the download has finished. If a forced import then fails, the old file may already be gone: Allegarr says so, and the downloaded file stays in the download client.
- **Cleans the library** of what almost everyone watched (Tautulli) or what you rated poorly (Plex, Trakt).
- **Completes the catalogue of a streaming network** (TMDB): what you have, what is missing, what it would weigh, and the lightest releases for it.
- **Cleans up qBittorrent seeds** and manages tracker ratio and freeleech. Every removal takes one title (or one torrent) at a time and is logged. The download of a replacement in progress is never removed.

Nothing starts without a click, except the scan's searches and the automatic qBittorrent cleanup when you turn it on (off by default).

## Screenshots

The real interface, running on the built-in demo: invented titles and covers, and simulated Radarr, Sonarr, qBittorrent, Prowlarr, Tautulli, Plex and TMDB. Run it yourself with `pnpm demo`, then sign in with the account written to `.demo/login.txt`.

![Overview: space to save, space already saved, library map and replacements in progress](docs/screenshots/dashboard.png)

### The best releases, already found

Titles sorted by space to gain. Each one lists up to three releases, with the space saved, score, seeders, freeleech and the effect on your ratio.

![Replacements: three ranked releases for a movie, then a series season](docs/screenshots/scan-results.png)

*Replace…* opens a summary; nothing starts until you confirm.

![Confirmation shown before a replacement starts](docs/screenshots/replacement-details.png)

## Know what you can let go

Allegarr reads what your household watched and what you rated, then lists the titles already in Radarr and Sonarr that are only taking up space, heaviest first.

- **Watched by several people (Tautulli).** Each title shows who watched it. The list proposes by default what all your accounts but one have watched; you choose which accounts count, and how many of them must have seen a title. A view counts from 85 % (adjustable) or when marked watched. A series is proposed as a whole.
- **Rated poorly (Plex, Trakt).** What you rated 4 out of 10 or less (adjustable). Only your own ratings count, never the public score.

Removing is one title per click, after a confirmation. The files are deleted only if you tick the box, and another box stops lists from bringing the title back.

![Library: titles watched by almost every account, with who watched them and their weight](docs/screenshots/library.png)

![Library: poorly rated titles, with their Plex rating and weight](docs/screenshots/library-rated.png)

## See what you could add, before downloading

Completion compares your library with the catalogue of the streaming networks you follow (Apple TV+, Disney+, HBO Max, Netflix, Paramount+, Prime Video), using TMDB.

1. **Where you stand:** the share of each network you already have, and the space it takes.
2. **What it would cost:** pick the missing titles and their quality profile. Allegarr adds them to Radarr or Sonarr without monitoring or searching there, then looks for their lightest releases itself and totals the weight.
3. **What would be left:** the free space on your download disk afterwards, while the copy seeds and once it is gone.
4. **Download when you decide:** one release, one click.

Movies are listed from each network's catalogue in the country you choose in *Settings → Completion* (France by default); series are not tied to a country.

![Completion: three followed networks with their completion and the space still needed](docs/screenshots/completion.png)

![Completion: three releases for a missing movie, with size, quality, seeders and ratio](docs/screenshots/completion-releases.png)

## Connections

Everything is set up under *Settings → Connections*. Only Radarr or Sonarr is required; each other service unlocks one thing.

| Service | What Allegarr uses it for | What you enter |
|---|---|---|
| Radarr, Sonarr | The library, the quality rules, the downloads | Address and API key |
| qBittorrent | Free disk space, finished torrents to clean up | Address, username, password |
| Prowlarr | The list of your indexers | Address and API key |
| Tautulli | Who watched what | Address and API key |
| Plex | Your ratings | Address and token |
| Trakt | Your ratings | Client ID and secret of your API app, then a code to link the account |
| TMDB | Network catalogues for Completion | API key |

More screens: [a replacement waiting for your decision](docs/screenshots/in-progress.png), [finished replacements](docs/screenshots/history.png), [connections](docs/screenshots/settings.png), [qBittorrent and Prowlarr settings](docs/screenshots/settings-qbittorrent.png).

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

The container runs as user `1000:1000` and never as root, so it cannot change the owner of a mounted folder. The `config` volume above needs nothing. If you use a folder of your own instead (`./config:/config`, or a volume bound to a folder with `driver_opts`), create it for that user **before** the first start, or the start stops with "cannot write":

```bash
mkdir -p config && sudo chown -R 1000:1000 config
```

[`compose.example.yaml`](compose.example.yaml) is the same file with every option commented, and [Configuration](docs/configuration.md) lists all the variables.

Then open the address you chose and **create the account straight away**: until one exists, anyone who can reach the page can create it. Add Radarr or Sonarr under Settings → Connections (one is enough).

- The image is `ghcr.io/doreybenjamin/allegarr`. Version tags start with `v`, such as `v0.1.0`. Pin one rather than `latest`.
- The app listens on port 8080 and is published on `127.0.0.1` only. Put an HTTPS reverse proxy in front for other machines, and set `ALLEGARR_PUBLIC_ORIGIN` to the address you open.
- The database is in the `config` volume. Back it up, with the encryption key (see [Configuration](docs/configuration.md#encryption-key)).
- **Update:** change the tag, then `docker compose pull && docker compose up -d`. The database is migrated at start.
- **Forgotten password:** `docker compose exec allegarr node dist/server/cli/reset-password.js` (reads the new password from standard input, closes every session; add `--disable-2fa` if needed).

## Security in short

One administrator account (Argon2id, optional TOTP). There is no option that turns authentication off. Every route needs a session except sign-in, first setup and `GET /health`. State-changing requests must carry the expected `Origin`. Secrets are encrypted at rest and never returned by the API or written to logs. Allegarr sends no telemetry: it only talks to the services you configure, to TMDB and Trakt if you connect them, and to GitHub’s public image registry (`ghcr.io`) to tell you when a newer version is published. That check sends no credential and no data about your library.

## More

- [Configuration](docs/configuration.md): environment variables, reverse proxy, encryption key.
- [Development](docs/development.md): local run, tests, the live probe, publishing.
- [Contributing](CONTRIBUTING.md) and [Security policy](SECURITY.md).
- [Design document](docs/superpowers/specs/2026-11-06-allegarr-design.md): the reference for behaviour.

Built with TypeScript, Node.js 22, Hono, React, Tailwind CSS and SQLite.

## License

Allegarr is licensed under the [Apache License, Version 2.0](LICENSE). Third-party notices are in [`NOTICE`](NOTICE).
