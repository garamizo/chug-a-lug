# Station Stay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Treat each station visit as one block of time (typed minutes per place, one Arrive, one Leave, one train) and remove Conductor check-ins entirely.

**Architecture:** Storage stays `stops.dwell_min`; the last place of a station group holds the remainder. One pure helper (`fitStation`) computes every station edit so the planner's target minute — and therefore the train — only moves on a departure pick. With no anchor, `computeLegs` always plans from `start_time`; Live follows the clock; the event-day Save gate takes "where the crew is" from the saved plan's clock position.

**Tech Stack:** SvelteKit 2 / Svelte 5 runes, TypeScript, PocketBase 0.40 (JS hooks, migrations, batch API), PocketBase JS SDK 0.28, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-05-station-stay-design.md` (read it first; this plan argues from it).

## Global Constraints

- Work only in `.worktrees/station-stay` on `feat/station-stay`. Stage explicit paths; read `git status --short` before each commit; never `--no-verify`.
- Tests are written before the code they cover. Each task ends with the full gate green: `cd web && npm test && npm run check && npm run test:e2e && npm run test:clock && npm run test:sim`, then from the root `bash scripts/test-hooks.sh`, `python3 -m unittest discover -s scripts -p 'test_*.py'`, `bash scripts/check-compose.sh`.
- One test run at a time across worktrees (fixed ports 15173/18093, 18090–18092/18095, 15175/18097, 12525–12526). `feat/menu-phases` may be running its gate: check `ss -ltn | grep -E '1517[35]|1809[0-7]'` before starting a run.
- User-visible strings only in `web/src/lib/labels.ts`; README UI glossary is the source of truth for names.
- `ItineraryView` writes nothing itself; it calls `actions`.
- `computeLegs` is the only thing that plans legs.
- Per-stop `dwell_min` stays in `0 … 600` (`MAX_DWELL`).
- Every new place starts at `dwell_min: 0`.
- A station's walk budget is `2 × Σ walk_min` of its group, minus the first place's walk for the route's first station when there is no Board at station; non-pick edits keep `T + budget` constant (clamped at 0). If the kept train becomes unreachable, the edit still lands and the editor flashes that the departure moved.
- Station edits are handed to `PlanActions.applyStation` as **intents**, fitted inside a queue against the latest stored rows (draft) or the current staged plan.
- The `checkins` collection and rows stay (no destructive migration).
- New migration file name: `pocketbase/pb_migrations/1760000000_batch.js` (menu-phases uses 17598…/17599…).

## Review Focus

1. A typed box given `""`, `"4.5"`, `"-3"`, `"601"` or `"abc"` → the stored value comes back, nothing is written (Task 8).
2. A route that visits the same station twice, non-consecutively (A@X, B@Y, C@X) → two separate visits everywhere: fit, Arrive/Leave, strip slots, Holds (Tasks 2, 8, 9, 10).
3. Legacy data whose stored group sum differs from the snapped train's choice (written by the old even spread) → typing an inner time keeps the same train (Task 2 + Task 8 e2e).
4. A draft station edit whose batch fails (offline / 5xx) → no row changed, error shown, train unchanged (Task 7).
5. On Live, at the first place of a two-place final station → the trains-home countdown shows (Task 6).

---

### Task 1: Planner times inner places from typed minutes

**Files:**
- Modify: `web/src/lib/metra/plan.ts` (`planGroup`, the "Venues kk..last share the venue time evenly" block ~lines 312–324)
- Test: `web/tests/unit/plan.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `recomputeLegs` unchanged in signature; inner legs' `readyMin` now follow `dwell_min`.

- [ ] **Step 1: Write the failing tests** in `plan.test.ts` (reuse the file's existing schedule fixtures/helpers for a two- and three-venue group at one station):
  - `inner legs leave each venue after its own dwell_min`: group `[A dwell 30 walk 5, B dwell 50 walk 5]`, no anchor → leg A→B `readyMin === arrivalAtA + 30`.
  - `inner venues are compressed from the latest backwards when the train leaves earlier than typed`: group `[A 40, B 40, C 10]` whose snapped train leaves 30 min before `S + T + walks` → A keeps 40, B shrinks, C's out leg `readyMin` is the train's; no `readyMin` goes backwards.
  - `a zero-minute venue with a zero walk gives the next venue the same arrival`: `[A dwell 0 walk 0, B ...]` → leg A→B `arriveMin === arrival at A`.
- [ ] **Step 2: Run** `cd web && npx vitest run tests/unit/plan.test.ts` — Expected: the new tests FAIL (even split).
- [ ] **Step 3: Implement** in `planGroup`: replace the `share = floor(V / n)` loop with per-venue `dwell_min` for `j = kk … n-2`; compute the venue budget `V = leave − startAt − W(kk) − walkL`; if `Σ dwell[kk..n-2] > V`, take the excess off the latest inner venues first (each down to 0) for leg times only. Never touch `dwell_min`. Keep the anchor code paths compiling (they go in Task 4).
- [ ] **Step 4: Run** the same command — Expected: PASS, including pre-existing tests (update any pre-existing assertion that encoded the even split, citing the spec).
- [ ] **Step 5: Gate + commit** `feat(plan): inner venues follow their typed minutes`.

### Task 2: `fitStation` — one helper for every station edit

**Files:**
- Modify: `web/src/lib/dwell.ts` (replace `spreadTotal`; keep `stationGroups`, `dwellOptions`, `GENERIC_DWELL`; export `MAX_DWELL`)
- Test: `web/tests/unit/dwell.test.ts`

**Interfaces:**
- Produces (used by Tasks 7, 8):
  ```ts
  export type Place = { id: string; name: string; dwell_min: number; walk_min: number };
  export type Fit =
    | { ok: true; minutes: Map<string, number>; zeroed: string[] }      // every place's new dwell_min; names cut to 0
    | { ok: false; reason: 'over_cap'; name: string };
  /** `places`: the group after the edit, in order; inner places carry their intended minutes. */
  export function fitStation(places: Place[], total: number, opts?: { fresh?: string[] }): Fit;
  /** The total that keeps the planner's target when the group's places change: max(0, T + budget(before) − budget(after)).
   *  budget = 2·Σwalk, minus the first place's walk when `opening` (route's first station, no Board at station). */
  export function keepTarget(before: Place[], after: Place[], opts: { opening: boolean }): number;
  /** The writes an edit needs: only changed rows, in group order. */
  export function changedRows(before: { id: string; dwell_min: number }[], fit: Extract<Fit, { ok: true }>): { id: string; dwell_min: number }[];
  ```
  `opts.fresh`: ids of places just created (start at 0; never reported in `zeroed`).

- [ ] **Step 1: Write the failing tests** (names and assertions):
  - `typed inner time: the last place takes the remainder` — `fitStation([A 45, B 60], 105)` → `{A:45, B:60}`; `fitStation([A 80, B 60], 105)` (A typed 80) → `{A:80, B:25}`, `zeroed: []`.
  - `over the total: the last place goes first, then the latest inner` — `[A 50, B 70, C 30]`, total 100 → `{A:50, B:50, C:0}`, `zeroed: ['C-name']`.
  - `a place typed as 0 is not reported as zeroed` — `[A 0, B 20]`, total 20 → `zeroed: []`.
  - `a newcomer is never reported as zeroed` — `fitStation([A 60, N 0], 50, { fresh: ['N'] })` → `zeroed: []`.
  - `over_cap refuses` — `fitStation([B 0], 800)` (remove A from `[400,400]`) → `{ ok: false, reason: 'over_cap', name: 'B-name' }`.
  - `keepTarget: reorder keeps T, add takes 2·walk, remove gives it back` — walks `[5, 7]`, T 100, `opening: false`: reorder → 100; add walk 4 → 92; remove the walk-7 place → 114.
  - `keepTarget without Board at: the first place's walk counts once` — `opening: true`, walks `[2, 5]`, swap the two → T changes by `5 − 2`.
  - `keepTarget never goes below 0` — T 10, add walk 6 → 0.
  - `keepTarget keeps the planner's pick` — with `plan.test.ts`'s schedule fixture, nonzero unequal walks, both with and without `startStation`: plan, apply add/remove/reorder with `keepTarget`, re-plan → the out leg's `departMin` is unchanged whenever that train is still reachable.
  - `an unreachable kept train moves to the next one` — arrival 600, walk 5, T 30, trains 635/660; add a place with walk 14 → re-planned departure 660 (documents the case the editor flashes).
  - `revisited station stays two visits` — `stationGroups` over A@X, B@Y, C@X → three groups.
  - `changedRows returns only changed rows in group order`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/dwell.test.ts` — FAIL (no exports).
- [ ] **Step 3: Implement** the three functions. Keep `spreadTotal` and `groupWriter` exported and working (ItineraryView and existing tests use them) until Task 8 deletes them.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Gate + commit** `feat(dwell): fitStation keeps a station's train through every edit`.

### Task 3: Save gate — "where the crew is" from the saved plan

**Files:**
- Modify: `web/src/lib/live/cohesion.ts`, `web/src/routes/api/plan/commit/+server.ts` (~lines 135–155), `web/src/lib/server/recompute.ts` (line ~8 imports `impossibleFromAnchor`: switch to `impossibleAhead` with the position computed from the rows it just planned against, `null` off the event day), `web/src/routes/(app)/plan/[id]/edit/+page.svelte` (`blockers`, ~line 236)
- Test: `web/tests/unit/cohesion.test.ts`, `web/tests/unit/planCommit.test.ts`

**Interfaces:**
- Consumes: `currentStop` from `$lib/live/current` (call it without `override`).
- Produces:
  ```ts
  export type Position = { stopId: string | null; source: 'before' | 'clock' | 'after' } | null; // null: not the event day
  /** Where the saved plan's clock puts the crew, mapped onto the candidate stops (a removed stop → next surviving in saved order). */
  export function savedPosition(saved: { stops: Stop[]; legs: Leg[]; startAt: Date }, candidateIds: string[], now: Date, eventDay: boolean): Position;
  export function impossibleAhead(input: { stops: CohesionStop[]; legs: CohesionLeg[]; position: Position; lastStationIds: string[] }): CohesionLeg[];
  export function cohesionBlockers(input: { stops: CohesionStop[]; legs: CohesionLeg[]; position: Position; lastStationIds: string[]; homeName?: string }): Blocker[];
  ```
  `Blocker['code']` becomes `'impossible_leg'` only. `lastStationIds`: ids of the candidate plan's last station group.

- [ ] **Step 1: Write the failing tests** in `cohesion.test.ts`:
  - `before the crawl every impossible leg blocks, the opening leg too` (position `{source:'before'}`, impossible leg with `fromStopId ''`).
  - `after the crawl nothing blocks`.
  - `an impossible candidate leg behind the saved position does not block; one at or after it does`.
  - `an impossible candidate leg whose synthetic arrival is in the past still blocks` — position comes from the saved legs where the crew is at stop 1; candidate A→B impossible with past `arrive_at` → blocks.
  - `a removed position stop maps to the next surviving stop`.
  - `at any place of the last station an impossible run home does not block`.
  - `off the event day (position null) every impossible leg blocks`.
  - `planCommit.test.ts`: `editing a future locked route while another route runs today gates as off-day` (position null → every impossible leg blocks).
  - `planCommit.test.ts`: `commit gates on the persisted plan's clock position, not the request` — persisted legs put the crew at stop 2; an impossible leg from stop 1 in the candidate → 200; from stop 2 → 409 with `blockers[0].code === 'impossible_leg'`.
- [ ] **Step 2: Run** both files — FAIL.
- [ ] **Step 3: Implement** in `cohesion.ts`; delete `impossibleFromAnchor` and the `no_position`/`anchor_missing` codes. Commit endpoint: before applying, read persisted stops/legs, compute `savedPosition(..., new Date(context.eventNow), isEventDay)`, gate and count `impossible` with `impossibleAhead`. Capture the saved stops/legs **before** any mutation and reuse that boundary for the 409 gate and the returned `impossible` count; `startAt = localToUtc(event_date, parseHm(start_time))`. Editor: compute from **the edited route's own saved data** (`draft.stops`, `draft.legs`, its `start_time`/`event_date`), the shared clock's now, and `isEventDay(draft.itinerary.event_date, now)` — never from `liveDay`, which follows the current route.
- [ ] **Step 4: Run** — PASS. Update e2e/unit tests that asserted `no_position` / "Set where the crew is" (grep `blockNoPosition`, `no_position`, `anchor_missing`).
- [ ] **Step 5: Gate + commit** `feat(gate): Save blocks on impossible legs ahead of the saved plan's position`.

### Task 4: The planner and server stop reading check-ins

**Files:**
- Modify: `web/src/lib/metra/plan.ts` (drop `Anchor`, `anchor` opt, `anchorAt`/`k`/`kk`, the `X − k·floor(X/n)` solve, the "history before an inner anchor" slice), `web/src/lib/metra/compute.ts` (drop `anchor`), `web/src/lib/server/plan.ts` (delete `findAnchor`, `activeAnchor`; drop `anchor` from its `computeLegs` opts), `web/src/lib/server/recompute.ts`, `web/src/routes/api/plan/preview/+server.ts` (drop `anchorStopId` in, `anchorAt` out), `web/src/lib/live/preview.ts` (drop `anchorAt`, stop sending `anchorStopId`), `web/src/routes/api/plan/commit/+server.ts` (drop `anchorStopId`, the step-4 `checkins` create, `anchorAt` in the response, `anchor` in the event_log payload), `web/src/lib/server/sim/*` callers if any.
- Test: `plan.test.ts`, `serverPlan.test.ts`, `preview.test.ts`, `planEndpoints.test.ts`, `planCommit.test.ts`, `recompute.test.ts`, `simPlanIntegration.test.ts`, `web/tests/clock/clock.spec.ts` (~lines 60–80), `web/tests/sim/rehearsal.spec.ts` (~lines 160–175).

**Interfaces:**
- Produces: `recomputeLegs(s, { date, startMin, startStation? }, stops)`; `computeLegs(schedule, { date, startMin, startStation?, stops })`; preview response `{ legs, clockRevision }`; commit response `{ ok, legs, impossible, broadcast }`; choice `total(board) = board − S − W(0) − walkL`.

- [ ] **Step 1: Write the failing tests:**
  - `plan.test.ts`: `choice totals are linear: board − S − walks` (assert a choice's total equals `boardMin − S − W(0) − walkL` for every choice); delete the anchored/odd-total tests (cite the spec).
  - `planCommit.test.ts`: `commit writes no checkins row` (spy on `pb.collection('checkins').create` → never called) and `the response has no anchorAt`.
  - `preview.test.ts`: `preview ignores anchorStopId and returns no anchorAt`.
  - `recompute.test.ts`: `a locked route on its event day plans from start_time even with a check-in row present`.
- [ ] **Step 2: Run** those files — FAIL.
- [ ] **Step 3: Implement** the removals listed under Files. `planGroup` becomes: `S = arrival`, `target = S + T + W(0) + walkL`, `earliest = S + W(0) + walkL`.
- [ ] **Step 4: Rewrite the clock and sim assertions that read `checkins`:** `clock.spec.ts`'s check-in test becomes "the crew moves by the clock: at SIX_PM the ticket shows stop 2"; `rehearsal.spec.ts` drops the `checkins` assertion (line ~166) and asserts the Save succeeded with no `checkins` row added, keeping its failed-response retry coverage. (The `set-here` clicks still work until Task 5.)
- [ ] **Step 5: Gate + commit** `feat(plan): plan from start_time only; no check-in anchors`.

### Task 5: The editor loses "The crew is here"

**Files:**
- Modify: `web/src/lib/live/staged.ts` (drop `anchorStopId` from `StagedPlan`, `stagePlan(stops)` one arg, delete `setAnchor`, `commitPayload` without `anchorStopId`), `web/src/lib/planActions.ts` (drop `anchorStopId`, `setAnchor`), `web/src/lib/components/ItineraryView.svelte` (the `{#if actions.setAnchor}` block ~line 194), `web/src/routes/(app)/plan/[id]/edit/+page.svelte` (imports, `stagePlan` calls, `snapshot`, `stagedActions`), `web/src/lib/live/diff.ts` (drop `position` kind and `PlanSnapshot.anchorStopId`), `web/src/lib/labels.ts` (remove `crewIsHere`, `checkIn`, `blockNoPosition`, `blockAnchorMissing`, `bulletinPosition`), `README.md` (glossary: remove the Punch row; line ~53 "shared position anchor" wording; `checkins` described as unused).
- Test: `staged.test.ts`, `diff.test.ts`, `labels.test.ts`; e2e `liveEdit.spec.ts`, `bulletins.spec.ts`, `live.spec.ts`, `planning.spec.ts`, `cloneRoute.spec.ts`, `offDay.spec.ts`, `helpers.ts` (`latestAnchor`), `web/tests/sim/rehearsal.spec.ts` (line ~98), `web/tests/clock/clock.spec.ts` (line ~69).

**Interfaces:**
- Produces: `StagedPlan = { stops; removed; title? }`; `stagePlan(stops: Stop[]): StagedPlan`; `PlanSnapshot = { stops: DiffStop[] }`.

- [ ] **Step 1: Write the failing tests:** `staged.test.ts` `stagePlan takes only stops and commitPayload has no anchorStopId`; `diff.test.ts` `no position change kind exists` (remove its old position test); e2e `liveEdit.spec.ts` `the event-day editor has no "crew is here" control` (`set-here-0` count 0) and saves without picking a position.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the removals. Every e2e/sim/clock flow that clicked `set-here-*` before saving now just saves; tests that asserted `latestAnchor` assert the Live position from the clock instead; delete `latestAnchor` from `helpers.ts` if unused.
- [ ] **Step 4: Run** unit + `npm run test:e2e` + `test:clock` + `test:sim` — PASS.
- [ ] **Step 5: Gate + commit** `feat(editor): no check-in control; Save needs no position`.

### Task 6: Live follows the clock only

**Files:**
- Modify: `web/src/lib/live/current.ts` (drop `override`, the `'override'` source, `closingFresh`), `web/src/lib/live/strip.ts` (line ~18 compares against `'override'`: drop that branch), `web/src/lib/live/board.ts` (`rideHome` without `anchor`; applies at any place of the last station group), `web/src/lib/live/day.svelte.ts` (delete `anchor`, `effectiveAnchor`, `loadAnchor`, `anchorRead`, the `checkins` subscription; `loadTrains`' `lastStop` = here is in the last station group), delete `web/src/lib/anchor.ts`, `web/tests/unit/anchor.test.ts`; `/home/garamizo/chug-a-lug/.worktrees/station-stay/CLAUDE.md` (rewrite the "anchor drives two things" trap to: "There are no check-ins: Live follows the clock over the saved plan; the event-day Save gate takes the crew's position from that same clock"; check "Capture clock context" for anchor wording).
- Test: `current.test.ts`, `board.test.ts`, `liveDay.test.ts`, `runHome.test.ts` if it references the anchor.

**Interfaces:**
- Produces: `currentStop(stops, legs, now, { startAt }): Current` with `source: 'before' | 'clock' | 'after'`; `rideHome(itinerary, stops, legs, here, now): RideHome | null`.

- [ ] **Step 1: Write the failing tests:**
  - `current.test.ts`: `the crew moves from A to B at A's typed minutes`; `a zero-minute place with a zero walk still reaches the last place and the crawl finishes` (ties go to the later stop).
  - `board.test.ts`: `rideHome counts down from the first place of a two-place last station` (Review Focus 5).
  - `liveDay.test.ts`: `trains home are asked for at the first place of the last station` (`loadTrains` requests `from = station, to = start_station`); `no checkins subscription or read`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the removals and the last-station rule (use `stationGroups(stops).at(-1)` membership).
- [ ] **Step 4: Run** unit + `test:e2e` + `test:clock` + `test:sim` — PASS.
- [ ] **Step 5: Gate + commit** `feat(live): Live follows the clock; trains home from the last station's first place`.

### Task 7: Station edits are intents, queued, written all or nothing

**Files:**
- Create: `pocketbase/pb_migrations/1760000000_batch.js` (enable `settings.batch`: `enabled: true`, `maxRequests: 50`, `timeout: 10`; down: disable)
- Modify: `web/src/lib/planActions.ts` (add `applyStation`; `remove` and `move` go through it), `web/src/routes/(app)/plan/[id]/add/+page.svelte` (draft path: one batch with order shifts + `create` with a client id from `newRecordId()` minted once per add + `dwell_min: 0` + the group's fit writes; staged payload `dwell_min: 0`), `web/src/lib/live/staged.ts` (`applyStationIntent(plan, intent): { plan; result }`; `addStop` fits with the newcomer at 0; `StagedPlan.picked: string[]`), `web/src/routes/(app)/plan/[id]/edit/+page.svelte` (`stagedActions.applyStation`, staged add default 0), `web/tests/sim/rehearsal.spec.ts` (line ~173: removal now keeps the departure; keep the retry coverage)
- Test: `planActions.test.ts`, `staged.test.ts`, `web/tests/hooks/recompute.test.ts` (extend its listener)

**Interfaces:**
- Consumes: `fitStation`, `keepTarget`, `changedRows`, `stationGroups` (Task 2).
- Produces (Task 8 and 10 rely on these):
  ```ts
  export type StationIntent =
    | { kind: 'minutes'; stopId: string; minutes: number }   // typed time at an inner place
    | { kind: 'pick'; lastStopId: string; total: number }      // departure dropdown
    | { kind: 'remove'; stopId: string }
    | { kind: 'move'; stopId: string; dir: -1 | 1 };
  export type StationResult =
    | { ok: true; zeroed: string[] }
    | { ok: false; message: string };                          // over_cap copy, or a failed/uncertain write
  // PlanActions
  applyStation: (intent: StationIntent) => Promise<StationResult>;
  ```
  Draft: one promise chain; each queued intent re-reads the itinerary's stops (`getFullList`, sort `order,created`), finds the visit, fits (`minutes`: total = stored sum; `pick`: the given total; `remove`/`move`: `keepTarget` with `opening` = first visit && no `start_station`), and sends **one** `pb.createBatch()` (moves: the order updates; removes: the delete + fit updates). Any error → `{ ok: false, message: failText(err) }`, no automatic retry; the draft's watch re-reads. `remove(stopId)` / `move(stopId, dir)` on `PlanActions` become thin wrappers over `applyStation` (callers unchanged). Staged: applies synchronously to the current plan via `applyStationIntent`; a `pick` adds `lastStopId` to `picked`.

- [ ] **Step 1: Write the failing tests:**
  - `planActions.test.ts`: `applyStation sends one batch per intent`; `two quick intents fit against the latest rows` — rows `[30,30,40]`, intents A=50 then B=50 → second batch writes from `[50,30,20]`, final `[50,50,0]` and `zeroed` names C; `a failing batch writes nothing and reports the message` (Review Focus 4); `a pick followed by a remove fits the remove against the picked rows`; `a failed first intent does not poison the next`; `move is one batch of order updates`; `remove keeps the target` (batch has the delete and the last place's `+2·walk`).
  - `staged.test.ts`: `addStop to an existing station starts at 0 and keeps the target`; `removeStop keeps the target`; `remove over_cap leaves the plan as it was`; `moveStop keeps every dwell_min`; `pick records the visit in picked`.
  - `recompute.test.ts` (hooks listener on 18095): on each recompute callback, read both stop rows of a station edit batch; assert every observation is either the before state or the after state (never one updated and one not).
  - add page (`planning.spec.ts` e2e): `adding a venue to a station keeps its departure`; `a repeated add with the same id does not add the venue twice` (route the batch to succeed then abort the response with `page.route`; re-click → one stop).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** unit + hooks + `test:e2e` + `test:sim` — PASS.
- [ ] **Step 5: Gate + commit** `feat(plan): station edits are queued intents written in one batch; new places start at 0`.

### Task 8: Planner cards — Arrive/Leave per station, minutes box, flash

**Files:**
- Create: `web/src/lib/components/Flash.svelte` (`role="status"`, auto-hides after 6000 ms, dismiss button with `copy.dismiss` or existing close label, `data-testid="flash"`)
- Modify: `web/src/lib/components/StopRow.svelte`, `web/src/lib/components/ItineraryView.svelte` (Arrive/Leave placement; `ongroup` → `applyStation`; box handler; Flash mount; remove `groupWriter` use), `web/src/lib/planActions.ts` + `staged.ts` + editor `stagedActions` (delete `PlanActions.setDwell`: `applyStation` replaces it), `web/src/lib/dwell.ts` (delete `groupWriter`, `spreadTotal`; `dwellOptions` filters `total ≤ Σinner + 600`), `web/src/lib/labels.ts` (`timeHere: 'Time here'`, `minutesShort`, flash copy below), `README.md` (glossary row "Time here"), `web/tests/e2e/layoutSweep.spec.ts` (one line: draft planner with a two-place station and the flash shown)
- Test: `dwell.test.ts` (`dwellOptions` cap), `web/tests/e2e/planning.spec.ts`

**Interfaces:**
- Consumes: `applyStation` / `StationIntent` / `StationResult` (Task 7).
- StopRow props: replace `inner`'s meaning with `position: 'only' | 'first' | 'middle' | 'last'`; add `minutes: number` and `onminutes: (m: number) => void` for inner places; Arrive shows for `only|first`, Leave for `only|last`.
- Copy (exact): `zeroedOne: (name) => \`${name} has no time left. Pick a later departure or shorten the places before it.\``, `zeroedMany: (names) => \`${names} have no time left. Pick a later departure or shorten the places before them.\``, `overCap: (name) => \`${name} can't hold more than 10 hours. Pick an earlier departure first.\`` (functions in `labels.ts`, as the file already does for parameterized copy; if it does not, export string pieces instead).

- [ ] **Step 1: Write the failing e2e tests** in `planning.spec.ts` (draft with a two-place station; helpers seed it):
  - `a station shows Arrive on its first place and Leave on its last` — card 0 has "Arrive", no "Leave"; card 1 has "Leave", no "Arrive"; a single-place station card has both.
  - `inner places have a minutes box, the last has the departure` — `minutes-0` visible, `dwell-0` count 0, `dwell-1` visible.
  - `typing past the station's stay zeroes the last place and flashes` — station total 100, type 150 → `flash` contains the last place's name; stored `dwell_min` of card 1 is 0.
  - `an add that makes the kept train unreachable flashes the new departure` (spec "When the train cannot be kept").
  - `bad input puts the stored value back` — `""`, `"4.5"`, `"-3"`, `"601"`, `"abc"` each → box shows the stored value, no mutation sent (no PATCH and no `POST /api/batch`) (Review Focus 1).
  - `typing a time keeps the departure` — with a seeded group whose sum differs from its snapped choice (Review Focus 3), the `dwell-1` selected option text is unchanged after typing.
  - `a revisited station is two visits` — A@X, B@Y, C@X: A and C each show Arrive and Leave (Review Focus 2).
  - Read-only The Route: inner place shows "45 min".
- [ ] **Step 2: Run** `npx playwright test tests/e2e/planning.spec.ts` — FAIL.
- [ ] **Step 3: Implement.** Box: `<input type="number" inputmode="numeric" min="0" max="600" step="1" data-testid="minutes-{i}">`, commits on `change` (blur/Enter); invalid → reset to stored, no call. A typed value sends `{ kind: 'minutes' }`, a departure pick `{ kind: 'pick' }`; `ok:false` or non-empty `zeroed` shows `Flash`. Departure-moved flash: after the legs reload, compare each visit's out-leg `depart_at` with the one before the edit; a visit that moved without being picked flashes `departureMoved(name, time)` (copy: `Not enough time to walk to ${name}: the departure moved to ${time}.`).
- [ ] **Step 4: Run** unit + e2e (incl. `layoutSweep`) — PASS.
- [ ] **Step 5: Gate + commit** `feat(planner): one Arrive and one Leave per station; typed minutes per place`.

### Task 9: Live route strip — one slot per station

**Files:**
- Modify: `web/src/lib/live/strip.ts`, `web/src/lib/components/RouteStrip.svelte`, `web/src/routes/(app)/live/+page.svelte` (line ~32 builds the strip: switch to `stripStations`)
- Test: `web/tests/unit/strip.test.ts` (create if absent; else extend), `web/tests/e2e/live.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export type StripStation = {
    stops: Stop[]; state: StripState; currentStopId: string | null;
    arriveAt: string | null; arriveBy: LinkKind | null; leaveBy: LinkKind | null;
  };
  export function stripStations(stops: Stop[], legs: Leg[], here: Current | null, startAt: Date): StripStation[];
  ```
  `RouteStrip` takes `items: StripStation[]`; test ids `strip-station-{g}` per slot and `strip-stop-{i}` per name button (stop index in route order).

- [ ] **Step 1: Write the failing tests:** `strip.test.ts`: `consecutive places at a station make one slot`; `a revisited station makes two slots`; `the current slot names its current place`; `arriveBy comes from the leg into the first place, leaveBy from the leg out of the last`; `arriveAt is the station arrival`. `live.spec.ts`: `the strip shows one slot with stacked names for a two-place station` (one `strip-station-*` containing two `strip-stop-*`; tapping the second opens its stop sheet).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Icons of the group side by side in the dot row; names stacked in a column (each a button, current one highlighted with the existing `.current .name` style); the current slot keeps `flex-basis: 140px`; truncation: each name one line with ellipsis.
- [ ] **Step 4: Run** unit + e2e — PASS (update the existing `layoutSweep` Live line if its expectations change).
- [ ] **Step 5: Gate + commit** `feat(live): the route strip groups a station's places`.

### Task 10: Bulletin — one Hold per re-picked station visit

**Files:**
- Modify: `web/src/lib/live/diff.ts` (`DiffStop` gains `station_id`; `PlanSnapshot` gains `legs: { from_stop: string; to_stop: string; depart_at: string }[]` and `picked: string[]`; Hold logic), `web/src/routes/(app)/plan/[id]/edit/+page.svelte` (`snapshot` includes `station_id`, `picked` from the staged plan; `before.legs` = the edited route's saved legs, `after.legs` = `previewLegs`)
- Test: `web/tests/unit/diff.test.ts`, `web/tests/e2e/bulletins.spec.ts`

**Interfaces:**
- Produces: `planDiff(before: PlanSnapshot, after: PlanSnapshot): Change[]` (the `departAt` callback goes; the new departure comes from `after.legs`).

- [ ] **Step 1: Write the failing tests** in `diff.test.ts`:
  - `a re-picked departure gives one Hold named for the visit's last place, with the new departure`.
  - `typed minutes with the same departure give no Hold`.
  - `adding a place gives Extra, no Hold`.
  - `a downstream visit whose train moved only because of an earlier pick gets no Hold` (its stops' `dwell_min` unchanged).
  - `an upstream pick plus typed minutes downstream gives one Hold, upstream only`.
  - `a revisited station with picks on both visits gives two Holds` (Review Focus 2).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement:** for each visit in `after` (match to `before` by stop ids), Hold iff its last stop's id is in `after.picked` **and** its out-leg `depart_at` differs between `before.legs` and `after.legs`.
- [ ] **Step 4: Run** unit + `bulletins.spec.ts` — PASS.
- [ ] **Step 5: Gate + commit** `feat(bulletin): one Hold per re-picked station visit`.

---

## Finish

- Run the full gate once on the final head; then the parallel reviews per the global instructions (code review subagent + read-only Codex), fix valid findings in one pass.
- Deploy notes for the user (not done by the executor): after merge, restart PocketBase (batch migration), then replan staging via its recompute endpoint on port 3100 with staging's `INTERNAL_SECRET`; `just recompute-all` targets production only.
