#!/usr/bin/env bash
# Writes a compose.yaml for Allegarr in the current directory. It asks a few questions and never writes a secret.
# Usage: bash docker-setup.sh [--yes]   (--yes accepts every default; ORIGIN, PORT, TZ, IMAGE_TAG and SEPARATE_KEY=y override them)
set -euo pipefail

OUT="compose.yaml"
YES=0
[ "${1:-}" = "--yes" ] && YES=1

ask() { # ask <question> <default> -> answer on stdout
  local answer=""
  if [ "$YES" -eq 0 ]; then
    read -r -p "$1 [$2] " answer || true
  fi
  echo "${answer:-$2}"
}

if [ -e "$OUT" ]; then
  echo "$OUT already exists here. Move it away first: this script does not overwrite files." >&2
  exit 1
fi

default_tz="${TZ:-}"
[ -z "$default_tz" ] && [ -r /etc/timezone ] && default_tz="$(tr -d '[:space:]' < /etc/timezone)"
default_tz="${default_tz:-UTC}"

port="$(ask 'Port to publish on this machine' "${PORT:-8080}")"
origin="$(ask 'Address you will open in the browser (scheme, host, port)' "${ORIGIN:-http://localhost:$port}")"
tz="$(ask 'Time zone of the scan window' "$default_tz")"
tag="$(ask 'Image tag (pin a version such as v0.1.0 in real use)' "${IMAGE_TAG:-latest}")"
separate="$(ask 'Keep the encryption key on a separate volume? (y/n)' "${SEPARATE_KEY:-n}")"

case "$port" in '' | *[!0-9]*) echo "The port must be a number." >&2; exit 1 ;; esac
case "$origin" in http://* | https://*) ;; *) echo "The address must start with http:// or https://." >&2; exit 1 ;; esac
case "$origin" in
  http://localhost | http://localhost:* | https://*) ;;
  *) echo "Warning: over plain http, only localhost keeps you signed in. Use https for any other address." >&2 ;;
esac

key_env=""
key_mount=""
key_volume=""
if [ "$separate" = "y" ] || [ "$separate" = "Y" ]; then
  key_env='      ALLEGARR_ENCRYPTION_KEY_FILE: "/keys/allegarr.key"'
  key_mount='      - keys:/keys'
  key_volume='  keys:'
fi

{
  echo "services:"
  echo "  allegarr:"
  echo "    image: ghcr.io/doreybenjamin/allegarr:$tag"
  echo "    container_name: allegarr"
  echo "    restart: unless-stopped"
  echo '    user: "1000:1000"'
  echo "    # Published on this machine only: put an HTTPS reverse proxy in front for other machines."
  echo "    ports:"
  echo "      - \"127.0.0.1:$port:8080\""
  echo "    environment:"
  echo "      TZ: \"$tz\""
  echo "      ALLEGARR_PUBLIC_ORIGIN: \"$origin\""
  [ -n "$key_env" ] && echo "$key_env"
  echo "    volumes:"
  echo "      - config:/config"
  [ -n "$key_mount" ] && echo "$key_mount"
  echo ""
  echo "volumes:"
  echo "  config:"
  [ -n "$key_volume" ] && echo "$key_volume"
} > "$OUT"

echo
echo "Wrote $OUT. Next:"
echo "  docker compose up -d"
echo "  Open $origin and create the account at once: until it exists, anyone who reaches the page can create it."
echo "  Then add Radarr or Sonarr under Settings > Connections."
if ! command -v docker >/dev/null 2>&1; then
  echo "Note: docker was not found on this machine." >&2
fi
