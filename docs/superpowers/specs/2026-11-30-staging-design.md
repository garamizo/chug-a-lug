# Staging instance, Conductor clock, no practice days

Date: 2026-11-30. Status: draft for review.

## Why

Production (chugalug.app) is where real crew sign up and build routes before the 2026-12-26 event. Today
the same database also holds the Conductor's tests, and the only way to see Live is a *practice day*: Live
runs the current route's timetable at today's time. The Conductor wants:

- a separate **staging** instance at `staging.chugalug.app` to test on, holding today's content;
- production **wiped clean** (accounts included), so real users start from nothing;
- **no practice days**; instead, on staging only, the Conductor sets the clock (day and time) to test
  anything, the event day included;
- a `just` recipe that **replaces** staging's data with a copy of production's, to test routes that real
  users built.

## Decisions (made with the user)

1. The clock control exists on **staging only**. Production always runs on wall time.
2. "Wipe production" means **everything**: a fresh PocketBase database, accounts included. The Conductor
   account is recreated at start from `CONDUCTOR_EMAIL` (`ensureConductor`) with a random password; the
   Conductor signs in through the password-reset email. Crew re-join through a new join link.
3. The copy recipe **replaces** staging's data (after backing staging up); it never merges.

## Goals / non-goals / anti-goals

- Goals: the four bullets in *Why*; staging built from whichever checkout runs it, so a feature branch
  can go to staging before production.
- Non-goals: merging databases; a clock on production; changing the Shakedown Run (`compose.sim.yml`,
  `/sim` under `SIM=1`, the sim test suite), which stays as is.
- Anti-goals: anything that lets staging write to production's data or lets a staging-only switch reach
  production; the rehearsal shared-password login (`/api/crawl/login`) on any public instance.

## Approaches considered

- **A. Reuse Railroad Time, split from the rest of `SIM=1` (chosen).** The app already threads "event
  now" through the server (`simulationClock.readContext()`), the client (`clientClock.eventNow()`) and the
  hooks (`pb_hooks/clock.js eventNow`): Live, Tab, check-ins, Bulletins, preview/commit/recompute with
  `clockRevision`. `SIM=1` currently bundles that clock with fixture/recorded feeds, the rehearsal login,
  `no-store` fetches and a skipped Conductor demotion. A new switch turns on the clock alone, with a new
  clock source that uses the real GTFS and live feeds.
- B. Run staging as a full Shakedown Run: brings the shared-password login onto a public site holding
  real accounts, and only replays recordings or a fixture timetable. Rejected.
- C. A new clock-offset setting: duplicates the event-time plumbing above and would drift from it.
  Rejected.

## 1. The `CLOCK` switch

- New env `CLOCK=1` (server and hooks) and `PUBLIC_CLOCK=1` (client, baked into the web image like
  `PUBLIC_SIM`). Clock enabled = `SIM=1 || CLOCK=1` in all three places that read it today:
  `web/src/lib/server/env.ts` (`simEnabled` → the clock service), `web/src/lib/sim/clock.svelte.ts:85`
  (`ClientClock`), `pocketbase/pb_hooks/clock.js:5`.
- Everything else `SIM=1` turns on stays keyed to `SIM`/`PUBLIC_SIM` only: `/api/crawl/login`
  (`login.pb.js`), the rehearsal login form and `pb_auth_rehearsal` cookie (`login/+page.svelte`,
  `pb.ts`), skipping the Conductor demotion (`crew.js:107`), the launcher seed path. Staging behaves like
  production in all of these.
- `no-store` on every fetch (`api.ts:20`, `pb.ts:43`) follows the clock: `PUBLIC_SIM=1 || PUBLIC_CLOCK=1`.
  Anchor and Bulletin list reads carry no clock revision, so a Workbox-cached list from before a seek
  could otherwise come back on a slow connection (Codex 4).
- **Run identity under `CLOCK=1`** (Codex 3): the clock row is the identity. The server service and
  `clock.js` accept the row's `run_id` instead of comparing it with `SIM_RUN_ID` (that comparison stays
  for `SIM=1`). Bootstrapping (section 2) writes `run_id = staging-<UTC timestamp>` only when it creates
  the row, so every database replacement is a new run (clients drop their revision floor and route
  mirrors, as they already do on a run change) and an ordinary restart is not.
- `compose.yml` pins `CLOCK=0` and `PUBLIC_CLOCK=0` next to the existing `SIM=0` pins, so a stray `.env`
  value can never turn the clock on in production.

## 2. A real-time clock source: `live`

`simulation_clock.source` gains a third value, `live` (migration; `readClockState` in
`web/src/lib/sim/clock.ts` and the hook's copy in `clock.js` accept it). For `source: live`:

- **No fixed day.** `serviceDate` is still stored (validation needs it) but nothing reads it; the
  service date everywhere is the Chicago date of `eventNow`. The window is wide (from 2020-01-01 to
  2100-01-01) so it never clamps in practice.
- **Following real time** is the state `rate = 1` and `epochStart == wallStart` (offset zero). A new
  command `follow` sets exactly that (`epochStart = wallStart = now`, `rate = resumeRate = 1`).
- **Seek** with `source: live` may move in either direction, to any date and time inside the window,
  running or paused (the recorded sources keep today's rules: paused, forward only). A seek keeps the
  current rate.
- The other commands (`pause`, `resume`, `rate`) behave as today. `revision`, `expectedRevision`,
  `withEventWrite` and the 409s are unchanged.
- **Trains** (`web/src/lib/server/metra/provider.ts`):
  - While following real time: exactly production's path (the remote GTFS via `liveStatic`, the live
    realtime poller, alerts).
  - Otherwise: the same `liveStatic` schedule (a GTFS schedule already holds every date; `servicesOn`
    picks a date's trips, and planning passes the itinerary's date to `computeLegs`), with empty realtime
    feeds and no alerts (as the `timetable` source does today), source reported as `timetable`. No
    per-date cache and no `file:` URL. Snapshot and default-query dates come from `eventNow`'s Chicago
    date (`/api/metra/next` defaults to it for `live`).
  - A seek to a date the downloaded GTFS does not cover shows no trains, exactly as production would on
    such a date; the clock page warns when the set date is outside the feed's calendar.
- **Bootstrapping.** When `CLOCK=1` and the clock row is missing or its `run_id` differs from
  `SIM_RUN_ID`, PocketBase start (the hooks' bootstrap, next to `ensureConductor` in `config.pb.js`)
  writes the row: `source live`, following real time, `revision` 1, a new `run_id` (section 1). This is
  what makes a freshly copied production database usable on staging. Under `CLOCK=1` the row is only
  created when missing; a row left from `SIM=1` (a different source) is replaced the same way.

Backward seeks are allowed on purpose: staging is for testing. Activity stamped at a later event time
stays in the database; Live and the Tab show a day's activity by day bounds, so after a backward seek
within one day, rows "from the future" can appear. This is accepted and documented, not fixed.

## 3. The Conductor's clock page

- The existing Railroad Time page (`web/src/routes/(app)/sim/+page.svelte`, menu entry in
  `AppMenu.svelte:34`) serves both modes. For `source: live` it shows:
  - the current event date and time;
  - a **date** input and a **time** input with **Set** (seek; Chicago time);
  - pause/resume and the rate buttons (as today);
  - **Back to real time** (`follow`), disabled while already following;
  - whether trains are live or timetable.
- Only the Conductor sees the controls (`POST /api/sim/clock` already requires `is_admin`); everyone
  else sees the time. Strings go in `labels.ts`.
- On staging every screen carries a small **Staging** badge with the railroad time (where
  `SimulationStatus.svelte` shows the rehearsal badge today), so staging is never mistaken for
  production. Shown when `PUBLIC_CLOCK=1`.

## 4. No practice days

Rule: anything that exists only so Live can run off the event day goes; anything that makes the event
day special stays.

- **Goes:** `web/src/lib/live/planClock.ts`'s projection (`projectToPlanDate`, `planNow` returns
  `realNow`); `liveDay.practice`; `?practice=1` on `/api/metra/next` and `feed.ts`; the practice-only
  alert clearing in `day.svelte.ts`; the Practice banner on Live and the Practice chip in `home.ts`;
  labels `practiceBadge` and `practiceHint`; the practice e2e (`e2e/practice.spec.ts`) and practice cases
  in other tests; the README glossary row and the "Practice days" sections in `docs/FEATURES.md` and
  `docs/OPERATIONS.md`; the "Practice is a day" trap in `CLAUDE.md` (rewritten for the staging clock).
- **Off the event day the live day is idle** (Codex 6), on every screen, the day after the event
  included: `liveDay.here` is null, so there is no compact departure banner in the app layout, no
  Closing Time, no celebrations and reels, no Metra polling (`fetchNext`) and no alerts. The gate is
  `isEventDay`, in `LiveDay` itself, so no screen can forget it. The layout's quiet/tab-bar rules that
  read `practice` read `!isEventDay` instead, with today's off-day result.
- **Live off the event day** (with a current route): a "See you <date>" screen with the route's title,
  its date and the days left (`daysUntil` in `home.ts`), or "That was <date>" after it. With no route,
  today's `no-active-route` stays. On the event day nothing changes.
- **Stays:** `isEventDay` and everything that keys on it for the event day itself (the planner gate, the
  event-day redirect to Live, chat and Tab day scoping, unread dots). Chat keeps working off the event
  day, scoped to the server's today as now. The Tab shows closed off the event day ("The Tab opens when
  the crawl does"), as it does before and after the crawl: a drink is filed under the current stop,
  and an idle day has none.
- On staging, "the event day" is wherever the clock says: set the clock to 2026-12-26 to test Live.

## 5. The staging stack

- `compose.staging.yml`, Compose project `chug-a-lug-staging`, services `pocketbase` and `web` built
  from the checkout it runs in (no `cloudflared`).
  - Data in `~/.chug-a-lug-staging` (`pb_data`, `gtfs`, `places`, `recordings`, `backups`), outside
    every checkout, never inside `~/.chug-a-lug`.
  - Ports `127.0.0.1:8190` (PocketBase) and `127.0.0.1:3100` (web). Added to the port list in
    `CLAUDE.md`.
  - `ORIGIN=https://staging.chugalug.app`, `PUBLIC_PB_URL=https://pb-staging.chugalug.app`,
    `CLOCK=1`, `PUBLIC_CLOCK=1`, `SIM=0`, `PUBLIC_SIM=0`.
  - **Own credentials** (Codex 2): `INTERNAL_SECRET` and `PB_ADMIN_PASSWORD` come from
    `STAGING_INTERNAL_SECRET` and `STAGING_PB_ADMIN_PASSWORD` in `.env`; `staging-up.sh` refuses to start
    when either is missing or equal to production's. PocketBase upserts the superuser from env at every
    start, so a copied production database gets staging's password at its first start. Every other value
    comes from the shared `.env` (Metra token, Places key, SMTP, `CONDUCTOR_EMAIL`, `PB_ADMIN_EMAIL`).
  - Staging's Places budget counters live in its own `places/`, so the shared Google key can spend up to
    the cap twice. Accepted.
  - `APP_URL=https://staging.chugalug.app`: `config.pb.js` re-applies it to PocketBase's `meta.appURL` at
    every boot, so links in staging's password-reset mail point at staging even right after a copy of
    production's database.
  - Staging sends real email through the same SMTP sender. The only mail the app sends goes to the person
    who asked for it (the join code in `join.js`, PocketBase's password reset), so staging never mails
    crew who did not act on staging. No mail guard.
  - A feature branch run on staging applies its migrations to staging's copy of production; that is the
    point of staging. `staging-from-prod` returns it to production's state.
- **Tunnel.** The existing tunnel and its one `cloudflared` carry staging. An external Docker network
  `chugalug-edge` joins `cloudflared` (production) with staging's two services, which carry the aliases
  `staging-web` and `staging-pocketbase`. Production's `web`/`pocketbase` stay off that network.
  **Isolation boundary:** staging holds no credential production accepts except people's own passwords,
  which are copies of the same people's production passwords. A new run (the clock row written on a
  fresh or copied database) rotates every auth collection's token secrets, so no token staging issues
  verifies on production, nor the reverse. It can reach production's public URLs
  like any browser, and nothing more. Both start scripts create the network if missing. The tunnel is
  dashboard-managed (`cloudflared` runs with `TUNNEL_TOKEN`; no local ingress file) and the docs show no
  Cloudflare Access in front of the app. Two public hostnames are added (cut-over step 4; dashboard steps in `docs/OPERATIONS.md` as the fallback):
  `staging.chugalug.app → http://staging-web:3000`, `pb-staging.chugalug.app →
  http://staging-pocketbase:8090`. Staging is reachable only while production's `cloudflared` runs.
- **Recipes** (`justfile`):
  - `staging-up`: `scripts/staging-up.sh` (creates the directories and the network, then
    `docker compose -p chug-a-lug-staging -f compose.staging.yml up -d --build`).
  - `staging-down`, `staging-logs`.
  - `staging-backup`: `scripts/backup.py` pointed at staging (`PB_URL=http://127.0.0.1:8190`,
    `CHUG_DATA=~/.chug-a-lug-staging`).
  - `staging-from-prod` (below).
- `just up` is unchanged except that `cloudflared` joins `chugalug-edge`.

## 6. `just staging-from-prod`

1. Back up staging (skipped, with a message, when staging has never run).
2. Back up production with `scripts/backup.py` (a consistent PocketBase backup, never a copy of a live
   SQLite file).
3. Extract the snapshot's `pocketbase.zip` into a new directory beside staging's data and check it
   (`data.db` present, the zip's own integrity test), before touching anything live.
4. Stop staging's `web` and `pocketbase`. Rename the current `pb_data`, `gtfs`, `places` to
   `*.previous` and the prepared copies into place (renames on one disk). Staging's `recordings/` is
   left alone (`SIM=0` never reads it).
5. Start staging and wait for PocketBase's health check and the web server to answer. Bootstrapping
   (section 2) creates a new clock run following real time; `ensureConductor` keeps the Conductor.
6. On success, delete the `*.previous` directories and print both snapshot paths. On any failure in
   steps 4–5, stop staging, rename the `*.previous` directories back, start it again and exit non-zero
   with the reason.

It refuses to run if the staging and production data paths resolve to the same place or either lies
inside the other or inside a checkout. Production is only read (through its backup API). The same people
can sign in on staging with their production passwords.

## 7. The cut-over (one-time operations, not code)

In order, by Claude at the end of the work, each step checked before the next:

1. `just backup` (production).
2. Merge to `main`, `just up` (production, clock off).
3. Add `STAGING_INTERNAL_SECRET` and `STAGING_PB_ADMIN_PASSWORD` (fresh random values) to the main
   checkout's `.env`, then `just staging-up` and `just staging-from-prod`: staging now holds today's
   content.
4. Claude adds the two hostnames: the tunnel routes through the Cloudflare API with the wrangler sign-in
   (it can read the `chugalug` tunnel's configuration; the update keeps the existing rules and the final
   404 rule last), and the two DNS records with `cloudflared tunnel route dns chugalug <hostname>` after
   the user's one-time `cloudflared tunnel login` (the wrangler sign-in cannot read or write DNS). Then
   check `https://staging.chugalug.app` loads and signs in.
5. Check the Conductor can get mail: request a password reset for the Conductor on staging and confirm
   it arrives (the production wipe relies on the same SMTP settings).
6. Wipe production: stop production's `pocketbase` and `web`, move `~/.chug-a-lug/pb_data` and
   `~/.chug-a-lug/places` into `~/.chug-a-lug/backups/wiped-<timestamp>/` (moved, not deleted), copy
   `places/budget.json` back (the Google spend counters survive the wipe), start again. PocketBase starts on an empty database, runs every migration, upserts the superuser and the
   Conductor. `gtfs/` (Metra's public timetable) and `recordings/` stay.
7. The Conductor signs in on production through the password-reset email and makes a new join link. If
   mail fails, the PocketBase superuser sets the Conductor's password in the admin UI
   (`http://127.0.0.1:8090/_/` from this machine).

## Tests the plan must include

- Unit: the `live` source transitions (seek either way, while running, `follow`), run identity under
  `CLOCK=1`, provider selection (following vs moved), the idle live day off the event day.
- Hooks: bootstrap creates the row once with a new run id and keeps it across restarts; hook timestamps
  (`clock.js eventNow`) follow the moved clock under `CLOCK=1, SIM=0`; `/api/crawl/login` stays 404.
- One integrated e2e project with `CLOCK=1, SIM=0` and normal sign-in (Codex 7): rehearsal login refused,
  only the Conductor can move the clock, a cross-day seek makes Live show the event day, `follow` returns
  to real time, an open page survives a run change.
- E2E: the "See you" screen and the idle layout off the event day, the day after included.
- The replacement script (Python, `scripts/`): path refusals, a corrupt zip leaves staging untouched,
  a failed start rolls back to `*.previous`.

## Left to the builder

- How the clock page lays out its inputs.
- Exact label wording, within the README glossary rules (the glossary gets a **Staging** row).
