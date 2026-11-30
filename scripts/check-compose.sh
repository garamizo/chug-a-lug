#!/usr/bin/env bash
# Renders both compose files read-only with a throwaway env file and asserts the clock pins, the staging
# allowlist and the absence of production secrets. Prints pass/fail only: rendered config holds secrets.
set -euo pipefail
cd "$(dirname "$0")/.."
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
cat > "$T/env" <<'EOF'
CLOCK=1
PUBLIC_CLOCK=1
SIM=1
ZZ_PROBE=1
ORIGIN=https://prod.example
PUBLIC_PB_URL=https://pb-prod.example
CLOUDFLARE_TUNNEL_TOKEN=tunnel-sentinel
INTERNAL_SECRET=prod-secret
STAGING_INTERNAL_SECRET=staging-secret
STAGING_PB_ADMIN_PASSWORD=staging-pw
EOF
docker compose --env-file "$T/env" -f compose.yml config --format json > "$T/prod.json"
docker compose --env-file "$T/env" -p chug-a-lug-staging -f compose.staging.yml config --format json > "$T/stg.json"
python3 - "$T" <<'EOF'
import json, sys
t = sys.argv[1]
prod = json.load(open(f"{t}/prod.json")); stg = json.load(open(f"{t}/stg.json"))
raw = open(f"{t}/stg.json").read()
env = lambda c, s: c["services"][s].get("environment", {})
ports = lambda s: {(p["host_ip"], int(p["published"])) for p in s["ports"]}
pb, web = stg["services"]["pocketbase"], stg["services"]["web"]
checks = []
for s in ("pocketbase", "web"):
    checks.append((f"prod {s} CLOCK and SIM pinned to 0", env(prod, s).get("CLOCK") == "0" and env(prod, s).get("SIM") == "0"))
checks.append(("prod web PUBLIC_CLOCK pinned to 0", env(prod, "web").get("PUBLIC_CLOCK") == "0"))
checks.append(("prod web and pocketbase off chugalug-edge", all("chugalug-edge" not in prod["services"][s]["networks"] for s in ("web", "pocketbase"))))
checks.append(("prod cloudflared on chugalug-edge", "chugalug-edge" in prod["services"]["cloudflared"]["networks"]))
checks.append(("staging has no cloudflared", "cloudflared" not in stg["services"]))
checks.append(("staging ports", ports(pb) == {("127.0.0.1", 8190)} and ports(web) == {("127.0.0.1", 3100)}))
checks.append(("staging CLOCK=1 SIM=0", all(env(stg, s)["CLOCK"] == "1" and env(stg, s)["SIM"] == "0" for s in ("pocketbase", "web"))))
checks.append(("staging web PUBLIC_CLOCK=1 PUBLIC_SIM=0", env(stg, "web")["PUBLIC_CLOCK"] == "1" and env(stg, "web")["PUBLIC_SIM"] == "0"))
checks.append(("staging URLs", env(stg, "web")["ORIGIN"] == "https://staging.chugalug.app"
    and env(stg, "web")["PUBLIC_PB_URL"] == "https://pb-staging.chugalug.app"
    and web["build"]["args"]["PUBLIC_PB_URL"] == "https://pb-staging.chugalug.app"
    and web["build"]["args"]["PUBLIC_CLOCK"] == "1"
    and env(stg, "web")["APP_URL"] == "https://staging.chugalug.app"
    and env(stg, "pocketbase")["APP_URL"] == "https://staging.chugalug.app"))
checks.append(("staging edge aliases", "staging-pocketbase" in pb["networks"]["chugalug-edge"]["aliases"]
    and "staging-web" in web["networks"]["chugalug-edge"]["aliases"]))
checks.append(("staging INTERNAL_SECRET and PB_ADMIN_PASSWORD are the STAGING_ values",
    all(env(stg, s)["INTERNAL_SECRET"] == "staging-secret" and env(stg, s)["PB_ADMIN_PASSWORD"] == "staging-pw" for s in ("pocketbase", "web"))))
checks.append(("staging has no env_file", all("env_file" not in s for s in stg["services"].values())))
checks.append(("staging carries no tunnel token, probe key or production secret",
    not any(x in raw for x in ("tunnel-sentinel", "CLOUDFLARE_TUNNEL_TOKEN", "ZZ_PROBE", "prod-secret"))))
for n, ok in checks: print(("PASS " if ok else "FAIL ") + n)
sys.exit(0 if all(ok for _, ok in checks) else 1)
EOF
