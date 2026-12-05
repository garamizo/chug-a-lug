# Menu by phase, Manifest edit window, sealed Closing Time — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A phase-aware header menu, one Crew Board for everyone, a Manifest edit window (name, role
dropdown, Mute), a night that always ends (last train home), and Closing Time as a server-sealed
snapshot that plays on the night and every day after.

**Architecture:** UI changes in Svelte components; the person-edit endpoint extends
`pocketbase/pb_hooks/access.js`; the planner records the last train home on an impossible closing
leg; the SvelteKit server seals the night into a new `closing_snapshots` collection (watcher +
endpoint) using the pure reel code; phones only fetch and play the stored record.

**Tech Stack:** SvelteKit 2 / Svelte 5 runes, PocketBase (JS hooks, JS migrations), Vitest,
Playwright.

**Spec:** `docs/superpowers/specs/2026-12-05-menu-phases-design.md` (read it with this plan).

## Global Constraints

- All work in `/home/garamizo/chug-a-lug/.worktrees/menu-phases` on `feat/menu-phases`. First run
  `npm install` in `web/`, `cp ../../.env .`, `cp -r ../../.secrets .` (copy, never symlink).
- User-visible strings only in `web/src/lib/labels.ts`; README UI glossary is the source of names.
- Times UTC in data; render via `$lib/time.ts`; event clock (`clientClock.eventNow()` /
  `ClockContext.eventNow`) for anything about the event day.
- Tests before code. Stage explicit paths, read `git status --short` before each commit, never
  `--no-verify`. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- One test run at a time across worktrees (fixed ports, see CLAUDE.md). Never touch 8090/3000/8190/3100.
- Every task ends green on the parts it touched; the final task runs the full gate:
  `cd web && npm test && npm run check && npm run test:e2e && npm run test:clock && npm run test:sim`,
  then from the root `bash scripts/test-hooks.sh`,
  `python3 -m unittest discover -s scripts -p 'test_*.py'`, `bash scripts/check-compose.sh`.
- New page states get one line in `web/tests/e2e/layoutSweep.spec.ts`.
- Migrations: next timestamps `1759800000_last_home.js`, `1759900000_closing_snapshots.js`.

## Review Focus

1. **Staging clock rewound inside the same run after a seal:** the snapshot exists but Closing Time has
   not passed again. Expect the reel page to say "not yet" and the menu to show Live; the snapshot is
   not deleted and plays again once the clock passes Closing Time. → Task 8 test.
2. **Phone offline at Closing Time, back online later that night:** auto-open still happens once the
   snapshot is fetched. → Task 8 test (`liveDay` fetch retries on the 30 s tick).
3. **A Trainspotter or a muted person opens Closing Time from the menu the day after:** it plays (only
   put-off people are refused). → Task 6 hooks test on the list/view rule.
4. **The Conductor renames someone to a name differing only in case/spacing:** saved normalised, no
   `name_changed` row, no 409 against themselves. → Task 2 test.
5. **Walk-only run home (last stop beside the home station):** normally a walk, Closing Time is its
   arrival; a walk landing at/after midnight is made `impossible` (`after_midnight`) by the planner,
   and then `last_home_at` is that walk's arrival (past midnight), so the night closes the next
   Chicago day. → Task 4 test.

---

### Task 1: Menu by phase and one Crew Board

**Files:**
- Create: `web/src/lib/menuPhase.ts`, `web/tests/unit/menuPhase.test.ts`
- Modify: `web/src/lib/components/AppMenu.svelte`, `web/src/routes/(app)/crew/+page.svelte`,
  `web/src/lib/labels.ts` (drop `drinkScoreboard`, `comingInM5`, and `postBulletin` if now unused),
  `README.md` (glossary: Crew Board, Role window row now "Manifest only")
- Test: `web/tests/e2e/crew.spec.ts`, `web/tests/e2e/offDay.spec.ts`, any e2e that clicks
  `menu-crew`, `menu-bulletin` or `menu-plan` (`grep -rn "menu-crew\|menu-bulletin\|menu-plan" web/tests`:
  switch bulletin posting to Live's `action-bulletin`, Crew Board to the tab bar or `page.goto('/crew')`)

**Interfaces:**
- Produces: `export type MenuPhase = 'planner' | 'live' | 'closing'` and
  `menuPhase(o: { hasRoute: boolean; eventDate: string | null; today: string; closedAt: string | null }): MenuPhase`
  in `web/src/lib/menuPhase.ts`. Task 4 makes `closedAt` non-null for missed-last-train nights; no
  signature change.

- [ ] **Step 1: Unit tests** in `menuPhase.test.ts`:
  - no route → `'planner'`; `eventDate '2026-12-26'`, `today '2026-12-20'` → `'planner'`
  - `today === eventDate`, `closedAt null` → `'live'`; same with `closedAt` set → `'closing'`
  - `today '2026-12-27'` (after), `closedAt null` → `'closing'` (closedAt is always null off the day)
- [ ] **Step 2:** `npx vitest run tests/unit/menuPhase.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement `menuPhase`** (string compare of `YYYY-MM-DD` dates).
- [ ] **Step 4: e2e first** (edit tests before the component):
  - `crew.spec.ts`: delete "the Conductor makes someone a Trainspotter from the Crew Board", "the role
    window is a modal…", "a role save that fails shows inline" (they move to the Manifest in Task 3);
    rewrite "a put-off person is gone for the crew and dimmed for the Conductor" as "a put-off person
    is gone for everyone, the Conductor included"; "crew see plain names…" asserts
    `crew-name-button` count 0 for the Conductor too.
  - `offDay.spec.ts`: new test "off the day the menu has Notifications, Route Planner, Your ticket and
    Log out; the Conductor also sees Shakedown Run (sim only) and Manifest in red" — assert item
    testids `menu-notifications`, `menu-phase` (text `labels.planningPhase`), `menu-account`,
    `logout`, `menu-manifest`, and `menu-crew`, `menu-route`, `menu-bulletin` count 0; the
    Conductor-only items have class `conductor`, computed color `rgb(255, 138, 128)` (`--danger`).
  - one test on the event day (`page.clock.install`) that `menu-phase` reads `labels.livePhase` and
    links to `/live`; one on the day after reading `labels.wrapUpPhase` linking to `/live/closing`.
- [ ] **Step 5: Implement.** `AppMenu.svelte`: items in spec order; the phase slot is one button with
  `data-testid="menu-phase"` whose label/href come from
  `menuPhase({ hasRoute: liveDay.hasRoute, eventDate: liveDay.itinerary?.event_date ?? null, today: liveDay.today, closedAt: liveDay.closedAt })`
  → `/plan` `labels.planningPhase`, `/live` `labels.livePhase`, `/live/closing` `labels.wrapUpPhase`.
  Conductor items get `class="item conductor"` with `.conductor { color: var(--danger); }`. Drop
  `oncompose` prop and its wiring in `web/src/routes/+layout.svelte`. Crew page: remove `canEdit`,
  `edit`, `editing`, `reloadNow`, `RoleWindow`, the `putOff` section and the `name` snippet's button.
- [ ] **Step 6:** `npx vitest run tests/unit/menuPhase.test.ts && npm run check && npx playwright test crew offDay closing` → PASS.
- [ ] **Step 7: Commit** `feat(menu): phase slot, Conductor items in red; one Crew Board for everyone`.

### Task 2: Person-edit endpoint (name, role, Mute)

**Files:**
- Modify: `pocketbase/pb_hooks/access.js` (`setRole` → accepts `name`), comment in
  `pocketbase/pb_hooks/access.pb.js:75`
- Test: `web/tests/hooks/access.test.ts`

**Interfaces:**
- Produces: `POST /api/crawl/users/{id}/role` body `{ name?: string; role?: Role; muted?: boolean }`
  (at least one). 200 → `{ name: string; role: Role; muted: boolean }`. Errors: 403 not Conductor;
  400 bad name `"Enter a name: 2 to 32 letters, numbers, spaces, or . ' -"`; 409 `"That name is taken."`;
  400 role/mute on yourself or a Conductor (existing messages). Name alone on a Conductor row that is
  not you is allowed. Name on yourself through this endpoint: 400 `"Change your own name on Your ticket."`
  (the client uses the users update path for self, Task 3).

- [ ] **Step 1: Hooks tests** in `access.test.ts` (follow its existing setRole tests):
  - Conductor renames a crew member → 200, record `name`/`name_key` updated, one `access_log` row
    `event 'name_changed'`, `actor` = Conductor id, `detail 'was <old>'`.
  - rename + role in one call → both saved; logs `name_changed` and `role_changed`.
  - taken name (another user's, any case) → 409, nothing saved (role in the same call unchanged).
  - `'  bob   smith '` → saved `'bob smith'`; renaming `Bob` to `bob` → 200, no `name_changed` row.
  - name only on another `is_admin` user → 200; role on them → 400 (existing).
  - non-Conductor → 403; empty body → 400.
- [ ] **Step 2:** `bash scripts/test-hooks.sh` (or `cd web && npm run test:hooks -- access`) → new tests FAIL.
- [ ] **Step 3: Implement** in `setRole`: parse with `require(`${__hooks}/names.js`)`; inside the
  existing transaction re-read the user, refuse a `name_key` held by another id, set `name` and
  `name_key`; relax the "Conductor's role can't be changed" refusal to role/mute only; after commit log
  `name_changed` with `crew.logEvent` exactly as `access.pb.js:119-120` does but with
  `actor: e.auth.id`. Respond with the saved name, role, muted.
- [ ] **Step 4:** hooks tests → PASS.
- [ ] **Step 5: Commit** `feat(access): the Conductor renames crew from the person-edit endpoint`.

### Task 3: Manifest edit window

**Files:**
- Create: `web/src/lib/components/PersonWindow.svelte` (replaces `RoleWindow.svelte`, which is deleted)
- Modify: `web/src/routes/(app)/crew/access/+page.svelte`, `web/src/lib/labels.ts`
  (`editPerson` aria label "Edit {name}", `nameLabel`, `emailLabel`), `web/src/lib/icons.ts`
  (add `edit` pencil path if none), `README.md` glossary (Role window → edit window on the Manifest)
- Test: `web/tests/e2e/manifest.spec.ts`, `web/tests/e2e/mute.spec.ts` (role-window testids),
  `web/tests/e2e/layoutSweep.spec.ts` (one line: Manifest with the edit window open)

**Interfaces:**
- Consumes: Task 2's endpoint.
- Produces: `PersonWindow` props
  `{ person: { id: string; name: string; email: string; role: Role; muted: boolean; self: boolean; admin: boolean }; onclose: () => void; onsaved: () => void }`.
  Testids: `person-window`, `person-name`, `person-email`, `person-role` (the `<select>`),
  `person-role-hint`, `role-option-mute` (kept), `person-save`, `person-cancel`, `person-error`;
  Manifest button `edit-person`.

- [ ] **Step 1: e2e** in `manifest.spec.ts` (port the three removed Crew Board role tests here, on
  the new testids), plus:
  - "the edit button opens name, fixed email, role dropdown with its hint, and Mute": select
    Trainspotter → hint text `copy.roleTrainspotterHint`; select Put off → Mute hidden.
  - "renaming someone updates the Manifest and the access log shows Name changed".
  - "a taken name shows the server's message inline and saves nothing".
  - "the Conductor renames themselves: no role or Mute fields; the header menu's Your ticket shows the
    new name; saving Your ticket keeps it".
  - Mute and Put off still ask `confirm` (reuse existing dialog handling).
- [ ] **Step 2:** `npx playwright test manifest mute` → FAIL.
- [ ] **Step 3: Implement `PersonWindow`** from `RoleWindow`: native modal `<dialog>` as now; `<select>`
  bound to `chosen`, hint `<small data-testid="person-role-hint">` for the chosen option; role/Mute
  only when `!person.self && !person.admin`. Save: if `self`, `pb.collection('users').update(id, { name })`
  then `pb.authStore.save(pb.authStore.token, record)` (as `account/+page.svelte:9`); otherwise one
  `POST /api/crawl/users/{id}/role` with only the changed fields. Same error display as today.
  Manifest: pencil `IconLink`-style button beside each `<strong>` name, `data-testid="edit-person"`,
  for every row (self and Conductors included); remove the `open-role-window` button.
- [ ] **Step 4:** `npx playwright test manifest mute layoutSweep && npm run check` → PASS.
- [ ] **Step 5: Commit** `feat(manifest): edit window with name, role dropdown and Mute`.

### Task 4: The night always ends (last train home)

**Files:**
- Create: `pocketbase/pb_migrations/1759800000_last_home.js` (adds `legs.last_home_at`, DateField,
  optional; down removes it)
- Modify: `web/src/lib/metra/plan.ts` (run-home branch ~l.290-309; `ComputedLeg` gains
  `lastHomeMin?: number`), `web/src/lib/metra/compute.ts` (map to `lastHomeAt`),
  `web/src/lib/server/plan.ts` (`PlannedLeg.lastHomeAt?: string`),
  `web/src/lib/server/recompute.ts` (the only leg writer, l.55-59: persist `last_home_at`),
  `web/src/lib/types.ts` (`Leg.last_home_at?: string`), `web/src/lib/live/current.ts`
  (`crawlEnd`, `currentStop` l.133), `web/src/lib/live/day.svelte.ts` (`closedAt` l.118-124),
  `docs/FEATURES.md` (end-of-night rule)
- Test: `web/tests/unit/plan.test.ts`, `web/tests/unit/current.test.ts`,
  `web/tests/unit/liveDay.test.ts`, `web/tests/hooks/migrations.test.ts`,
  `web/tests/unit/recompute.test.ts` or `planCommit.test.ts` (persistence)

**Interfaces:**
- Produces: `lastTrainHome(s: Schedule, from: string, to: string, date: string): number | null` in
  `plan.ts` — the latest arrival `< MINUTES_PER_DAY` over **every** journey from `from` to `to` that
  day: direct trips (`nextTrips(..., Infinity)`) and the same downtown walk/transfer combinations
  `planLeg` considers, enumerated without `journeysByBoard`'s dominance filter (it drops a slower
  local overtaken by an express). Null when none.
  Impossible closing legs carry `lastHomeMin`: walk-only home → the walk's arrival (may be ≥ 1440);
  otherwise `lastTrainHome(...) ?? atStation` (no service: the crew's arrival at the station, spec
  goal 6). Never set on possible legs.
  `crawlEnd` returns `{ at: new Date(closing.last_home_at) }` for an impossible closing leg with
  `last_home_at`; `{ at: null, reason: 'no_run_home' }` only when it is missing (old rows).
  `routeFinish` unchanged.

- [ ] **Step 1: Unit tests.**
  - `plan.test.ts`: on the fixture schedule, a last stop whose `atStation` is after the last
    home-bound departure → closing leg `impossible` with `lastHomeMin` = that last train's arrival
    (assert the exact minute from the fixture); `after_midnight` case → `lastHomeMin` is the latest
    arrival before 1440, not the post-midnight one; a date with no service → `lastHomeMin === atStation`;
    a slower local arriving 23:00 overtaken by an express arriving 22:30 → 23:00 (fixture schedule
    built in the test); a transfer journey arriving later than any direct one wins; walk-only home
    before midnight → `kind 'walk'`, no `lastHomeMin`; walk-only home past midnight →
    `impossible`, `lastHomeMin` = walk arrival (≥ 1440).
  - `current.test.ts`: impossible closing leg with `last_home_at` → `crawlEnd().at` equals it;
    `currentStop` at `now >= last_home_at` → `source 'after'`, before → `'clock'`; with an override at
    the last stop and a fresh closing leg → `'after'` after `last_home_at`; stale (not `closingFresh`)
    → `'override'`.
  - `liveDay.test.ts`: event day, impossible closing leg with `last_home_at` in the past → `closedAt`
    equals it.
  - `migrations.test.ts`: `legs` has optional `last_home_at`.
  - persistence (`recompute.test.ts`): after `recomputeItinerary`, the stored closing leg record has
    `last_home_at`; a commit through `/api/plan/commit` does too (`planCommit.test.ts`).
- [ ] **Step 2:** run those files → FAIL.
- [ ] **Step 3: Implement** per Interfaces. In `day.svelte.ts` `closedAt`: replace the
  `closing.kind === 'impossible'` early return with `crawlEnd(...).at` (null only for `no_run_home`).
- [ ] **Step 4:** `npm test && npm run check && bash scripts/test-hooks.sh` → PASS.
- [ ] **Step 5: Commit** `feat(plan): a missed last train ends the night at its arrival home`.

### Task 5: Shared closing rule and a server-safe reel builder

**Files:**
- Create: `web/src/lib/live/closingTime.ts`, `web/src/lib/live/sealed.ts`,
  `web/tests/unit/closingTime.test.ts`, `web/tests/unit/sealed.test.ts`
- Modify: `web/src/lib/live/reel.ts` (drop `stopPhoto` import; `stop` slide loses `photo`),
  `web/src/lib/components/ClosingReel.svelte` (until Task 8: look the venue photo up with
  `stopPhoto(liveDay.stops.find((x) => x.id === s.stopId))` so `npm run check` stays green),
  `web/src/lib/live/day.svelte.ts` (`closedAt` calls `closingPassed`), `web/tests/unit/reel.test.ts`
  if it asserts `photo`

**Interfaces:**
- Produces (`closingTime.ts`):
  `closingPassed(o: { eventDate: string; startTime: string; stops: Stop[]; legs: Leg[]; anchor: { stopId: string; at: string } | null; now: Date }): string | null`
  — ISO closing instant when sealing is permitted, else null. Event day (Chicago, `todayInTz(now) === eventDate`):
  `currentStop(stops, legs, now, { startAt, override: anchorOnEventDay(eventDate, anchor, now) ? anchor : null }).source === 'after'`
  → `crawlEnd(...).at`. After the event date: `crawlEnd(...).at` when `now >= at`. Before: null.
  `liveDay.closedAt` becomes `this.isEventDay ? closingPassed({... now: this.now }) : null` (off-day
  idle invariant unchanged).
- Produces (`sealed.ts`):
  ```ts
  export type SealedSlide =
    | Extract<Slide, { kind: 'title' | 'message' | 'spikes' | 'drinks' | 'finale' }>
    | { kind: 'stop'; stopId: string; name: string; station: string; at: string; image: string | null }
    | { kind: 'photo'; image: string; cheers: number; author: string; caption: string };
  export type ImageWant = { key: string; source: 'media' | 'place'; recordId: string; file: string; thumb: '1200x0' | '400x300' };
  export function planImages(slides: Slide[], media: Media[], stops: Stop[]): ImageWant[];
  export function sealSlides(slides: Slide[], stored: Map<string, string | null>): SealedSlide[];
  ```
  `key` is `media:<id>` / `place:<stopId>`; `stored` maps key → snapshot file name, or null when the
  picture was permanently unavailable (photo slide dropped; stop keeps `image: null`).
  `slideText` and `eventfulReel` accept `SealedSlide`.

- [ ] **Step 1: Unit tests.** `closingTime.test.ts`: before / event day before arrival / event day
  after arrival → instant / stale anchor at last stop → null / day after → instant / missed last train
  (`last_home_at`) → that instant / arrival 23:58 checked at 00:05 next day → instant.
  `sealed.test.ts`: `planImages` lists one `1200x0` per photo slide and one `400x300` per stop with a
  place photo, video media excluded; `sealSlides` drops a photo slide whose key maps to null and keeps
  a stop with `image: null`; names/captions copied verbatim.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement.** No `$lib/pb` import anywhere under `lib/live/reel.ts`, `sealed.ts`,
  `closingTime.ts` (they must run in Node).
- [ ] **Step 4:** `npm test && npm run check` → PASS.
- [ ] **Step 5: Commit** `refactor(closing): shared closing rule and a server-safe reel builder`.

### Task 6: `closing_snapshots` and the server seal

**Files:**
- Create: `pocketbase/pb_migrations/1759900000_closing_snapshots.js`,
  `web/src/lib/server/closing/seal.ts`, `web/src/routes/api/closing/seal/+server.ts`,
  `web/tests/hooks/closingSnapshot.test.ts`
- Modify: `web/src/lib/types.ts` (`ClosingSnapshot`)

**Interfaces:**
- Collection `closing_snapshots`: `itinerary` (relation, required, cascade delete), `event_date`
  (text `YYYY-MM-DD`), `run_id` (text, may be empty), `closed_at` (date), `slides` (json),
  `images` (file, multiple, max 200, `protected: true`, 5 MB each, `image/*`), `sealed_late` (bool).
  Unique index on `(itinerary, event_date, run_id)`. `listRule`/`viewRule`:
  `@request.auth.collectionName = "users" && @request.auth.role != "put_off"`; create/update/delete:
  null (superuser only).
- `seal.ts`:
  `sealNight(pb: PocketBase, itineraryId: string, context: ClockContext): Promise<{ status: 'not_yet' } | { status: 'sealed'; snapshot: ClosingSnapshot } | { status: 'no_route' }>`.
  Runs inside the itinerary's recompute queue (export `withItineraryQueue(id, fn)` from
  `recompute.ts` and use it for both recompute and seal), so it never reads legs mid-rewrite.
  Steps: read itinerary, stops (`expand: 'place'`), legs, `findAnchor`; stops present but no closing
  leg ⇒ `not_yet` (legs being written); `closingPassed(... now: new Date(context.eventNow))`
  → null ⇒ `not_yet`; existing record for the key ⇒ return it; else read the night once
  (`dayBounds(event_date)`; drinks/media/messages `expand: 'user'`; reactions; users with
  `ROSTER_FIELDS`), compute rider filter, mute cut-offs, `spikes(...)`, `stopWindows`, `buildReel`,
  `planImages`; download each want through `pb.files.getURL(record, file, { thumb, token })`
  (404, or a body over 5 MB — check `Content-Length`, then count bytes while reading and stop at the
  cap — ⇒ null; other non-2xx/network ⇒ throw); `sealSlides`; create the record as one multipart
  `FormData` under `simulationClock.withEventWrite(context.enabled ? context.revision : undefined, …)`.
  A unique-key conflict ⇒ fetch and return the winner. `sealed_late = true` when
  `eventNow - closed_at > 5 min`, plus an `event_log` row `kind 'closing_sealed'`.
  `run_id` = `context.enabled ? context.runId : ''`.
- Endpoint: `POST /api/closing/seal` body `{ itinerary: string }`, `requireUser(request, { fresh: true })`,
  403 for put-off; 200 `{ status, snapshot? }` (snapshot as the record JSON).

- [ ] **Step 1: Hooks tests** in `closingSnapshot.test.ts` (pattern: `web/tests/hooks/recompute.test.ts`
  and `setup.ts`; seed with the helpers those use): seal before Closing Time → `not_yet`; after →
  record with slides and image files; second call → same id, one row; two concurrent calls → one row,
  both return it; after seal, delete a media row, rename and put off a user → re-read snapshot
  unchanged; a media file missing on disk (delete the file, keep the row) → that photo slide absent,
  seal succeeds; a picture over 5 MB → omitted, seal succeeds; a transient download failure → no
  record, the next call seals; a seal started while a recompute is between deleting and recreating
  legs waits for it (pause recompute with a test hook) and uses the new legs; snapshot list/view and
  `images` file URL without a token → refused for anonymous and put-off; Trainspotter and muted user can read; missed-last-train route seals at `last_home_at`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement** migration, `seal.ts`, endpoint.
- [ ] **Step 4:** `bash scripts/test-hooks.sh && npm run check` → PASS.
- [ ] **Step 5: Commit** `feat(closing): the server seals the night into closing_snapshots`.

### Task 7: The watcher

**Files:**
- Create: `web/src/lib/server/closing/watcher.ts`, `web/tests/unit/closingWatcher.test.ts`
- Modify: `web/src/hooks.server.ts`, `web/tests/browser-config.ts`

**Interfaces:**
- Produces: `startClosingWatcher(deps: { tick: () => Promise<void>; everyMs?: number }): () => void`
  (default 30 000 ms; never overlaps ticks; logs and swallows errors). The production `tick`:
  `simulationClock.readContext()`, resolve the current route like `pb_hooks/current.js`
  (`crawl_settings.current_itinerary`, else newest locked), `sealNight(await adminPb(), id, context)`.
  Started once from `hooks.server.ts` unless `process.env.CLOSING_WATCHER === '0'`.
- Harness: `web/tests/browser-config.ts` web server `env` gets `CLOSING_WATCHER: '0'` for the e2e
  and clock suites (browser `page.clock` cannot steer the server's clock) and leaves it on for the
  sim suite, which moves the server clock.

- [ ] **Step 1: Tests.** Unit, fake timers: ticks every 30 s; a slow tick is not overlapped; a
  throwing tick is logged and the next one runs; the stop function stops it. Integration in
  `web/tests/sim/closing.spec.ts`: move the server clock past Closing Time with no phone open on Live
  → within 45 s a `closing_snapshots` row exists (read as superuser).
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** `npm test` PASS.
- [ ] **Step 5: Commit** `feat(closing): the server seals at Closing Time on its own`.

### Task 8: Phones play the snapshot

**Files:**
- Modify: `web/src/lib/live/day.svelte.ts` (remove `closingReel`, `reelReady`, `checkClosing`,
  `closingAsk`/`closingFor`/`feedOk` and whatever only they use; add snapshot state),
  `web/src/routes/(app)/+layout.svelte` or the poller in `day.svelte.ts` that called `checkClosing`
  (l.~504/530), `web/src/lib/components/ClosingReel.svelte`, `web/src/routes/(app)/live/+page.svelte`
  (auto-open l.55-70), `web/src/lib/live/closing.ts` (key on event date), `web/src/lib/labels.ts`
- Test: `web/tests/unit/liveDay.test.ts`, `web/tests/unit/closing.test.ts`,
  `web/tests/unit/reelPlayer.test.ts` (if slide shape changes), `web/tests/e2e/closing.spec.ts`,
  `web/tests/sim/closing.spec.ts`, `web/tests/clock/clock.spec.ts`, `web/tests/e2e/layoutSweep.spec.ts`

**Interfaces:**
- Consumes: Task 6 endpoint and `ClosingSnapshot`; Task 5 `SealedSlide`, `closingPassed`.
- Produces on `LiveDay`:
  `snapshot: ClosingSnapshot | null`, `snapshotState: 'idle' | 'loading' | 'not_yet' | 'error' | 'ready'`,
  `fetchSnapshot(): Promise<void>` (POSTs `/api/closing/seal` for the current route; discards a reply
  whose itinerary/event date/run no longer match; never touches `feed`).
  Called by the poller when `closedAt` is set and `snapshot` is null (each 30 s tick until ready),
  and by `/live/closing` on mount and Try again (event day or after it).
  `closingScope` becomes `{ itinerary, date: event_date, runId }`.
- Images: `pb.files.getURL(snapshot, name, { token })`, asking `pb.files.getToken()` afresh for
  each image as it is preloaded (tokens live ~2 min); an image that fails to load is retried once
  with a new token before it counts as broken.

- [ ] **Step 1: Tests first.**
  - `liveDay.test.ts`: `fetchSnapshot` sets `ready` with the record; `not_yet` reply → `not_yet`;
    network failure → `error`; a reply after the route changed is ignored; `feed` untouched.
  - `closing.spec.ts` (e2e, page clock): before Closing Time unchanged; on the day after with a
    sealed snapshot (seal via the endpoint in the test's setup with the server clock past Closing Time,
    or create the record as superuser), the menu's Closing Time opens the reel and the slides play;
    endpoint failure shows `reel-retry`, clicking it recovers. Staging-clock rewind case (Review
    Focus 1) belongs in `clock.spec.ts`.
  - `sim/closing.spec.ts`: existing auto-open test now passes on the snapshot without visiting
    `/live/closing` first; first fetch failing then succeeding still auto-opens (Review Focus 2).
  - `clock.spec.ts`: set the staging clock to the day after a crawl → menu Closing Time plays the
    reel; rewind to before Closing Time in the same run → reel page says not yet, menu shows Live.
  - `layoutSweep.spec.ts`: one line for the reel on a later day.
  - `closing.spec.ts`: on the day after, Live never auto-opens the reel even with a snapshot.
  - unit (`ClosingReel` image helper or `closing.test.ts`): an image failing once is retried with a
    fresh token; paused past token expiry, the next image still loads.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement.** `ClosingReel` takes slides/images from `liveDay.snapshot` (`SealedSlide`,
  `image` names → token URLs), renders `wait` states from `snapshotState`; keep everything else
  (player, leave logic, ✕). Live's auto-open reads `ready: liveDay.isEventDay && liveDay.closedAt !== null && liveDay.snapshotState === 'ready'`
  and `eventful: eventfulReel(liveDay.snapshot?.slides ?? [])`: never on a later day. The reel page shows "not yet" whenever
  `closingPassed` is null for the current clock, even if a snapshot exists (Review Focus 1).
- [ ] **Step 4:** `npm test && npm run check && npm run test:e2e && npm run test:sim && npm run test:clock` → PASS.
- [ ] **Step 5: Commit** `feat(closing): phones play the sealed night, on the night and after`.

### Task 9: Docs and full gate

**Files:**
- Modify: `README.md` (glossary: Closing Time sealed snapshot; menu), `docs/FEATURES.md` (menu by
  phase, Closing Time snapshot, end of night), `docs/ROADMAP.md` (M5: replay done, Drink scoreboard
  placeholder removed; follow-up "rehearsal stack signs in by email" branch)

- [ ] **Step 1:** Update the docs.
- [ ] **Step 2:** Full gate from Global Constraints → all PASS (report counts).
- [ ] **Step 3: Commit** `docs: menu by phase, Manifest edit window, sealed Closing Time`.
