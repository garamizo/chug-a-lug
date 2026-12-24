# Working in this repo

## New work goes in a worktree

Start every new piece of work in its own git worktree, on its own branch — **including the design
spec and the implementation plan**, not just the code. The spec and plan are part of the work, so
they belong on the same branch as the change they describe; writing them on `main` means `main`
carries a plan for something that does not exist yet, and a change of direction leaves it stranded.

```bash
git worktree add .worktrees/m3-live -b feat/m3-live
cd .worktrees/m3-live
```

`.worktrees/` is git-ignored. The harness's worktree tooling may use `.claude/worktrees/` instead;
either is fine, both are ignored.

`main` is the trunk and its history is linear — no merge commits. Land work with a fast-forward:

```bash
git checkout main && git merge --ff-only feat/m3-live && git push origin main
git worktree remove .worktrees/m3-live && git branch -d feat/m3-live
```

## What a fresh worktree does not inherit

Everything below is git-ignored, so a new worktree starts without it:

- **`web/node_modules`** — run `npm install` in `web/` before any test or type check.
- **`.env` and `.secrets/`** — **copy** them from the main checkout (`cp .env`, `cp -r .secrets`).
  Never symlink anything into a worktree. Without them Google Places and the Metra realtime feed are
  unconfigured, and the app degrades to "Timetable only".

Runtime state is *not* on that list: the database, GTFS zip, Places budget counters and recordings
live in **`~/.chug-a-lug`** (`CHUG_DATA`), outside every checkout, and every worktree already reads
the same copy. Backups go to `~/.chug-a-lug/backups` (`BACKUP_DIR`), beside `pb_data` and never inside
it or any other folder a backup copies (`backup.py` refuses those).

## Never let git near runtime state

On 2026-09-26 a symlink named `data`, created in a worktree and swept in by `git add -A`, reached
`main`. The fast-forward then deleted the real `data/` directory, production database and its
backups included: **git treats ignored files as expendable** whenever a tracked path needs their
place. So:

- Stage explicit paths (`git add web/src/... README.md`), not `git add -A` or `git add .`, and read
  `git status --short` before every commit for anything you did not mean to write.
- `.githooks/pre-commit` refuses symlinks and anything at `data`, `.env`, `.secrets` or `pb_data`.
  It is enabled per clone with `git config core.hooksPath .githooks`; do not bypass it with `--no-verify`.
- Never point `CHUG_DATA` or `BACKUP_DIR` inside a checkout.

## One test run at a time, across all worktrees

The harnesses bind fixed ports, so two worktrees cannot run them simultaneously:

- e2e (`npm run test:e2e`): **15173** for the web server, **18093** for its PocketBase.
- Hooks (`bash scripts/test-hooks.sh`): three passes run at once, each with its own PocketBase:
  **18090** for the normal pass's, **18091** for the simulation pass's, **18092** for the clock pass's;
  **18095** for `recompute.test.ts`'s listener.
- Clock e2e (`npm run test:clock`): **15175** for the web server, **18097** for its PocketBase.
- The production stack (`just up`): **8090** for PocketBase, **3000** for the web server.
- The staging stack (`just staging-up`): **8190** for PocketBase, **3100** for the web server.
- **12525–12526** for the SMTP sink and its control API
  (`web/scripts/test-fakes.mjs`).

Never point a dev or test server at 8090, 3000, 8190 or 3100 — those are the live and staging stacks on this machine.

## Deploying

When a change is ready for the user's review, always run `just staging-up` from its verified
worktree. Check the changed page or behavior at `https://staging.chugalug.app` and include the
staging link in the review handoff. Leave merging to the user and deploy to production only on
explicit request. Before removing a merged worktree that staging still mounts, run
`just staging-up` from the merged checkout to move the bind mounts.

`just up` runs the one real stack (`docker compose up -d --build`). Production therefore tracks
the working tree of the checkout you run it in, not `origin/main`. Check freshness with
`docker images | grep chug` against your last edit, never against git. `pb_hooks/` and
`pb_migrations/` are read-only bind mounts, so migrations apply on a PocketBase restart without a
rebuild.

## Traps worth knowing before you debug them

- **`pb_hooks/planning.pb.js` forces every new itinerary to `status: draft`**, superusers included.
  Locking one is an *update*, never a create — seeds and fixtures have to follow the same path.
- **PocketBase list rules filter, they do not reject.** An unauthorised read is `200` with zero rows,
  never `403`. Assert on the empty page, not the status code.
- **protobufjs serves absent fields from the prototype.** An omitted `end` reads as `Long(0)` and an
  omitted enum as its first value, so check `hasOwnProperty` before interpreting either. `finish()`
  returns a Node `Buffer` over a shared pool and `Buffer.slice()` does not copy — use
  `new Uint8Array(b).buffer` when you need the bytes alone.
- **The repo root has no `package.json`.** A script that imports a dependency has to live under
  `web/`, because Node resolves ESM imports from the importing file's location.
- **Times are UTC in the database and in every API payload.** Rendering to America/Chicago happens
  only through `$lib/time.ts`; "today" on the live day means Chicago's today (`todayInTz`).
- **There are no check-ins:** Live follows the clock over the saved plan; the event-day Save gate takes
  the crew's position from that same clock (`savedPosition`). `recomputeLegs` plans from `start_time`.
  The `checkins` collection stays for old rows only; nothing in the app reads or writes it.
- **`ItineraryView` writes nothing itself.** It calls its `actions` prop: a draft passes
  `recordActions` for immediate writes, the locked-route editor stages changes, and only Save through
  `POST /api/plan/commit` persists those edits. Do not sneak a PocketBase write into a shared control.
- **Nothing may plan legs except `computeLegs`.** Preview, commit and recompute share it so a preview
  cannot disagree with a save. The Save gate and server also share `impossibleAhead`: impossible
  legs behind the crew are history, not blockers.
- **Svelte `$state` values are proxies; IndexedDB cannot structured-clone them.** Mirror the raw
  PocketBase responses before assigning them into state, or storage can fail while the screen works.
- **Seeding stops fires the recompute hook.** The planner replaces seeded leg times with its own
  answer. A test clock based on the fixture's hand-written departure may be watching the wrong train.

- **Users are keyed by email.** Production signs in by email and password only, and every sign-in passes
  `crew.signInGuard`. Sign-up needs the Conductor's join link (`/api/crawl/join*`); there are no
  boarding requests or decoys. Tests mint sessions by impersonation (`loginToken`,
  `sessionFor`), never through a backdoor route.

- **Simulation has event time and wall time.** Use the shared clock for the live day, Tab,
  planning and Bulletins. Cache ages, auth, timeouts, parked-edit expiry and file capture metadata
  stay on wall time. Unknown offline Railroad Time is not today's date.
- **Off the event day the live day is idle; test Live on staging by setting the clock.** On any date
  that is not the current route's `event_date`, `liveDay.here` is null: no board, banner, Closing
  Time, trains or alerts, and Live says See you. Everything people post is stamped by the server;
  chat and the Tab read only the server's today (`/api/day`, `dayBounds`).
- **The current route is `crawl_settings.current_itinerary`**, falling back to the newest locked
  route. Client (`$lib/live/route.ts`) and hooks (`pb_hooks/current.js`) must agree.
- **Capture clock context through preview/commit/recompute.** Save carries preview `clockRevision`;
  autonomous and nested recomputes use event-write leases. Never hold a clock mutex while awaiting
  the hook's itinerary queue.
- **Browser clock ownership is the app layout.** Dispose polling and listeners on logout. Reject
  late revisions/requests, scope route mirrors to run ID and keep simulation APIs out of Workbox.
  A same-revision clock sync must not invalidate the editor preview: use the derived revision.

## Conventions

- User-visible strings live only in `web/src/lib/labels.ts`. The README's UI glossary is the source
  of truth for the names.
  The one exception is the family guide's prose and its own controls at `/docs`, which live in
  `web/src/lib/guide.ts`; it still takes the names of things from `labels.ts`.
- Tests are written before the code they cover, and each task ends with everything green:
  `cd web && npm test && npm run check && npm run test:e2e && npm run test:clock`, then from the root
  `bash scripts/test-hooks.sh`, `python3 -m unittest discover -s scripts -p 'test_*.py'` and
  `bash scripts/check-compose.sh`.
- A new page or page state gets one line in `web/tests/e2e/layoutSweep.spec.ts`, which checks generic
  layout rules (`layoutRules.ts`) at phone width. `login()` in the e2e helpers only signs in: open the
  page you want next (`openHome()` for the home screen).
