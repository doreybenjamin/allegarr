# Configuration

Every variable is optional. Empty strings for `DATA_DIR`, `PORT`, `HOST`, and `TZ` are treated as unset.

| Variable | Required | Default | Role |
| --- | --- | --- | --- |
| `ALLEGARR_ENCRYPTION_KEY` | no | file `encryption.key` in the data directory | 32 bytes, base64. Encrypts secrets at rest (AES-256-GCM). Created on first start when unset. |
| `ALLEGARR_ENCRYPTION_KEY_FILE` | no | none (the data directory is used) | Path of the key file, for example on a second volume. Created on first start (mode `0600`) when missing. Ignored when `ALLEGARR_ENCRYPTION_KEY` is set. |
| `ALLEGARR_PUBLIC_ORIGIN` | no | `http://localhost:8080` | `http` or `https` URL. The origin (scheme, host, port) must be the one the browser uses. State-changing requests must send that exact `Origin`. |
| `ALLEGARR_TRUSTED_PROXIES` | no | empty | Comma-separated IPs or CIDR ranges. `X-Forwarded-For` is read only when the socket peer is in this list. Leave empty when nothing proxies the app. |
| `ALLEGARR_REGISTRY_TOKEN` | no | token saved in Settings | Optional GitHub token (`read:packages`) for the newer-image check. When set, it overrides the token saved in the app and the field is read-only. |
| `DATA_DIR` | no | `/config` | SQLite directory. Use `./data` for a local run (`data/` is gitignored). |
| `HOST` | no | `0.0.0.0` | Listen address. Use `127.0.0.1` on a machine that should not accept LAN connections. |
| `PORT` | no | `8080` | Listen port (1–65535). |
| `TZ` | no | the process zone | IANA time zone of the scan window, for example `Europe/Paris`. |

Optional service pairs override Settings and make that form read-only (“Defined by environment”): `ALLEGARR_RADARR_URL` with `ALLEGARR_RADARR_API_KEY`, and the same shape for `SONARR`, `PLEX` (`ALLEGARR_PLEX_TOKEN`), `PROWLARR`, `TAUTULLI`, and `QBITTORRENT` (`ALLEGARR_QBITTORRENT_URL`, `ALLEGARR_QBITTORRENT_USERNAME`, `ALLEGARR_QBITTORRENT_PASSWORD`). `ALLEGARR_TMDB_API_KEY` and `ALLEGARR_TRAKT_CLIENT_ID` with `ALLEGARR_TRAKT_CLIENT_SECRET` use the fixed TMDB and Trakt addresses. A pair must be complete or absent.

## Reverse proxy, origin, cookies

Put the proxy’s address in `ALLEGARR_TRUSTED_PROXIES` (for example `172.16.0.0/12` or a single proxy IP). An invalid entry stops the process at startup. The client address is taken from the right-hand side of `X-Forwarded-For`; hops to the left are not trusted on their own.

`ALLEGARR_PUBLIC_ORIGIN` is compared to the `Origin` header on `POST`, `PUT`, `PATCH`, and `DELETE`. A missing or different origin is rejected. Set it to the URL you actually open, including `https` when TLS ends at the proxy.

The session cookie is `__Host-allegarr_session` (`HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`). Because of `Secure`, a plain `http` origin other than localhost will not keep the session. On `http://localhost` it has worked in the Chromium-based browser used for development; use HTTPS for any other address.


## Encryption key

API keys and other secrets are encrypted in SQLite (AES-256-GCM) with one key. Three ways to provide it, in this order of priority:

1. `ALLEGARR_ENCRYPTION_KEY`: 32 bytes in base64 (`openssl rand -base64 32`).
2. `ALLEGARR_ENCRYPTION_KEY_FILE`: path of a key file, ideally on a second volume (for example `/keys/allegarr.key`). The first start creates it with mode `0600`. A copy of the database alone then cannot be decrypted.
3. Nothing set: the first start writes `encryption.key` in the data directory (`/config` in the image), mode `0600`, and reuses it.

Keep the key with your backups, apart from the database if you can. Without it, stored secrets cannot be read and have to be typed again in Settings → Connections. When you move an existing install to a key file, move `encryption.key` to that path first: the server refuses to start a new key next to an old one.
