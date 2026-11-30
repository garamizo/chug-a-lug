# The Favorite Route, event-day planner, one layover per station

Date: 2026-11-29. Requested by the user; run unattended to local `main` (no push, no deploy).

## Why

- The Crew member "Test" could not clone the current route "Breakfast, Zoo Lights & Deep Dish". The
  route is the favorite, not final: anyone should be able to copy it and propose a change.
- "Locked" reads as final. The user wants the word gone.
- On the event day only the favorite matters; the planner just distracts and invites stray routes.
- Per-place layovers at a station are fiddly. The crew decides on the night how long they stay in
  each bar; the plan only needs the total time at the station and the train out.
- When an earlier stop changes, later layovers keep their old minutes and the planner silently rides
  whatever train comes next, so cards show layovers that are not what happens.

## User rulings (not to be reopened)

1. Drop "lock" from every user-facing string. User-facing name: **The Favorite Route**. The bottom
   tab keeps **The Route**.
2. Crew (anyone signed in who may build routes) can clone The Favorite Route like any other route.
3. Event day: the Route Planner is disabled for everyone. The Conductor reaches and edits the
   route through The Route tab.
4. One layover per station: the dropdown sits only on the last card at a station; the planner tracks
   only total time at the station.
5. Existing routes are fixed once by hand; no migration code. (Superseded by §4: summing station totals makes the fold unnecessary.)
6. Later stops follow an edit by snapping to the closest valid (train-matching) layover. Ties go to
   the later train (Claude's call, approach A below).

## Goals / non-goals / anti-goals

Goals: the four behaviours above, consistent across preview, Save and recompute.

Non-goals: renaming the database status value `locked`, the `locked_at` field, `lockedItinerary`
label key or any code identifier (internal only); server enforcement of the event-day planner block
(see Constraints); changing votes, approval, Make current, the Ticket or Live screens beyond wording.

Anti-goals: a layover change that leaves preview and Save disagreeing; a snapped layover that puts the
crew on a train before they can reach the platform; losing the Conductor's staged-edit flow.

## Approaches considered (for the snapping)

- **A. Snap (picked).** Later stations follow the closest train.
- B. Store the chosen train instead of minutes: most stable, but a schema change and a planner
  rewrite, and not "closest layover".
- C. Display the real wait only: drift between stored and shown values stays.

**Claude's refinement of A (call made while unattended):** rather than rewriting later stops'
`dwell_min` in the database, the planner itself picks, for each stop-to-stop train leg, the departure
closest to `arrival + dwell_min + walk_min`. Stored minutes become the *intended* layover; the leg's
`ready_at` carries the *snapped* one, and every card and dropdown shows the snapped one. Same visible
behaviour as "snap and save", but no extra writes, no hook loops, and one code path
(`recomputeLegs`, shared by preview, commit and recompute through `computeLegs`) so a preview cannot
disagree with a save. Picking a train in the dropdown stores exactly that train's layover, so the
pick is honoured at distance 0.

## Design

### 1. Wording (`web/src/lib/labels.ts`, README glossary)

Every user-visible "lock"/"locked" goes. Proposed strings (builder may polish, keeping the meaning):

| key | new text |
|---|---|
| `plannerIntro` | Anyone can build a route. You edit your own; the Conductor can edit any and picks The Favorite Route. |
| `chipLocked` | Favorite |
| `deleteCurrentConfirm` | This is the current route: Live will move to the next favorite. |
| `approvalIntro` | The Conductor opens the vote and picks The Favorite Route. Votes are a show of hands, not a gate. |
| `lockRoute` | Make it The Favorite Route |
| `lockConfirm` | Make this draft The Favorite Route? The previous favorite is archived. |
| `noRoute`, `noActiveRoute` | No favorite route yet. |
| `lockedOn` | Favorite since |
| `liveRouteWarning` | This is The Favorite Route and the crew is riding it. Nothing changes for them until you save. |
| `saveFailed` | Saved partly — check The Favorite Route and try again. |
| `simClockBusy` | The Favorite Route is being saved or recomputed. Try the clock control again shortly. |
| `routeMovedOn` | The Favorite Route changed while you were editing. Reload and make the change again. |

`lockedItinerary`/`theRoute` ('The Route', the tab and The Route page heading) and `ticketKicker`
stay. The builder greps `labels.ts` and the Svelte tree for any other user-facing "lock" and
handles it the same way. README glossary: the "Locked itinerary → The Route" row becomes "Favorite
route → **The Favorite Route**" plus a "Bottom tab for it → **The Route**" note; prose that says
"lock the plan" follows.

### 2. Clone for everyone

- Planner list (`web/src/routes/(app)/plan/+page.svelte` `hrefFor`): every row opens
  `/plan/<id>`, the current favorite included (today it jumps to `/route`, which has no Clone). The
  view page already shows Clone to any signed-in user.
- The Conductor's editor (`plan/[id]/edit`) shows Clone on the favorite too (drop the `!live`
  condition) off the event day. A clone copies the saved route, not staged edits; that is fine and
  matches the server (`clone.pb.js` reads the database).
- The e2e assertion `clone-route` count 0 on the locked editor (`cloneRoute.spec.ts`) flips.
- Mute still applies (`mute.pb.js`, `isMuted` gates in the UI) — unchanged.

### 3. Event day: no planner

"Event day" = `liveDay.isEventDay` (current route exists and the plan clock's Chicago today equals
its `event_date`), the same gate Live uses.

On the event day:
- `/plan`, `/plan/<id>` and every `/plan/...` page redirect (replaceState) to `/route`, except the
  Conductor's editor of the current route: `/plan/<current>/edit` and its sub-pages
  (`/plan/<current>/add`, `/plan/<current>/stops/<stopId>`), reachable from The Route tab's existing
  edit icon (`testid="edit-route"`).
- One guard in a new `web/src/routes/(app)/plan/+layout.svelte`, so no page can forget it.
- Entry points hide: AppMenu "Route Planner" item, the home board's planner row (the home already
  lands on the Departure Board that day; check), the `/route` page's link to the planner. Clone is
  hidden in the editor on the event day.
- Editor "Done editing"/back links and post-Save navigation that point at `/plan/<id>` land on
  `/route` on the event day (the guard would redirect anyway; pointing them right avoids a flash).

Shortcut: the block is client-side only. PocketBase hooks have no Chicago-date helper (Goja has no
`Intl`), and a stray draft on the day is harmless. Comment it as `shortcut:` at the guard.

### 4. One layover per station (planner)

Revised after the Codex spec review (findings 1–4, 6, 7, 10).

**Station group**: a maximal run of consecutive stops (by `order`) at the same `station_id`. n venues,
first `f`, last `l`. The **station total** `T` = the sum of `dwell_min` over the group's stops.
Summing (not "the last card holds it") means a reorder never changes `T`, deleting a bar removes its
share (natural: one less bar), adding one adds the new stop's default 60. No fold of existing routes
is needed: their totals already are the sums they had, so ruling 5's one-off becomes unnecessary.

**Venue estimates** (keeps Live's current-stop, Tab, strip and reel windows working, Codex 4): the
planner walks the group exactly as today's legs do (venue → station → next venue, each `walk_min`),
but each venue's own time is an even share of the group's venue time, whole minutes (floor; the last
venue takes the remainder). These per-venue times are estimates the crew is free to ignore; nobody
edits them.

**Leaving the station** (for a group followed by another station; snapped):
- `S` = arrival at `f` (the incoming leg's arrival, or `startMin`/opening leg for the first group).
  `W` = the walks inside the group (for each inner hop: `walk_min` of the stop left + of the stop
  reached). `walk_l` = `l.walk_min`.
- Planned at-station minute `target = S + T + W + walk_l`; earliest possible `earliest = S + W + walk_l`
  (zero venue time).
- **Candidates** (Codex 3, 6; second pass 1): a new planner helper lists journeys of all five
  `planLeg` shapes **by board minute** — every first-segment train from `l.station_id` (direct to
  the destination, to the other downtown terminal, to a downtown transfer station) and, from a
  downtown terminal, every walk-then-train boarding `train.dep − DOWNTOWN_WALK_MIN` — keeping per
  board minute the journey with the earliest arrival, and dropping any journey a later-boarding one
  arrives no later than (a backtrack via downtown is never an "earlier train"). `planLeg` still
  answers "first journey from m". In both, a transfer's second train is the catchable connection
  that arrives first, not the first one to leave (a later express can beat the local; final review). The window is `[earliest, target + 180 min]`; the choices kept
  are the up-to-4 boards before `target` and up-to-4 at/after it (nearest first). A candidate's
  **board minute** is when the crew must be at `l`'s station: the first train's `dep`, or for
  walk-then-train the train's `dep` minus the leading walk.
- **Pick**: the candidate whose board minute is closest to `target`; tie → the later one. No
  candidates → today's impossible leg at `max(target, earliest)` (never before a check-in). Walk-only legs (OTC↔Union) are not snapped.
- **Effective venue time** `V = board − S − W − walk_l` (≥ 0 by construction). The venues share `V`.
  The leg out of `l` gets `readyMin = board − walk_l`, `departMin = board` (for walk-then-train the
  leading walk starts at board, second pass 2), `arriveMin`/`segments` from the picked journey.
- **Choices** (Codex 8): each candidate becomes a choice `{ total, boardAt, departAt }` with
  `total = board − S − W − walk_l` (the `T` that lands exactly on it, so a pick is honoured at
  distance 0) and `departAt` = the first train's departure (shown to people). The list rides on the
  computed leg out of `l` as `choices` (not persisted: `recompute.ts` writes explicit fields only).

**Anchor** (Codex 2; final review ruling): today the anchored stop's arrival becomes the anchor
minute `M`. With groups, an anchor at venue `k` (0 = the first venue `f`) means the `k` venues
before it had their even share `share = floor(T / n)` and the inner walks between them
(`Wpre(k)`), so the station start is counted back from the check-in:
- `S_eff = M − k·share − Wpre(k)`; `target = S_eff + T + W + walk_l`
  (`= M + (T − k·share) + W_rest + walk_l`, `W_rest` = inner walks from `k` on);
  `earliest = M + W_rest + walk_l`. `k = 0` is exactly the first-venue rule (`S = M`).
- Choices' `total`: writing a total `X` sets `T = X`, which also moves `S_eff` by `k·floor(X / n)`.
  So a choice's `total` is the smallest integer `X ≥ 0` with `X − k·floor(X / n) = R`, where
  `R = board − M − W_rest − walk_l` (≥ 0 for every board at or after `earliest`); picking it re-plans
  onto exactly that board. `k = 0` gives `X = R = board − S − W − walk_l`, the first-venue rule.
  Choices whose board is before `earliest` are dropped, and the snap picks only among the kept ones.
  Venues `k..l` share the remaining `board − M − W_rest − walk_l`.
- Venues before `k` are history: their legs keep the unanchored plan.
- So a crew late at bar 1 that checks in at bar 2 keeps the later train its bar-1 check-in gave it,
  instead of snapping back to the earlier one.
- The client never derives arrival itself: choices arrive from the planner already in `total`
  terms.

**Run home** (last group → Board at; Codex 7): not snapped. It keeps today's rule (next train after
`target`, then the midnight fallback), measured with the group rules above: at-station minute
`max(target, earliest)`, `readyMin = that − walk_l`. With the anchor at venue `k` of the last group,
`closingFresh` (`web/src/lib/live/current.ts`) is one rule: fresh iff
`|closing.ready_at − (anchor.at + T − k·share + W_rest)| ≤ 60 s` (the planner rounds the anchor to a
minute, second pass 6); no anchor, or one outside the last group, is fresh.
Choices are still computed for it (same
enumeration toward `start_station`), so the dropdown lists trains home; a pick lands exactly on one.
If the stored `T` matches no choice, the select shows it as "(current)".

The opening leg (Board at → first stop) is unchanged. `impossibleFromAnchor`, the Save gate,
commit and recompute consume the new legs unchanged; `computeLegs` stays the only planner entry and
maps `choices` to ISO times.

### 5. One layover per station (UI)

- **Where choices come from**: `/api/plan/preview` returns them on its legs already (same planner).
  The locked editor already previews. The draft editor starts calling the same preview (debounced,
  on stop changes and load) solely to get choices; drafts keep rendering their persisted legs. The
  read-only view needs no choices. `StopRow`'s own `/api/metra/next` fetch is deleted.
- **Station-inner cards**: no dropdown and no layover line. They keep their estimated arrive/leave
  times (labelled as today; they are estimates), name, kind, station, walk, move arrows, remove.
- **Station-last card**: dropdown labelled `departure` (today's `copy.departure`) listing the
  choices as "<departAt> · <total> layover"; plain half-hour steps of `T` only when the leg has no
  choices (walk-only, feed down, preview failed). Selected value: the snapped `V`'s `total` (the
  choice the planner picked); for the run home, `T` (with "(current)" if off-train).
- **Picking** a value `X` sets the group's total to `X` by spreading it evenly over the group's
  stops (floor, remainder on the last; second pass 4, 5), so stored shares match the planner's
  estimates and deleting a bar removes about its estimated share. Each `dwell_min` stays within
  the schema's 0–600 (`1758400000_planning.js`); choices with `total > 600 × n` are not offered.
  Only changed stops are written, through the `actions` prop (`setDwell`), so the staged editor
  stages them and drafts write them, as today. A newly added stop's default 60 joins the sum
  unevenly until the next pick; that is accepted.
- **Read-only view**: the station-last card shows "<V> layover" for the group (from legs:
  `ready_at` of the leg out minus the group's arrival, minus walks); inner cards show nothing.

### 6. Existing routes

No one-off is needed (sums preserve every route's station time). Persisted legs of existing routes
keep their old times until any stop edit triggers a recompute, which happens with the new planner
only after `just up` (the web image). After deploying, the Conductor can open The Favorite Route
and save, or any edit recomputes. This is stated in the final report, not done by the build.

### 7. Add-stop page staging (Codex 5)

`/plan/<id>/add` stages (sessionStorage hand-back to the editor) whenever the itinerary is the
locked favorite, not only when `?staged=1` is present, so no bookmark writes a stop straight into
The Favorite Route. It reads the itinerary's status before adding; while unknown, Add is disabled.

### 8. Event-day guard loading policy (Codex 9)

The `/plan` layout renders its children only once `liveDay.routeKnown` is true; until then it
shows `copy.working`. If route resolution fails with no mirror (offline, first visit), it renders
the planner (fail open: off-day behaviour, harmless). The guard re-evaluates whenever
`isEventDay`, the current route id or the path change (midnight rollover, a Make current).

## Constraints

- Merging to `main` changes production immediately for `pb_hooks/` and `pb_migrations/` (bind
  mounts) while the web image stays old until `just up`. This design changes no hook or migration;
  keep it that way.
- Repo conventions: labels only in `labels.ts`; tests before code; full gate green per task
  (`cd web && npm test && npm run check && npm run test:e2e`, `bash scripts/test-hooks.sh`); a new page
  state gets a `layoutSweep.spec.ts` line; one test run at a time across worktrees (fixed ports).
- Times UTC in data; Chicago only via `$lib/time.ts`.

## Testability

- Unit (`plan.test.ts` or neighbour): inner dwell ignored; snap picks earlier/later/tie-later; never
  before `earliest`; run home unchanged; anchor on a station-last stop snaps from the anchor.
- Unit for `dwell.ts` option/current-value changes.
- e2e: Crew clones the favorite from the planner list; Conductor sees Clone in the favorite's editor
  off-day; event day: `/plan` and `/plan/<id>` redirect to `/route`, menu item hidden, Conductor's
  edit from The Route tab still works; inner card has no dropdown, last card lists trains.
- Label/README check: no user-facing "lock" left (a unit test greps `copy` values for /lock/i).
- Added after the Codex review: station total survives a reorder and shrinks by the share of a
  deleted stop (immediate and staged actions); anchor at the group's first venue, at an inner venue
  and late at the last venue; walk-then-train (OTC/Union) board minute vs direct and transfer
  candidates; competing journey shapes (a later-departing transfer that arrives earlier); the run
  home's `closingFresh` rule; `/plan` guard while `routeKnown` is false, with no mirror, and across a
  current-route change; `/plan/<favorite>/add` without `?staged=1` stages instead of writing.

## Left to the builder

Exact wording polish, how `before` is enumerated, test placement, how the guard reads the path.
