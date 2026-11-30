#!/usr/bin/env bash
# Start staging beside production. just loads .env (the STAGING_* secrets).
set -euo pipefail
cd "$(dirname "$0")/.."
# Own credentials: staging must not hold anything production accepts.
for v in STAGING_INTERNAL_SECRET STAGING_PB_ADMIN_PASSWORD; do
  [ -n "${!v:-}" ] || { echo "Set $v in .env" >&2; exit 1; }
done
[ "$STAGING_INTERNAL_SECRET" != "${INTERNAL_SECRET:-}" ] || { echo "STAGING_INTERNAL_SECRET must differ from INTERNAL_SECRET" >&2; exit 1; }
[ "$STAGING_PB_ADMIN_PASSWORD" != "${PB_ADMIN_PASSWORD:-}" ] || { echo "STAGING_PB_ADMIN_PASSWORD must differ from PB_ADMIN_PASSWORD" >&2; exit 1; }
# Staging data never lives in production's directory, so a CHUG_DATA meant for production is ignored.
CHUG_DATA="$HOME/.chug-a-lug-staging"
mkdir -p "$CHUG_DATA"/pb_data "$CHUG_DATA"/gtfs "$CHUG_DATA"/places "$CHUG_DATA"/recordings
export CHUG_DATA
docker network inspect chugalug-edge >/dev/null 2>&1 || docker network create chugalug-edge >/dev/null
docker compose -p chug-a-lug-staging -f compose.staging.yml up -d --build
