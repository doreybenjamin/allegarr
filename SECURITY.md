# Security policy

Allegarr holds API keys for Radarr, Sonarr and other services, and a click in it can start a download or remove a file. Security reports are taken seriously.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem. Use GitHub's private reporting instead: on the repository page, go to **Security → Report a vulnerability**.

Include what you found, how to reproduce it, and the version (shown in the top bar of the app). A report that does not need a real Radarr or Sonarr instance is easier to confirm.

This is a personal project maintained on a best-effort basis: reports are answered as soon as possible, with no guaranteed delay.

## What counts

In scope, for example:
- reaching a route without a valid session, other than the declared public ones (`/health`, sign-in, first setup);
- bypassing the `Origin` check on a request that changes something;
- an API key, password, token or encryption key returned by the API or written to the logs;
- an action that deletes or replaces a file, or removes a torrent or a title, without the click and the safeguards described in [`AGENTS.md`](AGENTS.md);
- a release or indexer name rendered as HTML.

## Supported versions

Only the latest release receives fixes.

## Operating Allegarr safely

Create the administrator account before exposing the port, serve it over HTTPS behind a reverse proxy, and keep the encryption key with your backups (see [`docs/configuration.md`](docs/configuration.md)).
