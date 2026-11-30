# Favorite Route, event-day planner, one layover per station — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename "locked" to The Favorite Route, let anyone clone it, close the Route Planner on the event day, and plan one layover per station that snaps to the closest train.

**Architecture:** Wording, routing and a client-side `/plan` guard are small UI changes. The planner change lives in `web/src/lib/metra/plan.ts` (`recomputeLegs` plus a new `journeysByBoard`), so preview, commit and recompute share it through `computeLegs`. Planner-computed `choices` ride on legs to the editor through `/api/plan/preview`; `StopRow` stops fetching `/api/metra/next`.

**Tech Stack:** SvelteKit 2 + Svelte 5 runes, TypeScript, PocketBase 0.x JSVM hooks (unchanged), vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-29-favorite-route-design.md` (read it; §4 is the algorithm).

## Global Constraints

- User-visible strings only in `web/src/lib/labels.ts`; README UI glossary updated with names.
- No change to `pocketbase/pb_hooks/` or `pocketbase/pb_migrations/` (they go live on merge to `main`).
- Database status value `locked`, field `locked_at`, label key names and code identifiers stay.
- `computeLegs` is the only planner entry point; `ItineraryView` writes nothing itself (uses `actions`).
- Times UTC in data; Chicago rendering only via `$lib/time.ts`.
- `dwell_min` per stop stays within 0–600 (`1758400000_planning.js`).
- Tests before code. Each task ends green: `cd web && npm test && npm run check`; e2e/hook suites run at Task 6 and on the final head (`npm run test:e2e`, `bash scripts/test-hooks.sh`) — one run at a time across worktrees (fixed ports 15173/18093/18090/18091/18095/12525-6).
- Stage explicit paths; never `git add -A`.

## Review Focus

1. A Conductor's staged edit on the event day: inner/last cards and choices must reflect the staged order, not the saved one (preview, not persisted legs) — Task 5 e2e.
2. A route whose station group mixes directions (`direction` out/back at the same station consecutively): groups are by consecutive `station_id` only — Task 3 unit test "groups by consecutive station regardless of direction".
3. A walk-only next leg (OTC→Union) after a group: no snap, no choices, generic steps of the total — Task 3 unit + Task 5 dwell unit.
4. Preview failure in the draft editor (offline): the last card falls back to generic steps, writes still work — Task 5 dwell unit `dwellOptions([], …)`.
5. Midnight rollover on the planner page: the guard re-evaluates and redirects — Task 6 unit for `plannerAllowed`.

---

### Task 1: Wording — drop "lock"

**Files:**
- Modify: `web/src/lib/labels.ts` (keys listed in spec §1 table), `README.md` (glossary rows ~117, 123; prose "lock the plan" ~8, data model ~82 stays internal)
- Test: `web/tests/unit/labels.test.ts` (create)

- [ ] **Step 1: Write the failing test** `labels.test.ts`: `it('says no "lock" to people')` — `Object.entries(copy)` filtered to string values; expect none to match `/\block/i` (word-start, so "block…" keys like `blockNoTrain` text "No train from" pass; check the values, and allow-list nothing unless a value genuinely needs it — the sim `locked` message at labels ~487 is an operator string: rename its wording to "operation hold" or allow-list that one key with a comment).
- [ ] **Step 2: Run** `cd web && npx vitest run tests/unit/labels.test.ts` → FAIL listing the lock strings.
- [ ] **Step 3: Replace strings** with the spec §1 table verbatim. Grep `web/src` `.svelte` files for literal "Lock"/"locked" in markup outside labels (should be none) and fix any.
- [ ] **Step 4: README** glossary: "Locked itinerary | **The Route**" → "Favorite route | **The Favorite Route** | … | The bottom tab and its page stay **The Route**"; "Current route" row: "The favorite the Conductor selected". Planning row: "Propose routes, vote, pick the favorite".
- [ ] **Step 5: Run** `npm test && npm run check` → PASS (fix any unit test asserting old strings, e.g. `planList.test.ts` chip text).
- [ ] **Step 6: Commit** `feat(labels): The Favorite Route replaces "locked"`.

### Task 2: Clone for everyone

**Files:**
- Modify: `web/src/routes/(app)/plan/+page.svelte:72` (`hrefFor`), `web/src/routes/(app)/plan/[id]/edit/+page.svelte:379`
- Test: `web/tests/e2e/cloneRoute.spec.ts` (~line 86 flips; add one test)

- [ ] **Step 1: Tests** — in `cloneRoute.spec.ts`: change the Conductor-rename test's `toHaveCount(0)` to `toBeVisible()` for `clone-route` on the favorite's editor. Add `test('a Crew member clones The Favorite Route from the planner list')`: `seedLockedCrawl` (off-day date `2026-12-26`), log in as a non-admin, open `/plan`, click `route-link-<id>`, expect URL `/plan/<id>`, click `clone-route`, expect `/plan/<new>/edit?named=1` and `route-title` value `${copy.cloneTitlePrefix} <title>`.
- [ ] **Step 2: Implement** — `hrefFor` always returns `/plan/${it.id}` (delete the `/route` branch and now-unused `currentId` use if nothing else needs it). Editor: show Clone when `draft && $auth.user && !eventDay` — `eventDay` comes in Task 6; for now drop `!live` only.
- [ ] **Step 3: Run** `npm run check` → PASS. (e2e runs in Task 6.)
- [ ] **Step 4: Commit** `feat(plan): anyone can clone The Favorite Route`.

### Task 3: Planner — station groups, board-minute journeys, snap, choices

**Files:**
- Modify: `web/src/lib/metra/plan.ts`, `web/src/lib/metra/compute.ts`, `web/src/lib/server/plan.ts` (`PlannedLeg` type gains `choices?`), `web/src/lib/types.ts`
- Test: `web/tests/unit/plan.test.ts`

**Interfaces (Produces):**
- `plan.ts`: `export type Journey = LegPlan & { boardMin: number }`
- `plan.ts`: `export function journeysByBoard(s: Schedule, from: string, to: string, fromMin: number, toMin: number, date: string): Journey[]` — sorted by `boardMin`, one per board minute (earliest `arriveMin` wins), all five `planLeg` shapes; walk-only pairs return `[]`. **Dominance:** drop any journey for which a later-boarding journey arrives no later (e.g. the fixture's UW2→UW3 backtrack boarding Elmhurst at 665 arrives 810, same as boarding UW3 at 790 — 665 is dropped; UW4→UW5 at 785 is dominated by the 905 direct). For walk-then-train, `boardMin = train.dep − DOWNTOWN_WALK_MIN` and `departMin = boardMin`.
- `plan.ts`: `export type Choice = { total: number; boardMin: number; departMin: number }` (`departMin` = first train's `dep`); `ComputedLeg` gains `choices?: Choice[]` on legs leaving a station-last stop (run home included).
- `types.ts`: `export type DwellChoice = { total: number; boardAt: string; departAt: string }`.
- `compute.ts`: each output leg carries `choices?: DwellChoice[]` (ISO via `toIso`).

Algorithm for `recomputeLegs` (replaces the per-stop loop; opening leg unchanged):

```
groups = maximal runs of consecutive sorted stops with equal station_id (direction ignored)
arrival = opening arrival or startMin
for each group g (venues v0..vn-1), next group h (or run home, or nothing):
  S = (anchor at v0) ? M : arrival
  T = sum(dwell_min over g); W(i) = sum of inner hop walks (v_j.walk + v_j+1.walk) for j >= i
  k = index of anchor in g (0 if none); startAt = k > 0 ? M : S; walkL = v_last.walk_min
  target = S + T + W(0) + walkL;  earliest = startAt + W(k) + walkL;  base = max(target, earliest)
  branch A — h exists, pair not walk-only:
    cands = journeysByBoard(v_last.station, h.station, earliest, target + 180)
            .filter(c => c.boardMin - S - W(0) - walkL >= 0)
    choices = up to 4 cands with board < target (nearest) + up to 4 with board >= target (nearest), by board
    pick = nearest board to target, tie -> later
    pick ? leave = pick.boardMin, out leg = {kind pick.kind, departMin pick.departMin, arriveMin pick.arriveMin + h.v0.walk_min, segments, choices}
         : leave = base, out leg = {kind 'impossible', departMin base, arriveMin base + h.v0.walk_min, segments [], choices}  (today's continuation)
  branch B — h exists, walk-only pair (same-station never happens across groups; OTC<->CUS):
    leave = base, out leg = planLeg(v_last.station, h.station, base) with arriveMin + h.v0.walk_min, no choices
  branch C — run home (last group, startStation set):
    leave = base, out leg = today's run-home code at atStation = base (midnight fallback, reason 'after_midnight'),
    arriveMin without a destination venue walk; choices from journeysByBoard(v_last.station, startStation, earliest, target + 180) with the same filter/selection
  branch D — last group, no startStation: leave = base, no out leg
  out leg readyMin = leave - walkL
  V = leave - startAt - W(k) - walkL  (>= 0 because leave >= earliest)
  venues v_k..v_last share V (floor, remainder last); emit inner walk legs between them as today
    (kind 'walk', readyMin = venue arrival + share, departMin = readyMin + walk_a, arriveMin = departMin + walk_b)
  history (k > 0): venues v0..v_k-1 and their inner legs are emitted from the UNANCHORED computation of
    this same group (run the group once with no anchor, keep its first k venues' legs verbatim)
  arrival = out leg arriveMin
```

- [ ] **Step 1: Write failing tests** in `plan.test.ts` (fixture `ELMHURST→WHEATON` departures 670/790/905, date `D`; adjust only if the fixture disagrees and say so in the commit):
  - `journeysByBoard`: `('ELMHURST','WHEATON',600,1000)` boards `[670,790,905]`; `('CUS','GENEVA',600,700)` first journey `boardMin 634, departMin 634` with segments `walk6, UW1`; same-station and OTC↔CUS return `[]`.
  - `snaps to the nearest train`: stops `a` ELMHURST walk 0 dwell 60, `b` WHEATON; startMin 600 → leg a→b `departMin 670`, `readyMin 670`. dwell 120 → 670 (50 vs 70). dwell 130 → 790 (tie 60/60 → later).
  - `choices carry the total that lands on each train`: dwell 60 → `choices.map(c=>[c.total,c.departMin])` `toEqual([[70,670],[190,790]])` (window ends at target + 180 = 840).
  - `the station total is the sum of its stops`: `a1` ELMHURST dwell 30 walk 0, `a2` ELMHURST dwell 90 walk 0, `b` WHEATON → same leg as dwell 120 (670); inner walk leg a1→a2 `readyMin 635` (V 70 split 35/35).
  - `groups by consecutive station regardless of direction` (a1 out, a2 back, same station).
  - `anchor at the group's first venue moves S`: anchor `a` at 650, dwell 120 → target 770 → 790.
  - `anchor at an inner venue keeps the target`: a1/a2 as above, anchor `a2` at 640 → 670; a2 share 30.
  - `early check-in never offers a negative total`: anchor at `a2` early so a board before `S+W+walkL` would be reachable; assert every `choices[].total >= 0`.
  - `walk-only next leg is not snapped` (OTC→CUS): no `choices`, leave = target.
  - Run home: existing tests stay green; add `run home lists choices toward the start station`.
  - `a late inner anchor never leaves before the check-in`: S 600, T 120, anchor at inner venue at 950 with no train left → out leg impossible at ≥ 950, every venue share ≥ 0.
  - `history before an inner anchor is the unanchored plan`: legs before the anchored venue `toEqual` the same route's legs computed without the anchor.
  - `tie goes to the later train`: build a minimal `Schedule` in the test (two direct trips boarding target−30 and target+30) and assert the later one; the fixture has no exact tie once dominance applies, so do not rely on it.
  - `dominated journeys are dropped`: `journeysByBoard('ELMHURST','WHEATON',600,1000)` has no 665 or 785.
  - Update `chains stops with dwell and walk times` expectations to the new rule (its numbers change; recompute by hand from the algorithm and note it).
- [ ] **Step 2: Run** `npx vitest run tests/unit/plan.test.ts` → new tests FAIL.
- [ ] **Step 3: Implement** `journeysByBoard`, `Choice`, the group loop in `recomputeLegs`; `planLeg` unchanged.
- [ ] **Step 4: compute.ts** maps `choices` to `DwellChoice[]`; `server/plan.ts` `PlannedLeg` gets `choices?: DwellChoice[]`. `recompute.ts` keeps writing explicit fields (choices not persisted) — assert in `tests/unit/recompute.test.ts` if it inspects created payloads, else no change.
- [ ] **Step 5: Run** `npm test && npm run check` → PASS (fix fallout in `serverPlan`, `planEndpoints`, `anchor`, `closing`, `runHome` tests only where the new rule legitimately changes numbers).
- [ ] **Step 6: Commit** `feat(planner): one layover per station, snapped to the nearest train`.

### Task 4: Live consumers — closingFresh

**Files:** Modify `web/src/lib/live/current.ts:48-58`; Test `web/tests/unit/current.test.ts`

- [ ] **Step 1: Tests** `closingFresh`: fresh when `ready_at` = anchor − 20 s (minute rounding); stale when `ready_at` = anchor − 5 min; fresh with no anchor / anchor elsewhere (existing).
- [ ] **Step 2: Implement** `return new Date(closing.ready_at).getTime() >= new Date(anchor.at).getTime() - 60_000;` and fix the doc comment.
- [ ] **Step 3: Run** `npm test` → PASS. Check `reel.test.ts`, `closing.test.ts` still pass (venue windows now come from estimates; they should).
- [ ] **Step 4: Commit** `fix(live): closing leg freshness under station layovers`.

### Task 5: Layover UI — station-last dropdown from planner choices

**Files:**
- Modify: `web/src/lib/dwell.ts`, `web/src/lib/components/StopRow.svelte`, `web/src/lib/components/ItineraryView.svelte`, `web/src/lib/live/preview.ts`, `web/src/routes/(app)/plan/[id]/edit/+page.svelte`
- Test: `web/tests/unit/dwell.test.ts`, `web/tests/e2e/planning.spec.ts` (or `liveEdit.spec.ts`)

**Interfaces:**
- Consumes: `DwellChoice` (Task 3); preview legs now carry `choices`.
- Produces in `dwell.ts`:
  - `export function stationGroups<T extends { id: string; order: number; station_id: string }>(stops: T[]): T[][]` (sorted, consecutive same station).
  - `export function spreadTotal(group: { id: string; dwell_min: number }[], total: number): { id: string; dwell_min: number }[]` — even floor split, remainder on last, returns only changed entries; throws `RangeError` if `total > 600 * group.length` or `< 0`.
  - `export function dwellOptions(choices: DwellChoice[], groupSize: number, current: number): DwellOption[]` — `DwellOption = { value: number; depart?: Date; current?: boolean }`; with choices: one per choice with `total <= 600*groupSize` (`depart = new Date(departAt)`); without: `GENERIC_DWELL`; `current` marked or appended (spec §5).
  - `preview.ts` `previewPlan` returns `{ legs, clockRevision, choices: Record<string, DwellChoice[]> }` keyed by `fromStopId`.
  - `ItineraryView` prop `choices?: Record<string, DwellChoice[]>`; `StopRow` props add `inner: boolean`, `choices: DwellChoice[]`, `groupTotal: number`, `selected: number`, `ongroup: (total: number) => void`.

- [ ] **Step 1: Unit tests** `dwell.test.ts`: `stationGroups` (consecutive only; A,A,B,A → [[A,A],[B],[A]]); `spreadTotal([{a,60},{b,60}], 30)` → `[{a,15},{b,15}]`; `spreadTotal([{a,15},{b,15}],30)` → `[]`; `spreadTotal(...,1300)` with 2 stops throws; `dwellOptions` with three choices and current matching one marks it; with `[]` returns generic steps plus current; drops choices over the cap. Replace old `dwellOptions(arrive, walk, trips, current)` tests.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** `dwell.ts`.
- [ ] **Step 4: Components.** `StopRow`: delete the `/api/metra/next` effect and `trips`; inner cards render no select and no layover line; the station-last card renders the select from `dwellOptions(choices, groupSize, selected)` and calls `ongroup(total)`. `ItineraryView`: compute `stationGroups(sorted)`; for each last stop pass `choices[stop.id] ?? []`, `groupTotal` = sum of the group's `dwell_min`, `selected`: for the run home always `groupTotal` (stored T; "(current)" if off-train, spec §4); otherwise the choice whose `boardAt` equals the leg out's `ready_at` + the last card's `walk_min` (board time, so walk-then-train matches), else `groupTotal`; `ongroup(total)` → `spreadTotal(...)` → `actions.setDwell` per changed stop (sequential `await`). Arrive time shown on the last card = the group's first venue's arrival; read-only layover line on the last card = `fmtDur(V)` with `V = ready_at(leg out) − group's first-venue arrival − inner walks` (computed from legs, never from stored minutes; read-only views have no choices).
- [ ] **Step 5: Editors.** Locked/staged editor: keep its preview call, pass `choices` from `previewPlan`. Draft editor (same page, non-live branch): call `previewPlan(stagePlan(draft.stops, null), id)` on load and whenever `draft.stops` changes (debounce 300 ms, ignore late responses by a counter), pass `choices`; on failure pass `{}`.
- [ ] **Step 6: e2e** in `planning.spec.ts`: `test('only the last card at a station picks the train')` — `seedDraftRoute` with two stops at one station and one at the next; open the editor; expect `dwell-0` count 0, `dwell-1` visible with ≥2 options whose text contains a time; pick the second option and expect stop 3's arrive time to change.
  Also in `liveEdit.spec.ts`: `test('staged reorder at a station keeps the station total and re-lists trains')` — Conductor on the favorite's editor swaps two same-station cards (`up-1`), expect the dropdown to move to the new last card with the same selected time, then remove the last card and expect the dropdown on the remaining one with its total reduced (staged, nothing saved until Save).
- [ ] **Step 7: Run** `npm test && npm run check` → PASS. **Step 8: Commit** `feat(plan): one layover per station, choices from the planner`.

### Task 6: Event day — no planner; add page stages by status; full gate

**Files:**
- Create: `web/src/routes/(app)/plan/+layout.svelte`, `web/src/lib/plannerGate.ts`
- Modify: `web/src/lib/components/AppMenu.svelte:27`, `web/src/routes/(app)/+page.svelte:52`, `web/src/routes/(app)/route/+page.svelte:24`, `web/src/routes/(app)/plan/[id]/edit/+page.svelte` (Clone hidden on event day; back link and post-Save `goto` → `/route` on event day), `web/src/routes/(app)/plan/[id]/add/+page.svelte:78`
- Test: `web/tests/unit/plannerGate.test.ts`, `web/tests/e2e/planning.spec.ts`, `web/tests/e2e/layoutSweep.spec.ts`

**Interfaces:** `day.svelte.ts` gains `routeFailed = $state(false)`: set true where route resolution throws with no mirror (`~:350`), false on every new attempt and on success. `plannerGate.ts`: `export function plannerAllowed(path: string, opts: { eventDay: boolean; currentId: string | null; isAdmin: boolean }): boolean` — true off the event day; on it, true only for an admin on `/plan/<currentId>/edit`, `/plan/<currentId>/add`, `/plan/<currentId>/stops/<id>`.

- [ ] **Step 1: Unit tests** for `plannerAllowed`: off-day any path true; event day `/plan`, `/plan/x`, `/plan/<cur>` false; admin `/plan/<cur>/edit|add|stops/s1` true; non-admin false; admin `/plan/<other>/edit` false.
- [ ] **Step 2: Implement** `plannerGate.ts`; layout: until `liveDay.routeKnown` render `<p>{copy.working}</p>`; then if `!plannerAllowed(page.url.pathname, { eventDay: liveDay.isEventDay, currentId: liveDay.itinerary?.id ?? null, isAdmin: !!$auth.user?.is_admin })` → `goto('/route', { replaceState: true })` in an `$effect` and render nothing; else children. Comment `// shortcut: client-side only (hooks have no Chicago date); add a hook check if stray event-day drafts ever matter.` Render children when `liveDay.routeFailed` (fail open). Unit-test `routeFailed` in `tests/unit/offlineDay.test.ts` (or the nearest LiveDay test): throws-with-no-mirror → `routeFailed` true, `routeKnown` false; next success → false.
- [ ] **Step 3: Entry points**: hide AppMenu planner item, home planner row and `/route`'s planner link when `liveDay.isEventDay`.
- [ ] **Step 4: Add page** stages when the itinerary's `status === 'locked'` (load it; disable Add until known) instead of `?staged=1`; keep accepting the query for compatibility. Unit/e2e: open `/plan/<favorite>/add` without the query as the Conductor off-day, add a manual venue, expect the stop not in the DB until Save.
- [ ] **Step 5: e2e** `test('on the event day the planner sends everyone to The Route')`: seed a favorite with `event_date` = Chicago today (`todayInTz` from `$lib/time`; follow how `live.spec.ts`/`practice.spec.ts` seed an event day), crew opens `/plan` → URL `/route`; `menu-plan` absent; admin taps `edit-route` → editor loads, `clone-route` absent. Add `test('the planner closes when the favorite becomes today')`: crew on `/plan` off-day; via superuser API set a today-dated favorite as current (`crawl_settings.current_itinerary`); expect URL `/route` without reload (the guard reacts to `isEventDay`/current-route changes; midnight rollover takes the same reactive path). Add one line to `layoutSweep.spec.ts` for the editor's choices state if it is a new page state.
- [ ] **Step 6: Full gate** (no other worktree running tests): `cd web && npm test && npm run check && npm run test:e2e` and `bash scripts/test-hooks.sh` → all green (note pre-existing flakes from memory: `offline.spec`, `sim:offline:6` — rerun once, report).
- [ ] **Step 7: Commit** `feat(plan): the planner closes on the event day`.
