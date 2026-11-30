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
  `pb.ts`), `no-store` fetches (`api.ts`, `pb.ts`), skipping the Conductor demotion (`crew.js:107`), the
  launcher seed path. Staging behaves like production in all of these.
- The run id comes from `SIM_RUN_ID` as today; staging sets `SIM_RUN_ID=staging`.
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
  - Otherwise: the timetable for `eventNow`'s Chicago date, built from the same live GTFS (not a `file:`
    URL), with empty realtime feeds (as the `timetable` source does today), source reported as
    `timetable`. The single-identity memo becomes per service date, so moving the clock to another day
    works without a restart (keeping the last few dates is the builder's call).
  - `/api/metra/next`'s default date is `eventNow`'s Chicago date for `live`.
- **Bootstrapping.** When `CLOCK=1` and the clock row is missing or its `run_id` differs from
  `SIM_RUN_ID`, PocketBase start (the hooks' bootstrap, next to `ensureConductor` in `config.pb.js`)
  writes the row: `source live`, following real time, `revision` one past any previous row. This is what
  makes a freshly copied production database usable on staging.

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
- **Live off the event day** (with a current route): a "See you <date>" screen with the route's title,
  its date and the days left (`daysUntil` in `home.ts`), in place of the board. With no route, today's
  `no-active-route` stays. On the event day nothing changes.
- **Stays:** `isEventDay` and everything that keys on it for the event day itself (the planner gate, the
  event-day redirect to Live, the quiet/tab-bar rules, chat and Tab day scoping, unread dots).
- On staging, "the event day" is wherever the clock says: set the clock to 2026-12-26 to test Live.

## 5. The staging stack

- `compose.staging.yml`, Compose project `chug-a-lug-staging`, services `pocketbase` and `web` built
  from the checkout it runs in (no `cloudflared`).
  - Data in `~/.chug-a-lug-staging` (`pb_data`, `gtfs`, `places`, `recordings`, `backups`), outside
    every checkout, never inside `~/.chug-a-lug`.
  - Ports `127.0.0.1:8190` (PocketBase) and `127.0.0.1:3100` (web). Added to the port list in
    `CLAUDE.md`.
  - `ORIGIN=https://staging.chugalug.app`, `PUBLIC_PB_URL=https://pb-staging.chugalug.app`,
    `CLOCK=1`, `PUBLIC_CLOCK=1`, `SIM=0`, `PUBLIC_SIM=0`, `SIM_RUN_ID=staging`; every other value
    from the shared `.env` (Metra token, Places key, SMTP, `CONDUCTOR_EMAIL`, admin credentials,
    `INTERNAL_SECRET`).
  - Staging's Places budget counters live in its own `places/`, so the shared Google key can spend up to
    the cap twice. Accepted.
  - Staging sends real email (join codes, password resets) through the same SMTP sender.
- **Tunnel.** The existing tunnel and its one `cloudflared` carry staging. An external Docker network
  `chugalug-edge` joins `cloudflared` (production) with staging's two services, which carry the aliases
  `staging-web` and `staging-pocketbase`. Production's `web`/`pocketbase` stay off that network, so
  staging cannot reach production. Both start scripts create the network if missing. The user adds two
  public hostnames in the Cloudflare dashboard (exact steps in `docs/OPERATIONS.md`):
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
3. Stop staging's `web` and `pocketbase`.
4. Replace `~/.chug-a-lug-staging/pb_data` with that snapshot's `pocketbase.zip`, and `gtfs/` and
   `places/` with the snapshot's copies (the old ones are already in step 1's backup).
5. Start staging. Bootstrapping (section 2) resets the clock to follow real time; `ensureConductor` keeps
   the Conductor.
6. Print both snapshot paths.

It refuses to run if the staging and production data paths resolve to the same place or either lies
inside the other or inside a checkout. Production is only read (through its backup API). The same people
can sign in on staging with their production passwords.

## 7. The cut-over (one-time operations, not code)

In order, by Claude at the end of the work, each step checked before the next:

1. `just backup` (production).
2. Merge to `main`, `just up` (production, clock off).
3. `just staging-up`, then `just staging-from-prod`: staging now holds today's content.
4. The user adds the two Cloudflare hostnames; check `https://staging.chugalug.app` loads and signs in.
5. Wipe production: stop production's `pocketbase` and `web`, move `~/.chug-a-lug/pb_data` and
   `~/.chug-a-lug/places` into `~/.chug-a-lug/backups/wiped-<timestamp>/` (moved, not deleted), start
   again. PocketBase starts on an empty database, runs every migration, upserts the superuser and the
   Conductor. `gtfs/` (Metra's public timetable) and `recordings/` stay.
6. The Conductor signs in on production through the password-reset email and makes a new join link.

## Left to the builder

- How the provider caches per-date schedules, and how the clock page lays out its inputs.
- Test shape: unit tests for the `live` transitions and provider selection, a hooks test for
  bootstrapping, e2e for the "See you" screen; whether the e2e harness gets a `CLOCK=1` variant or the
  clock page is covered by unit tests only.
- Exact label wording, within the README glossary rules (the glossary gets a **Staging** row).
