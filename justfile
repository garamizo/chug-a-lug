set dotenv-load := true

default:
    @just --list

pb-download:
    bash scripts/pb-download.sh

# Development always has its own data directory and loopback endpoints.
pb:
    bash scripts/pb-dev.sh

web:
    cd web && bash ../scripts/dev-env.sh node node_modules/vite/bin/vite.js dev --host 127.0.0.1 --port 5173 --strictPort

check:
    cd web && npm run check

test-unit:
    cd web && npm test

test-hooks:
    bash scripts/test-hooks.sh

test-e2e:
    cd web && npm run test:e2e

build:
    cd web && npm run build

up:
    bash scripts/up.sh

staging-up:
    bash scripts/staging-up.sh

staging-down:
    docker compose -p chug-a-lug-staging -f compose.staging.yml down

staging-logs SERVICE="":
    docker compose -p chug-a-lug-staging -f compose.staging.yml logs -f {{SERVICE}}

staging-backup:
    PB_URL=http://127.0.0.1:8190 CHUG_DATA=$HOME/.chug-a-lug-staging BACKUP_DIR=$HOME/.chug-a-lug-staging/backups PB_ADMIN_PASSWORD=$STAGING_PB_ADMIN_PASSWORD python3 scripts/backup.py

# Replace staging's data with a fresh production backup (backs staging up first; rolls back on failure).
staging-from-prod:
    python3 scripts/staging_from_prod.py

# Replan every route from today on (after a deploy that changes how legs are planned). Re-run it to retry.
recompute-all:
    curl --fail-with-body -sS -H "Content-Type: application/json" --data '{}' -H "x-internal-secret: $INTERNAL_SECRET" "http://127.0.0.1:3000/api/internal/recompute?all=1"

down:
    docker compose down

logs SERVICE="":
    docker compose logs -f {{SERVICE}}

backup:
    bash scripts/backup.sh

record NAME DATE WINDOW_START WINDOW_END:
    node web/scripts/record.mjs {{quote(NAME)}} {{quote(DATE)}} {{quote(WINDOW_START)}} {{quote(WINDOW_END)}}

index-recording NAME ZIP DATE WINDOW_START WINDOW_END:
    node web/scripts/index-recording.mjs {{quote(NAME)}} {{quote(ZIP)}} {{quote(DATE)}} {{quote(WINDOW_START)}} {{quote(WINDOW_END)}}

inspect-recording NAME:
    node web/scripts/index-recording.mjs {{quote(NAME)}}

# Counted against the monthly budget; refuses up front if the month has too few calls left.
# Refresh every BNSF station's best bars and restaurants from Google on the running stack.
places-warm:
    curl --fail-with-body -sS --max-time 900 -H "Content-Type: application/json" --data '{}' -H "x-internal-secret: $INTERNAL_SECRET" http://127.0.0.1:3000/api/internal/places/warm
    @echo

# Make the join link (the Conductor's only way to let people in); DAYS defaults to 14.
invite SEATS DAYS="14":
    node web/scripts/invite.mjs create {{SEATS}} {{DAYS}}

invite-status:
    node web/scripts/invite.mjs status

invite-revoke:
    node web/scripts/invite.mjs revoke

sim-fixture:
    node web/scripts/generate-sim-fixture.mjs

