#!/usr/bin/env bash
# Both development processes use the same private, local credentials, even under just's dotenv-load.
set -euo pipefail
umask 077
home="$HOME/.chug-a-lug-dev"
mkdir -p "$home"
if [[ ! -f "$home/credentials" ]]; then
  temp=$(mktemp "$home/.credentials.XXXXXXXX")
  openssl rand -hex 32 > "$temp"
  openssl rand -hex 32 >> "$temp"
  # Publish both keys at once. Another terminal may finish first.
  ln "$temp" "$home/credentials" 2>/dev/null || test -f "$home/credentials"
  unlink "$temp"
fi
mapfile -t keys < "$home/credentials"
[[ ${#keys[@]} == 2 && ${keys[0]} =~ ^[a-f0-9]{64}$ && ${keys[1]} =~ ^[a-f0-9]{64}$ ]] ||
  { echo 'Invalid local development credentials.' >&2; exit 1; }
pb=127.0.0.1:18089
web=http://127.0.0.1:5173
exec env -i PATH="$PATH" HOME="$HOME" LANG="${LANG:-C.UTF-8}" \
  PB_HTTP="$pb" PB_HOST_URL="http://$pb" PB_URL="http://$pb" PUBLIC_PB_URL="http://$pb" \
  WEB_INTERNAL_URL="$web" APP_URL="$web" ORIGIN="$web" \
  PB_ADMIN_EMAIL=admin@dev.invalid PB_ADMIN_PASSWORD="${keys[0]}" INTERNAL_SECRET="${keys[1]}" \
  CONDUCTOR_EMAIL=conductor@dev.invalid CHUG_DATA="$home" DATA_DIR="$home" \
  PB_SKIP_ENV=1 CLOSING_WATCHER=0 SIM=0 CLOCK=0 PUBLIC_SIM=0 PUBLIC_CLOCK=0 \
  GOOGLE_PLACES_KEY="${DEV_GOOGLE_PLACES_KEY:-}" METRA_API_TOKEN="${DEV_METRA_API_TOKEN:-}" "$@"
