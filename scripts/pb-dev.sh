#!/usr/bin/env bash
# Foreground runner for development and the disposable test harnesses only.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if [[ ${PB_SKIP_ENV:-0} != 1 ]]; then
  exec bash scripts/dev-env.sh bash scripts/pb-dev.sh "$@"
fi
case "${PB_HTTP:-}" in
  127.0.0.1:18089|127.0.0.1:1809[01237]) ;;
  *) echo 'Expected a loopback development or test port.' >&2; exit 1 ;;
esac
if [[ "$PB_HTTP" == 127.0.0.1:18089 && $# -gt 0 ]]; then
  echo 'Development uses a fixed data directory. Only test servers accept a path.' >&2
  exit 1
fi
: "${PB_ADMIN_EMAIL:?Missing local administrator email}"
: "${PB_ADMIN_PASSWORD:?Missing local administrator password}"
PB_DATA_DIR="${1:-$HOME/.chug-a-lug-dev/pb_data}"
[[ $# -le 1 ]] || { echo 'Usage: scripts/pb-dev.sh [data-directory]' >&2; exit 1; }
bash scripts/pb-download.sh
mkdir -p "$PB_DATA_DIR"
ARGS=(--dir "$PB_DATA_DIR" --migrationsDir "$ROOT/pocketbase/pb_migrations" --hooksDir "$ROOT/pocketbase/pb_hooks")
pocketbase/pocketbase superuser upsert "$PB_ADMIN_EMAIL" "$PB_ADMIN_PASSWORD" "${ARGS[@]}" >/dev/null
# Disposable test servers set PB_AUTOMIGRATE=false so a test that edits collections never writes
# migration files into the repository.
export PB_RUNTIME_VERSION="$(pocketbase/pocketbase --version)"
exec pocketbase/pocketbase serve --dev --http "$PB_HTTP" --automigrate="${PB_AUTOMIGRATE:-true}" "${ARGS[@]}"
