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
SMTP_PASSWORD=smtp-sentinel
GOOGLE_PLACES_KEY=places-sentinel
PB_ADMIN_EMAIL=admin@example.invalid
PB_ADMIN_PASSWORD=pb-sentinel
ORIGIN=https://prod.example
PUBLIC_PB_URL=https://pb-prod.example
CLOUDFLARE_TUNNEL_TOKEN=tunnel-sentinel
INTERNAL_SECRET=prod-secret
STAGING_INTERNAL_SECRET=staging-secret
STAGING_PB_ADMIN_PASSWORD=staging-pw
EOF
docker compose --env-file "$T/env" -f compose.yml config --format json > "$T/prod.json"
CHUG_DATA=/prod-data-sentinel docker compose --env-file "$T/env" -p chug-a-lug-staging -f compose.staging.yml config --format json > "$T/stg.json"
python3 - "$T" <<'EOF'
import json, re, sys
t = sys.argv[1]
prod = json.load(open(f"{t}/prod.json")); stg = json.load(open(f"{t}/stg.json"))
raw = open(f"{t}/stg.json").read()
env = lambda c, s: c["services"][s].get("environment", {})
ports = lambda s: {(p["host_ip"], int(p["published"])) for p in s["ports"]}
names = set(stg["services"])
checks0 = [("no staging service named web or pocketbase (implicit alias would shadow production on chugalug-edge)", not names & {"web", "pocketbase"})]
pb, web = stg["services"].get("staging-pocketbase", {}), stg["services"].get("staging-web", {})
checks = list(checks0)
for name in ("pocketbase", "web", "cloudflared"):
    values = json.dumps(env(prod, name))
    checks.append((f"prod {name} receives only its service credentials",
        not any(x in values for x in ("ZZ_PROBE", "staging-pw", "staging-secret"))
        and ("tunnel-sentinel" in values) == (name == "cloudflared")
        and ("smtp-sentinel" in values) == (name == "pocketbase")
        and ("places-sentinel" in values) == (name == "web")
        and ("pb-sentinel" in values) == (name != "cloudflared")))
for s in ("pocketbase", "web"):
    checks.append((f"prod {s} CLOCK and SIM pinned to 0", env(prod, s).get("CLOCK") == "0" and env(prod, s).get("SIM") == "0"))
checks.append(("prod web PUBLIC_CLOCK pinned to 0", env(prod, "web").get("PUBLIC_CLOCK") == "0"))
checks.append(("prod web and pocketbase off chugalug-edge", all("chugalug-edge" not in prod["services"][s]["networks"] for s in ("web", "pocketbase"))))
checks.append(("prod cloudflared on chugalug-edge", "chugalug-edge" in prod["services"]["cloudflared"]["networks"]))
checks.append(("staging has no cloudflared", "cloudflared" not in stg["services"]))
checks.append(("staging ports", ports(pb) == {("127.0.0.1", 8190)} and ports(web) == {("127.0.0.1", 3100)}))
checks.append(("staging CLOCK=1 SIM=0", all(env(stg, s)["CLOCK"] == "1" and env(stg, s)["SIM"] == "0" for s in ("staging-pocketbase", "staging-web"))))
checks.append(("staging web PUBLIC_CLOCK=1 PUBLIC_SIM=0", env(stg, "staging-web")["PUBLIC_CLOCK"] == "1" and env(stg, "staging-web")["PUBLIC_SIM"] == "0"))
checks.append(("staging URLs", env(stg, "staging-web")["ORIGIN"] == "https://staging.chugalug.app"
    and env(stg, "staging-web")["PUBLIC_PB_URL"] == "https://pb-staging.chugalug.app"
    and web["build"]["args"]["PUBLIC_PB_URL"] == "https://pb-staging.chugalug.app"
    and web["build"]["args"]["PUBLIC_CLOCK"] == "1"
    and env(stg, "staging-web")["APP_URL"] == "https://staging.chugalug.app"
    and env(stg, "staging-pocketbase")["APP_URL"] == "https://staging.chugalug.app"))
checks.append(("staging services on chugalug-edge", "chugalug-edge" in pb["networks"] and "chugalug-edge" in web["networks"]))
checks.append(("staging INTERNAL_SECRET and PB_ADMIN_PASSWORD are the STAGING_ values",
    all(env(stg, s)["INTERNAL_SECRET"] == "staging-secret" and env(stg, s)["PB_ADMIN_PASSWORD"] == "staging-pw" for s in ("staging-pocketbase", "staging-web"))))
checks.append(("staging carries no tunnel token, probe key or production secret",
    not any(x in raw for x in ("tunnel-sentinel", "CLOUDFLARE_TUNNEL_TOKEN", "ZZ_PROBE", "prod-secret"))))
src = open("compose.staging.yml").read()
checks.append(("staging has no env_file (source file)", not re.search(r"^\s*env_file\s*:", src, re.M)))
vols = [v["source"] for s in stg["services"].values() for v in s.get("volumes", []) if v["target"].startswith(("/pb/pb_data", "/data/"))]
checks.append(("staging data volumes under .chug-a-lug-staging despite CHUG_DATA", len(vols) == 4 and all("/.chug-a-lug-staging/" in v and "prod-data-sentinel" not in v for v in vols)))
for n, ok in checks: print(("PASS " if ok else "FAIL ") + n)
sys.exit(0 if all(ok for _, ok in checks) else 1)
EOF
