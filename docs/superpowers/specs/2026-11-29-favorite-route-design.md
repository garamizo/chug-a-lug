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
5. Existing routes are fixed once by hand; no migration code.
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

Definitions: stops are sorted by `order`. A stop is **station-last** when the next stop is at a
different station or it is the route's last stop. Earlier stops at the same station are
**station-inner**.

`recomputeLegs` (`web/src/lib/metra/plan.ts`):
- A station-inner stop's `dwell_min` is treated as 0. Walks still count (venue → station → next
  venue, today's `walk` leg of 0 min plus both `walk_min`s).
- For a station-last stop with a following stop (a train/transfer leg), the planner snaps (below).
- The run home (last stop → Board at) keeps today's rule: the next train after
  `arrival + dwell + walk`, then the existing midnight fallback. Reason: `closingFresh`
  (`web/src/lib/live/current.ts`) identifies a fresh closing leg by `ready_at = anchor + dwell`,
  and the midnight rule already re-picks trains there. Its dropdown still lists trains home (§5), so
  a pick lands exactly on a train.
- The opening leg (Board at → first stop) is unchanged.

**Snap rule** (stop-to-stop, station-last `a` → `b`, different stations):
- `earliest = arrival + a.walk_min` (layover 0); `target = arrival + a.dwell_min + a.walk_min`.
- `after = planLeg(s, a.station, b.station, target)` — today's plan.
- `before` = the plan whose first departure is the latest one in `[earliest, target)`; found by
  listing the departures from `a.station` toward `b.station` in that window (the same shapes
  `planLeg` considers: direct, train-then-walk, walk-then-train, transfer — the builder may get
  them from `planLeg` itself by re-running it at each candidate first-departure minute).
- Pick the one whose `departMin` is closer to `target`; a tie goes to `after`. If only one exists,
  use it; if neither, today's impossible leg.
- Walk-only legs (same station, OTC↔Union) are not snapped.
- The leg's `readyMin = departMin − a.walk_min` for a picked train leg (the crew leaves the venue
  just in time), so `ready_at` carries the snapped layover. With the anchor on `a`, `arrival` is the
  anchor minute, as today.

`impossibleFromAnchor`, the Save gate, commit and recompute need no change beyond consuming the new
legs. `computeLegs` stays the only planner entry point.

### 5. One layover per station (UI)

`StopRow` / `ItineraryView` / `dwell.ts`:
- Station-inner cards: no dropdown, no arrive/leave times, no layover line (read-only view too).
  They keep name, kind, station, walk, the move arrows and remove.
- Station-last card: arrive = the station's arrival (the first card at that station's arrival);
  leave = its leg's `ready_at`. The dropdown lists trains toward the next stop's station, or toward
  `start_station` (the run home) on the route's last card; plain half-hour steps only when no trains
  come back (walk-only legs, feed down).
- Option value stays what the planner needs: `departure − walk_min − arrival at this card`. The
  label shows the train time and the time at the station (from the station's arrival).
- The select's current value is the **snapped** layover (`leg.ready_at − arrival at this card`),
  not raw `dwell_min`, so the select shows what will happen; the "(current)" off-train entry only
  appears when the leg is not a train.
- Read-only view: the layover line on the station-last card shows the snapped time at the station.
- Moving/removing/adding stops: no special handling — inner/last is recomputed from order each time.

### 6. Existing routes (one-off, not code)

After deploy (the user's call), the routes in production get their station-inner `dwell_min` folded
into the station-last card by hand. The implementation leaves a short procedure in the final report
(not in the repo), starting with "Breakfast, Zoo Lights & Deep Dish" (`yymoxmd17cq2eei`). Until then
the planner simply ignores inner dwells, so un-folded routes get shorter station times — the reason
the fold matters.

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

## Left to the builder

Exact wording polish, how `before` is enumerated, test placement, how the guard reads the path.
