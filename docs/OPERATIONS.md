# Operations

## Where things live
- Home box: `~/chug-a-lug`, Docker Compose services `pocketbase`, `web`, and `cloudflared`. The tunnel
  connector runs in the `cloudflared` container using `CLOUDFLARE_TUNNEL_TOKEN` from `.env`; the tunnel's
  public hostnames point at the Docker service names `http://web:3000` (chugalug.app) and
  `http://pocketbase:8090` (pb.chugalug.app). `docker compose logs -f cloudflared` shows
  "Registered tunnel connection" when it is up.
- Do not also install cloudflared as a host systemd service; two connectors with one token split the traffic.
  If one exists: `sudo cloudflared service uninstall` (removes the unit and its token file).
- The site is public only while the stack is up: `docker compose stop` takes it offline, `docker compose up -d`
  brings it back. The tunnel reconnects on its own after reboots because of `restart: unless-stopped`.
- Data: `~/.chug-a-lug/pb_data` (SQLite + uploads), `~/.chug-a-lug/pb_data/backups` (PocketBase zips), `~/.chug-a-lug/backups/snapshot-*` (host copies, `BACKUP_DIR`).
  The pocketbase container runs as uid 1000 (your user), so everything under `~/.chug-a-lug/` stays yours. If a
  root-owned file ever appears there, fix it with
  `docker run --rm -v "$HOME/.chug-a-lug:/d" alpine sh -c 'chown -R 1000:1000 /d'`.
- `~/.chug-a-lug/gtfs/` (Metra static feed, re-downloaded when `published.txt` changes, safe to delete) and
  `~/.chug-a-lug/places/budget.json` (monthly Google call counters). Venues, their details and photos live in
  PocketBase (`places`, `place_lookups`), so they are covered by the database backup.
- Secrets: `.env` (never committed). Metra token file in `.secrets/`.
- The PocketBase superuser (`PB_ADMIN_EMAIL` / `PB_ADMIN_PASSWORD`) is upserted from `.env` every time the
  pocketbase container starts, so a fresh or restored database needs no manual setup; change the password
  in `.env` and restart pocketbase to rotate it. The web server signs in with it for venue lookups and recomputes.
- Dashboards: Cloudflare Zero Trust → Networks → Tunnels → `chugalug`; PocketBase admin at http://127.0.0.1:8090/_/ from the box.

## Local development
    just pb-download          # once: pinned PocketBase binary
    just pb                   # terminal 1: PocketBase with --dev on ~/.chug-a-lug-dev/pb_data
    just web                  # terminal 2: vite dev on http://127.0.0.1:5173
    just test-unit && just test-hooks && just test-e2e

Both commands run through `scripts/dev-env.sh`. They share local PocketBase on 127.0.0.1:18089
and use `~/.chug-a-lug-dev` for development data. On first launch OpenSSL generates
`credentials` there (admin password on line one, internal secret on line two). The local dashboard
at http://127.0.0.1:18089/_/ uses `admin@dev.invalid`. Set the password of `conductor@dev.invalid`
in that dashboard for local sign-in. Mail and the automatic Closing Time watcher are off.
Set `DEV_GOOGLE_PLACES_KEY` and `DEV_METRA_API_TOKEN` for optional development services.
The development commands ignore root `.env.local` and production URLs and credentials.
A production change to `PUBLIC_PB_URL` requires rebuilding the web image.

## Planning data
- Nearby venues per station (within half a mile, best rated first) come from Google Places Nearby Search,
  one call for bars and one for restaurants, each the 20 most popular with rating and hours; the
  venues are stored in the `places` collection and the station is marked in `place_lookups`, after which
  the database answers. Without `GOOGLE_PLACES_KEY` the server falls back to OpenStreetMap (no ratings,
  nearest first). To search a station again: as the Conductor, open
  `/api/places/nearby?station=LAGRANGE&refresh=1` (with the app's token; easiest is the browser console snippet in the M1 plan, Task 6).
  To fill or refresh every BNSF station at once (52 calls), run `just places-warm` against the running stack;
  it refuses up front if the month has too few nearby calls left.
  Old `~/.chug-a-lug/places/nearby/*.json` and `~/.chug-a-lug/places/<place_id>/` folders from before the table existed can be deleted.
- Google Places is called twice per station (nearby), once per venue (details) plus once per photo, whichever
  stop or draft asks first; details and photos sit on the `places` record. `~/.chug-a-lug/places/budget.json` counts
  calls per month. Limits are 200 nearby, 800 details, 800 photos and 1,000 text searches.
  Search covers both manual lookups and automatic matching. Staging keeps its own counts through
  refreshes. Set a provider quota for the shared key. Corrupt counters suspend calls until the
  operator restores valid counts. Keep this file intact because
  deleting it resets local counts without changing Google's usage.
- Opening a venue's sheet on Add Stop (`POST /api/places/photos`) spends 1 details call plus up to 5 photo
  calls the first time anyone opens that venue; the result sits on its `places` record, so every later
  open of the same venue — from Add Stop or once it is a stop — costs nothing further.
- The Metra timetable zip is cached in `~/.chug-a-lug/gtfs/` (a bind mount, so it survives `docker compose up`) and
  `published.txt` is checked once a day; delete the folder to force a fresh download.
- A stop whose photos failed shows "Try again" on its card. Setting `place_id` on the stop in the PocketBase admin UI
  (and clearing its `place` relation) then retrying fixes wrong matches.
- The Metra feed is checked every 10 minutes; the app keeps the last good copy if Metra is down.

## Realtime (M2)
- `METRA_API_TOKEN` in `.env` is the bearer token for
  `https://gtfspublic.metrarr.com/gtfs/public/{positions,tripupdates,alerts}`. Empty means the app runs on
  the static timetable and every screen says "Timetable only". The old `gtfsapi.metrarail.com` host was
  shut off 2025-11-01; anything using it is dead.
- The poller starts on the first request that needs it and refetches every 30 s. Metra asks that nobody
  poll faster. `GET /api/metra/status` reports `mode` (`live`, `stale`, `schedule_only`), `rtAgeSec` and a
  per-feed breakdown; anything over 120 s counts as stale and the app falls back to the timetable.
- **Freshness is per feed.** `/api/metra/next` trusts trip predictions only while the *tripupdates* feed
  itself is fresh, and `/api/metra/alerts` likewise for alerts. A healthy positions feed never vouches for
  stale departures. If the board says "Timetable only" while `/status` looks fine, read `feeds.tripupdates`.
- A fetch failure keeps the last good feed and logs one line per feed. It never clears one.
- `just record <name>` writes raw feed snapshots to `~/.chug-a-lug/recordings/<name>/` until Ctrl-C, one file per
  feed per change in `header.timestamp`. Run it on a Saturday for M4's replay. The folder is git-ignored
  and bind-mounted, so it survives `docker compose up`. The script lives at `web/scripts/record.mjs`
  because the repo root has no `package.json` for Node to resolve the protobuf bindings from.
- The Departure Board follows the shared crawl clock. M3 moved position corrections into the route
  editor; the board itself is read-only (see below).

- If venue photos fail with `Google 403`, enable **Places API (New)** for the project in the Google Cloud
  console (APIs & Services → Library → Places API (New)); the key itself is fine.

## Live day (M3)

- Four new collections: `broadcasts` (Conductor Bulletins), `broadcast_acks` (one acknowledgement per
  person per Bulletin), `drink_entries` (the Tab), and `media` (Freight), plus `event_log` for plan
  edits and Bulletins. There are no check-ins: the old `checkins` collection keeps its rows, and nothing
  reads or writes it. There is no positions collection or straggler alert.
- The crawl's position is the clock over the saved plan. When the crew runs late or early, change the
  plan in The Route's editor (stop minutes, a different train) and Save; every leg is planned from the
  route's start time. The Tab and Freight open only for a `clock` position; merely having a current stop
  is not enough before or after the crawl. Closing Time (and the server's seal) follows the same clock.
- A Tab drink is written together with its photo. The migration `1759300000_photo_tab.js` applies on a
  PocketBase restart (`docker compose restart pocketbase`; `pb_migrations/` is a bind mount, no rebuild for it);
  `just up` ships the web change. Drinks logged without a photo before the change keep counting.
  The hooks and migrations are bind-mounted and live as soon as the checkout moves, so ship the web
  image and the PocketBase restart together (`just up` plus `docker compose restart pocketbase`): old web
  against the new server makes every Tab tap fail, and new web against the old server saves photos
  without counting drinks. Each drink now adds a compressed photo (about 0.3-1 MB), so backups grow.
- After deploying the end-of-night change, recompute the current route (so an impossible closing leg gets
  `last_home_at`). The server's Closing Time sealing watcher runs every 30 s; set `CLOSING_WATCHER=0` to disable it.
  - **Deploy order**: restart PocketBase first (`docker compose restart pocketbase`) so the `closing_snapshots`
    collection and `legs.last_home_at` exist, then `just up` for the web.
  - **Recompute the current route**: `just recompute-all` (it posts to `/api/internal/recompute?all=1` with
    `INTERNAL_SECRET` and replans every route from today on, the current one included).
  - **Reseal a bad night**: delete its row in the PocketBase admin UI (`closing_snapshots`). The watcher seals
    again on its next tick if Closing Time has passed, from the data as it is then.
  - **Staging**: each simulation run seals its own snapshot, with copies of its pictures, and it stays on staging
    until its route is deleted.
- Closing Time's reel reads Cheers by the event clock: the migration `1759400000_reaction_time.js` adds
  `reactions.at`, and the web filters the Live feed on it. **Order matters**: the new web against a PocketBase
  without the migration gets a 400 on that filter, and because the feed reads drinks, Freight, chat and Cheers
  together, the whole Live feed fails (No signal), not just Cheers. To deploy, restart PocketBase first
  (`docker compose restart pocketbase`) and confirm the migration applied (the dashboard shows an `at` field
  on `reactions`, and the `_migrations` table has a `1759400000_reaction_time.js` row), then `just up`.
  To roll back, roll the web back first and only then migrate down (`down` drops `at`). Old web against the new
  server is safe: `created` is still there. Existing Cheers are backfilled from `created`, which was the event
  time outside a rehearsal.
- Save calls `POST /api/plan/commit`. It checks the saved revision and validates the route from
  the crew’s current position. A 409 about a changed route means reload and make the edit again.
  PocketBase checks the revision inside the same transaction that publishes the title, rename note,
  stops, legs, optional Bulletin and Train Sheet entry. If the response is lost, resend the same edit.
  Its revision identifies a successful retry until the next edit. The venue picker parks edits for
  one hour. Closing the tab can lose unsaved work.
- A direct stop or schedule edit on a locked route sets `itineraries.legs_pending` until the
  matching recompute finishes. Migration `1760500000_legs_pending.js` leaves existing routes
  readable. While pending, Live keeps its last complete copy, Save is blocked and Closing Time
  waits. If the flag stays set, check the web and PocketBase logs for recompute failures.
  Once the service and timetable are available, `just recompute-all` retries all routes dated
  today or later in Chicago. Let the recompute clear the flag alongside the new legs.
- Deploy the PocketBase migrations and web build together. Ask anyone with an older tab open to
  reload. Media, comment attachments, stop and venue photos require a short-lived file token.
  Existing links without one stop working after the migration. Never log or share tokenized URLs.
- Freight files live in PocketBase's `~/.chug-a-lug/pb_data` storage alongside venue photos and are included
  in the nightly PocketBase backup and host snapshot. Include uploads when estimating backup size.
  The application and `media.file` field both cap each file at 94,371,840 bytes (90 MiB, labeled 90 MB
  in the UI). This cap leaves room below the Cloudflare free-plan tunnel request limit; it is an
  application setting, not an inherent PocketBase limit. Images are compressed client-side, videos
  pass through. A rejected file does not stop the rest of its batch; unsupported types get a specific
  error. The client supplies the board's stop, and the hook clears invalid tags but keeps the file.
- Before the crawl, open the app online on each phone so the service worker precaches the shell and
  IndexedDB receives the locked route. Do it in the week before: that open also renews the phone's
  session (see Crew access), so nobody is signed out on the day. When PocketBase cannot be reached, Live uses that mirror and
  shows its age (a saved date/time after an hour). A fresh browser without a mirror has no saved route.
  Offline writes are deliberately not queued; retry failed actions after connectivity returns.

## Daily
- `just logs` to tail everything. `docker compose ps` should show the services `Up` and pocketbase `healthy`.
- Backups run inside PocketBase at 04:00 UTC and `just backup` from host cron at 04:30 local.

## Crew access

Everyone has their own account, keyed by email. There is no shared password; each person may set their own.

- **Signing up.** A newcomer opens the Conductor's join link (see Making the join link below), enters a
  name, an email and a password at `/join`, and confirms the emailed code. That creates the user; each
  sign-up takes one seat of the link. There is no approval step. A forwarded link admits strangers up to
  its seats until it expires or is revoked; only the Conductor can put someone off.
- **Signing in.** `/login` takes email and password, with "Forgot password?".
- **Passwords.** "Forgot password?" and Your ticket email a link that works once, for 30 minutes.
  Setting a password signs out every other session. There are 10 tries per address per 15 minutes;
  when they are spent, wait or use a reset link. Reset mails are capped at 3 per
  address per hour, and PocketBase limits each IP too. A person who is put off gets no reset mail and
  cannot use a link. Anyone who has no password
  sets one through "Forgot password?". The Conductor should use a long, unique password.
- **The Manifest** (`/crew/access`, Conductor only) lists people, their emails, status, when they came
  aboard, last seen, and the access log (kept 90 days, at most 10,000 rows).
- **Put off / Let back on** (Manifest, Conductor only) blocks or unblocks a person. Use the Manifest
  to change roles. Putting someone off ends their sessions.
- **Your ticket** (`/account`) lets a person rename themselves and email themselves a link to set a password. Nobody can change their own email; a
  superuser does it in the admin UI.
- **Sessions** last 90 days and renew whenever the app is opened online with a session more than a day
  old. Someone who boards in October and next opens the app on the event day is still aboard, but
  have everyone open the app online in the week before the crawl anyway.
- **Transfer the Conductor role** by setting `CONDUCTOR_EMAIL` to the new person's lowercase
  email in `.env` and recreating PocketBase. Startup reconciles a single Conductor. Verify the
  new account can sign in and access the Manifest.
- **Mail troubleshooting.** `docker compose logs pocketbase` shows SMTP errors. Check `SMTP_HOST`,
  `SMTP_PORT=465` with `SMTP_TLS=1` (Resend uses implicit TLS), `SMTP_USERNAME=resend`, the API key in
  `SMTP_PASSWORD` and that the sending domain is verified in Resend. Settings are re-applied from `.env`
  at every start. If mail is down, sign-up cannot send its code and answers an error, and
  reset mails do not arrive.
- **Conductor without mail.**
  1. Sign in with your password, if you set one.
  2. Otherwise mint a session on the box (the admin UI and superuser API answer only there):
     http://127.0.0.1:8090/_/ -> Collections -> `users` -> your record -> Impersonate, with a duration
     such as 86400 (a day), or the same by API:

         SU=$(curl -s http://127.0.0.1:8090/api/collections/_superusers/auth-with-password \
           -H 'content-type: application/json' -d '{"identity":"<superuser email>","password":"<superuser password>"}' | jq -r .token)
         curl -s http://127.0.0.1:8090/api/collections/users/impersonate/<your user id> -H "Authorization: $SU" \
           -H 'content-type: application/json' -d '{"duration":86400}' > /tmp/session.json

     The answer is `{"token": "...", "record": {...}}`. The app keeps its session in the cookie
     `pb_auth` on `chugalug.app`, holding that same JSON shape URL-encoded (the SDK's cookie format):

         node -e 'const s=require("/tmp/session.json");console.log(encodeURIComponent(JSON.stringify({token:s.token,record:s.record})))'

     On https://chugalug.app open the browser's developer tools -> Application (Storage) -> Cookies,
     add `pb_auth` with that value, path `/`, then reload. Delete `/tmp/session.json`. The session
     cannot be renewed and ends after its duration; fix mail before then.
- **Never publish port 8090 anywhere but the tunnel and the Docker network:** PocketBase trusts
  `CF-Connecting-IP`, so a directly reachable port would let anyone forge their address. Hooks in
  `edge.pb.js` answer 404 for `/_/` and the superusers endpoints on any request that carries that
  header, so the admin UI is reachable only from the box.
- Rehearsal stacks (`SIM=1`) alone keep `CREW_PASSWORD` / `ADMIN_PASSWORD` and the
  `/api/crawl/login` route; production has neither. A rehearsal's passwords come from the launcher's
  per-run credentials (`node web/scripts/sim.mjs`), not from `.env`.
- PocketBase's own rate limits are on (`PB_RATE_LIMITS`; only the test harness sets `off`).

### Making the join link

Run on the host, against the live PocketBase (it refuses anything that came through the tunnel):

- `just invite 12` (optionally `just invite 12 7` for 7 days; default 14) prints the link and its expiry.
- `just invite-status` shows seats left and whether it is active, full, expired or revoked.
- `just invite-revoke` kills it.

The link is shown once; lose it and make a new one. A new link kills the old one, including sign-ups
halfway through. Needs `INTERNAL_SECRET` and `APP_URL` in `.env`.

## Deploying the join link

Migrations `1759100000_join_link.js` (adds the link and sign-up tables) and `1759100001_retire_boarding.js`
(drops `boarding_requests` and the peer-approval fields) are destructive. `pb_hooks/` is bind-mounted
and PocketBase watches it, so PocketBase restarts and applies both migrations **as soon as the new
code lands in the production checkout**: back up first. Existing users keep their password and their seat.

1. Before the code reaches the production checkout (before `git merge --ff-only` or `git pull` on
   `main` there), `just backup`, then check what the migration will drop on a copy of that backup,
   never on `~/.chug-a-lug/pb_data`:

       rm -rf /tmp/chugalug-dryrun && mkdir -p /tmp/chugalug-dryrun/pb_data
       unzip -q ~/.chug-a-lug/backups/snapshot-<ts>/pocketbase.zip -d /tmp/chugalug-dryrun/pb_data
       sqlite3 /tmp/chugalug-dryrun/pb_data/data.db "select (select count(*) from users), (select count(*) from boarding_requests)"
       rm -rf /tmp/chugalug-dryrun   # a copy of production data

   Open boarding requests are discarded, so let any waiting person in or tell them to use the new
   link first.
2. Land the code (`git merge --ff-only` / `git pull`). PocketBase restarts by itself on the hooks
   change; restart it anyway, `docker compose restart pocketbase`, and check
   `docker compose logs pocketbase` for both migrations applied and no error.
3. `just up`: the web image changes, so it has to be rebuilt.
4. Remove the keys `TURNSTILE_SECRET`, `PUBLIC_TURNSTILE_SITE_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
   and `PUBLIC_GOOGLE_ENABLED` from `.env`; nothing reads them now. `INTERNAL_SECRET` and `APP_URL` stay,
   `just invite` needs them. Then `just invite <seats>`.
5. The Cloudflare Turnstile widget and the Google OAuth client are no longer used and can be deleted in
   their dashboards.

**Rollback**, in this order (PocketBase started on the restored data with the new code still checked
out would apply the destructive migrations again):

1. `docker compose down`.
2. Check out the code from before the join link in the production checkout, and put the removed
   `.env` keys back.
3. Restore the backup from step 1 (step 2 of Restore from backup below).
4. `just up`, which also rebuilds the web image from the old code.

## Deploying crew access

The migration `1758900000_crew_access.js` is destructive: it wipes every user except the Conductor and
all personal activity (likes, comments, Tab, acks), keeps routes, and refuses to start without
`CONDUCTOR_EMAIL`.

1. `just backup`.
2. Dry-run the migration on a copy of that backup, never on `~/.chug-a-lug/pb_data`:

       rm -rf /tmp/chugalug-dryrun && mkdir -p /tmp/chugalug-dryrun/pb_data
       unzip -q ~/.chug-a-lug/backups/snapshot-<ts>/pocketbase.zip -d /tmp/chugalug-dryrun/pb_data
       q() { sqlite3 /tmp/chugalug-dryrun/pb_data/data.db "select (select count(*) from users), (select count(*) from itineraries), (select count(*) from stops)"; }
       q   # before: users, routes, stops
       CONDUCTOR_EMAIL=<you> pocketbase/pocketbase migrate up --dir /tmp/chugalug-dryrun/pb_data \
         --hooksDir pocketbase/pb_hooks --migrationsDir pocketbase/pb_migrations
       q   # after: 1 user (the Conductor), the same routes and stops

   Or look through the admin UI of a disposable serve on a spare port (never 8090):
   `pocketbase/pocketbase serve --dir /tmp/chugalug-dryrun/pb_data --http 127.0.0.1:18099`. Then
   `rm -rf /tmp/chugalug-dryrun`: it is a copy of production data.
3. Fill the new `.env` keys (see `.env.example`): `CONDUCTOR_EMAIL`, `APP_URL`, `MAIL_FROM`, `SMTP_*`,
   and `INTERNAL_SECRET`. Remove `CREW_PASSWORD` and `ADMIN_PASSWORD`.
   Do the Cloudflare checklist below first for the Resend values.
4. `just up`, then sign in as the Conductor with your password (set it through "Forgot password?").
5. Make a join link (`just invite <seats>`) and send it to the family.
6. Delete and recreate any rehearsal runs (`.simulations/<run>`): the migration wipes their users while
   their marker still says ready.
7. Never publish port 8090 anywhere but the tunnel and the Docker network, because the
   `CF-Connecting-IP` trust depends on it.
8. Run the manual acceptance list below.

**Rollback:** restore the backup (Restore from backup below) **and** check out the code from before
crew access. Reverting the code alone leaves email required on every user with no password route,
so nobody can sign in.

**Rollback of password sign-in** (migration `1759000000_password_sign_in.js`): run
`pocketbase/pocketbase migrate down 1` (or restore a backup), then deploy the old code. Existing
passwords stay in `users.password` but cannot be used while password auth is off.

### Manual acceptance

The harness cannot prove these:

- **Join link on a real phone:** open the link from a chat app, sign up with the emailed code, and
  sign in again with the password.
- **Daily access-log retention:** after the 03:17 UTC job, rows older than 90 days and rows past the
  newest 10,000 are gone.
- On the real stack after deploy:
  1. `https://pb.chugalug.app/_/` and the superusers auth endpoint, by name and by ID, return 404.
  2. Sign-in as the Conductor works with the password.
  3. A phone signs up through the join link.
  4. Put off works.
  5. The Manifest shows real visitor IPs and countries.
  6. Cloudflare Security Insights clears the chugalug.app findings after the checklist.
- **Password reset mail, real Resend:** a reset mail arrives and its link opens
  `APP_URL/reset-password` through the tunnel.
- **iPhone password path:** Safari sets the password from the emailed link, then the home-screen app
  signs in with it.

## Cloudflare checklist

Dashboard steps verified against developers.cloudflare.com on 2026-10-03. Each step names its source
page; Cloudflare renames menus often, so re-check the page if a label is missing.

1. **MFA on the Cloudflare account.** My Profile -> Authentication -> add a factor.
   Source: https://developers.cloudflare.com/fundamentals/user-profiles/2fa/
2. **HTTPS and TLS** (zone chugalug.app). SSL/TLS -> Edge Certificates:
   - turn on **Always Use HTTPS** (the SSL/TLS encryption mode must not be Off);
   - for **HTTP Strict Transport Security (HSTS)** select **Enable HSTS**, then **I understand**,
     **Next**, set **Max Age Header** to 6 months, turn on **Apply HSTS policy to subdomains**, leave
     **Preload** off, **Save**;
   - set **Minimum TLS Version** to TLS 1.2.
   Sources: .../ssl/edge-certificates/additional-options/always-use-https/,
   .../http-strict-transport-security/, .../minimum-tls/ (HSTS is Cloudflare's job; the app does
   not send it).
3. **Bot Fight Mode.** Security -> Settings, filter by **Bot traffic**, turn **Bot fight mode** on. Then
   confirm realtime updates (SSE) and photo/video uploads still work from a phone.
   Source: https://developers.cloudflare.com/bots/get-started/bot-fight-mode/
4. **WAF custom rule on `pb.chugalug.app`.** Security -> Security rules -> Create rule -> Custom rules.
   Name it, match hostname equals `pb.chugalug.app` and URI path starts with `/_/` or starts with
   `/api/collections/_superusers`, action **Block**, **Deploy**. A second layer: `edge.pb.js` already
   returns 404 for these and also covers the collection ID.
   Source: https://developers.cloudflare.com/waf/custom-rules/create-dashboard/
5. **Visitor location headers.** Rules -> Settings -> **Managed Transforms** tab -> enable **Add visitor
   location headers** (gives the Manifest its countries).
   Source: https://developers.cloudflare.com/rules/transform/managed-transforms/configure/
6. **Resend.** In Resend, add the chugalug.app domain, publish the DNS records it shows in Cloudflare DNS
   (set them to DNS only), then create an API key; it is `SMTP_PASSWORD`. Find the exact steps from
   Resend's domain documentation.

## Deploy a change
    git pull
    just up                                  # makes the edge network, then docker compose up -d --build
    docker compose logs -f web

A new version takes over on each phone at the next tap of a link in the app (a tab, the logo), once
nothing is sending; no reopen is needed. Phones still on a build from before 2026-11-17 need one last
swipe-away-and-reopen to get there. After a deploy that touches the app, check on one phone: bring the
app back to the front, tap a tab (the new build is on screen), press Back, then tap a tab again.

After the deploy that added the run home, run `just recompute-all` once: it replans every route whose
crawl day is today or later (Chicago time) so each gets its closing leg; past routes are left as they were. It prints `{ok, failed}` and exits non-zero if any route failed; re-run it to retry.

Migrations apply automatically when the `pocketbase` container starts. Environment changes need
`docker compose up -d --force-recreate <service>`.

## Restore from backup
1. `docker compose down`
2. Either unzip a `pb_backup_*.zip` into a fresh `~/.chug-a-lug/pb_data/`, or copy `~/.chug-a-lug/backups/snapshot-<ts>/pocketbase.zip`
   and unzip it there; copy `places/`, `gtfs/`, `recordings/` from the snapshot back under `~/.chug-a-lug/`.
3. `just up`, or `docker network create chugalug-edge` then `docker compose up -d`. `compose.yml` joins the
   external `chugalug-edge` network, and Compose starts nothing on a machine that lacks it.

## Disaster fallback (home internet or power is out on event day)
1. On any Linux VPS: install Docker, `git clone` the repo, copy `.env` and the latest `~/.chug-a-lug/backups/snapshot-*` over.
2. Restore as above, step 3 included: a new machine has no `chugalug-edge` network. The tunnel token in `.env` moves with it; Cloudflare routes
   to whichever `cloudflared` is connected, so `docker compose stop cloudflared` at home first if that box
   is still alive.
3. About 15 minutes; rehearse once before December.

## Rotate a secret
Edit `.env`, then `docker compose up -d --force-recreate <service>`. For `SMTP_PASSWORD`, recreate PocketBase.
For `METRA_API_TOKEN`, run `docker compose up -d --force-recreate web`.
`PUBLIC_*` values (`PUBLIC_PB_URL`) are baked into the web image, so changing one needs
`just up`, a rebuild. The Cloudflare token is read by the `cloudflared` container at start
(`docker compose up -d --force-recreate cloudflared`). `INTERNAL_SECRET` is read by both containers (the
PocketBase hook sends it, the SvelteKit server checks it), so rotate it with
`docker compose up -d --force-recreate pocketbase web`.


## Shakedown Run (M4)

Production's Live runs only on the current route's `event_date`; on any other day it is idle (see
["Off the event day"](FEATURES.md#off-the-event-day)). To rehearse Live, set the staging stack's clock
to the event day. `just up` runs `docker compose -f compose.yml up -d --build` against the real
database, `~/.chug-a-lug/pb_data`.


Tests use disposable credentials/data and ports 15173/18093 (e2e), 15175/18097 (clock e2e) and 18090/18091/18092 (hooks), one suite
at a time. Never test against the regular stack ports 3000/8090. The advanced standalone launcher
remains available through `node web/scripts/sim.mjs` for isolated developer runs, independent of the
real stack.

To capture or index an archive, see [Recording and indexing train feeds](#recording-and-indexing-train-feeds).

After upgrading to crew access, delete existing `.simulations/<run>` folders and start fresh runs: the
migration wipes their users while their marker still says ready.

Sign in (rehearsal stacks keep the shared passwords), then choose Shakedown Run from the Conductor
menu. All signed-in users see Railroad Time and synchronization status. Only the Conductor sees
controls. Pause before seeking forward; the seek input is Chicago time on the source service date.
Rates are 1×, 5×, 10×, 30× and 60×. A paused rate selection changes the resume rate without starting.
Playback clamps at the window end. Restart preserves paused time or includes elapsed wall downtime
for a running clock. A conflict adopts the current clock and asks for another deliberate action.

Use The Route editor to Hold (pick a later departure), Annul or add a venue; the crew's position
follows the clock, so set the clock to move it. The same preview/Save/Bulletin
flow is used as on the live day. A clock revision refreshes previews and prevents obsolete saves.
Tab (photo and drink together), Undo, uploads, acknowledgements and standalone Bulletins resynchronize before writing. Offline
writes are not queued; a failed Tab send offers Retry only while the page stays open. A previously synchronized browser can display its last running mapping while
marked unsynchronized; a fresh offline browser shows only its route mirror and clock-unavailable
status. Mirror ages and parked-edit expiry remain wall time, as do auth, cache budgets and photo dates.

For phones, use the regular HTTPS app and PocketBase origins. Localhost production-build tests
exercise the real service worker, but do not establish physical-phone offline acceptance.

Run the ordinary gate, then `npm run test:sim` and `npm run test:sim:offline` in `web/`, sequentially.
The latter builds the production bundle, registers its real service worker, disconnects and reloads
The Route, then verifies resynchronization and excluded API caches. It also builds a second, marked
bundle and runs the update test: the two builds are swapped under the production server to stand in
for deploys, and each new version must take over at the next link tap without losing a send. Browser screenshots are retained
under `web/test-results/sim/` and `web/test-results/sim-offline/`. Record device/browser/build/source
and each manual checkpoint using [the rehearsal template](rehearsals/m4-template.md). Automated
fixtures do not establish real Saturday recording or physical-phone acceptance.

## Recording and indexing train feeds

Recording requires Node 22.18+, `METRA_API_TOKEN`, and an explicit original Chicago service date and
UTC window that includes the current time. For example, when recording on December 26:

```bash
just record saturday 2026-12-26 2026-12-26T16:00:00Z 2026-12-27T04:00:00Z
```

The command first archives `GTFS_URL` (or Metra's default static zip), verifies BNSF service for that
date, and creates `~/.chug-a-lug/recordings/saturday/`. It refuses an existing name. Each feed is polled at
least 30 real seconds apart; duplicate snapshots still get successful poll observations. Ctrl-C or
SIGTERM finishes the in-flight tick before stopping. Fetch/decode/snapshot-write failures become
failed observations; an observation-storage failure stops recording. Tokens and raw errors are not
written into the recording.

To index an old snapshot-only folder, supply the **known matching** static zip, original date and
window explicitly; the indexer cannot establish the historical provenance of a zip for you:

```bash
just index-recording saturday /path/to/matching-schedule.zip 2026-12-26 2026-12-26T16:00:00Z 2026-12-27T04:00:00Z
just inspect-recording saturday
just sim-fixture
```

Legacy metadata declares that poll history is unavailable, so future replay will use conservative
snapshot-timestamp freshness. Inspection reports truncated trailing poll data, missing/corrupt
snapshots, and unmatched trip entities. Snapshot names remain `<headerEpoch>.<feed>.pb`. New
recordings add `manifest.json`, `schedule.zip` and `polls.ndjson`. If a crash leaves manifest observation
bounds behind the append log, the complete poll rows remain authoritative. Incomplete final JSON is
ignored and reported; malformed complete rows are rejected.

`just sim-fixture` regenerates the small [deterministic fixture](../web/tests/fixtures/sim/recording/README.md).
The isolated recording test plays this synthetic fixture with its archived timetable.

Never re-date protobuf headers to pretend the recording is from another Saturday.

## Staging

A second stack beside production: Compose project `chug-a-lug-staging` (`compose.staging.yml`), data in
`~/.chug-a-lug-staging`, PocketBase on 127.0.0.1:8190 and web on 127.0.0.1:3100, the clock on
(`CLOCK=1`). Production's one `cloudflared` carries it over the external Docker network `chugalug-edge`
(both start scripts create it if missing); staging is reachable only while production's `cloudflared` runs.

- `just staging-up`, `just staging-down`, `just staging-logs [SERVICE]` (services are `staging-web` and `staging-pocketbase`: never name them `web`/`pocketbase`, or production's `cloudflared` could resolve them on `chugalug-edge`), `just staging-backup`, `just staging-from-prod` (backs staging up, takes a fresh production backup through its API, then swaps staging's `pb_data`, `gtfs` and `places` for it and waits up to 90 s for PocketBase and web; on failure the `*.previous` directories are renamed back; `recordings/` is untouched; refuses overlapping data paths, paths inside a checkout, and staging credentials that are missing or equal to production's). Staging's first start on the copy rotates every auth collection's token secrets, so no token from one stack works on the other: everyone signs in to staging again.
- On a fresh import, staging retires copied join links and deletes pending signups. The first
  upgrade also retires existing staging invitations. Issue new staging links after the upgrade.
  Subsequent restarts preserve them. A rollback stops both containers before restoring their
  mounts and verifies health afterward. If stopping fails, keep both directory sets for recovery.
- Secrets: add `STAGING_INTERNAL_SECRET` and `STAGING_PB_ADMIN_PASSWORD` (fresh random values, different
  from production's `INTERNAL_SECRET` / `PB_ADMIN_PASSWORD`) to `.env`; `staging-up.sh` refuses to start
  without them. Staging services have no `env_file`: only the allowlist in `compose.staging.yml` reaches
  them, so the tunnel token never does. A new key staging needs must be added there.
- `bash scripts/check-compose.sh` renders both compose files and checks the pins and the allowlist.
- Tunnel hostnames (dashboard fallback): Cloudflare Zero Trust -> Networks -> Tunnels -> `chugalug` ->
  Published application routes (Public Hostname tab in older dashboards) -> add two:
  `staging.chugalug.app` -> HTTP `staging-web:3000`, and `pb-staging.chugalug.app` -> HTTP
  `staging-pocketbase:8090`.
