# Station stay: one block of time per station, no check-ins

Branch `feat/station-stay`. Status: design, approved 2026-12-05.

## Why

When a route has several stops in a row at one station, the app treats them as separate stays and
splits the station's time evenly between them: the first card shows its own Arrive and Leave, the
last card repeats the station's arrival with its own Leave, and on the event day the even split
decides when the crew "moves" from one bar to the next and how a Conductor check-in at a later bar
re-plans the day.

The user's view: the station is one block of time. You arrive once and leave once, on one train.
How that time is spread over the places is the crew's business, so the app takes it from what the
planner types. And the Conductor should not have to check in at all: if the crew is roughly on time
the plan is right; if it is very late or early, the Conductor edits The Route during Live and picks
another departure. That simplifies the orchestration and the Conductor's night.

## What the user decided

- **Arrive / Leave.** Within a station, only the first place shows Arrive and only the last shows
  Leave. A station with one place shows both.
- **Typed times.** Every place at a station except the last gets a minutes box (time spent there).
  The last place has the departure dropdown, which sets the station's total stay.
- **Clipping.** If the typed places add up to more than the station's total stay, the excess comes
  off the later places first (the last place, then the one before it, down to zero). Shrinking is
  silent; **only when a place had to be cut to zero** does the app warn, with a flash.
- **No check-ins anywhere.** No "The crew is here" (Punch), no GPS. On the event day the clock
  follows the plan: station to station by the trains, place to place by the typed times. Being late
  or early is fixed by editing The Route during Live.
- **The total is only changed by the departure dropdown.** Adding, removing or reordering places at
  a station keeps the station's total, so the rest of the route does not shift. To change the route's
  timing the planner explicitly picks another departure.
- **Live track drawing** (route strip): one slot per station, the venue icons together side by side,
  the venue names stacked underneath.
- **Approach 1** (below): keep today's storage.
- **Out of scope:** the off-day bottom tab bar (handled by `feat/menu-phases`); GPS.

## Approaches considered

1. **Keep today's storage (chosen).** Each stop keeps `dwell_min`; the station's total stays the sum
   of its stops' `dwell_min`, which the planner already uses to pick the train. The last place's
   `dwell_min` is the remainder. No data or schema migration (one settings migration turns on
   PocketBase batch requests; see Data and deploy).
2. **A separate station-stay field.** Cleaner on paper; needs a migration, and everything that sums
   `dwell_min` per station (Bulletin, route stats, the planner) changes with it.
3. **Store the chosen train.** Closest to "a pick is a train", but the timetable shifts under a stored
   trip and the planner's nearest-train snap would have to yield to it. Largest and most fragile.

## Part A — No check-ins

Today the newest admin `checkins` row is the **anchor**: it overrides `currentStop()`, re-plans the
rest of the day from the check-in (`recomputeLegs`' `anchor`), gates the event-day Save
(`cohesionBlockers`: `no_position`, `anchor_missing`), keeps impossible legs behind the crew from
blocking (`impossibleFromAnchor`), produces the Bulletin's `position` line, and decides whether the
run home is fresh (`closingFresh`). Every event-day Save writes one (`api/plan/commit` step 4).

After this change there is no anchor. The plan is always computed from `start_time` and the stored
minutes (the departures the planner picked), on the event day exactly as off it.

- **UI:** remove "The crew is here" from the event-day editor (`ItineraryView` `set-here-{i}`,
  `actions.setAnchor`) and the staged plan's `anchorStopId`. Labels `crewIsHere`, `checkIn` (Punch),
  `blockNoPosition`, `blockAnchorMissing`, `bulletinPosition` go, with their README glossary rows.
- **Planner:** `recomputeLegs` loses `anchor`; `planGroup` loses `anchorAt`/`k` (the
  `X − k·floor(X/n) = R` solve, the count-back and the "history before an inner anchor" slice).
  `activeAnchor`, `findAnchor`, `anchorOnEventDay` (`web/src/lib/anchor.ts`) go.
- **Preview / commit / recompute** (`api/plan/preview`, `api/plan/commit`, `lib/server/recompute.ts`,
  `lib/server/plan.ts`, `lib/metra/compute.ts`): no anchor in, no `checkins` write out. The commit
  response drops `anchorAt`. The event_log payloads drop `anchor`/`anchored`.
- **Save gate:** with no position, "behind the crew" is where the **saved** plan's clock puts
  the crew: `currentStop()` (no override) over the persisted stops and legs, at event now. It is
  taken from the plan the crew is following, never from the candidate plan, so an impossible
  candidate leg cannot place the crew past itself. Impossible candidate legs from that stop on
  block Save; earlier ones are history.
  - Source `before` (crawl not started): every leg blocks, the opening leg (`from_stop` '') too.
  - Source `after` (crawl over): nothing blocks.
  - If the edit removed that stop, the boundary is the next surviving stop in the saved order.
  - The run-home exemption stays: with the crew at **any place of the last station**, an impossible
    run home does not block (the planner shows its reason; a later departure is how it is fixed).
  - Off the event day there is no current stop and every impossible leg blocks.
  - The editor computes it from `liveDay` (the saved plan) at Save; the server recomputes it from
    the persisted rows at commit and stays authoritative (its 409 `blockers` path is unchanged). No
    preview timestamp is needed. One shared function, `impossibleAhead` (was
    `impossibleFromAnchor`), feeds both, and the server's `impossible` count.
- **Live:** `currentStop()` loses `override` and the `'override'` source; `LiveDay` loses `anchor`,
  `effectiveAnchor`, `loadAnchor` and its `checkins` subscription; `rideHome` loses its `anchor`
  parameter; `closingFresh` goes (with no anchor, legs are always planned from the same start, so
  they are always fresh).
- **Bulletin:** the `position` change kind goes.
- **Data:** the `checkins` collection and its rows stay, unused (no destructive migration).
  `action_order` and the sim seed may keep naming it. Dropping it is a later cleanup.
- **Clock e2e / sim:** fixtures that check in to move the crew instead set the clock.

## Part B — Station stay

### Model

For a station group `g` (a maximal run of consecutive stops at one station, `stationGroups`) of `n`
places `g[0] … g[n-1]`:

- `T` = the station total = Σ `dwell_min` over `g` (unchanged meaning; the planner's target is
  `arrival + T + walks`, nearest train, tie later; the run home keeps its first-train rule).
- **Inner places** `g[0] … g[n-2]`: `dwell_min` is the typed time at that place.
- **The last place** `g[n-1]`: `dwell_min` is the remainder `T − Σ inner`. Never typed; written only
  as a side effect.
- A single-place station: its `dwell_min` is `T`, set by the dropdown (as today).
- Every written `dwell_min` stays in `0 … 600` (the schema's per-stop cap, `MAX_DWELL`).

### One helper for every station edit (`web/src/lib/dwell.ts`)

`spreadTotal` and `groupWriter`'s spread are replaced by one pure function that returns the
`dwell_min` of every place in the group after an edit, plus the places clipped to zero:

```ts
fitStation(places: {id; name; dwell_min}[], total: number): { minutes: Map<id, number>; zeroed: string[] }
```

`places` is the group after the edit, in order, with inner places carrying the minutes they should
have (typed or kept); `total` is the station total to keep. It sets `last = total − Σ inner`; if that
is negative, `last = 0` and the shortfall comes off the inner places from the latest backwards, each
down to 0 at most. A place that ends at 0 because of this clipping, having been above 0, goes in
`zeroed`. If any resulting place would exceed 600 (e.g. removing one of `[400, 400]`), the helper
returns `{ ok: false, reason: 'over_cap', name }` instead, and the caller writes **nothing** — the
check runs before any write or delete — and shows the flash with the refusal ("Pizza Barn can't hold
more than 10 hours. Pick an earlier departure first."). Typed boxes reject input outside `0 … 600`
in place.

**What "keep the total" means: keep the departure.** The planner's target is
`S + T + W(0) + walkL`: the walks inside a station (to and from each venue) count, so keeping `T`
alone does not keep the train when places are added, removed or reordered (their walks differ). The
invariant is therefore the **station's departure**: every edit except a dropdown pick keeps the
train the station leaves on, and `total` is solved for it:

`total' = T + 2·Σwalk − 2·Σwalk'`. The station's walk budget is the first place's walk (inside the
arrival `S`) plus `W(0)` plus `walkL`, which is **twice the sum of the group's `walk_min`** whatever
the order: every place is walked to once and away from once. So a reorder keeps `T`, adding a place
takes `2·walk` of the newcomer off `T`, and removing one gives `2·walk` back. **Exception:** the
route's first station when there is no Board at station has no ride in, so its first place's walk is
not inside `S`; there the budget is `2·Σwalk − walk(first place)`, and a reorder that changes the
first place changes it. That keeps the planner's **target** minute
`S + T + W(0) + walkL` exactly, and the planner's pick (nearest train, tie later; first train for
the run home) is a function of the target, so the train stays. It needs only stored rows — no
preview choices — so the add page and the remove path can compute it. Every earlier station keeps
its train too, so `S` does not move.

**When the train cannot be kept.** The planner only offers trains reachable after
`earliest = S + walks`, so a longer walk can take the kept train out of reach, and `total'` can come
out negative (a 10-minute stay plus a new place 6 minutes away). Then `total' = max(0, total')`, the
edit still happens (the user asked for the place), the planner takes the next reachable train, and
the editor flashes that this station's departure moved ("Not enough time to walk to Pizza Barn: the
departure moved to 8:52."). The editor detects it by comparing each visit's out-leg departure before
and after the edit, for visits the edit did not pick.

Each edit builds `places` and `total` and calls it:

| Edit | `total` | inner minutes |
|---|---|---|
| Type a time at inner place `p` | the stored sum `T` (walks unchanged) | stored, `p` replaced |
| Pick a departure | the picked choice's total (the only edit that moves the train) | stored |
| Add a place to an existing station group | `total'` with the new walks | stored; **the newcomer has 0 minutes** (user ruling). If it lands last, the place that was last keeps its minutes as its typed time and the newcomer takes the remainder |
| Remove a place from a group | `total'` with the new walks | stored, minus the removed place |
| Reorder within a group | `total'` with the new walks | each place keeps its minutes; whichever place ends up last takes the remainder |

- **Every new place starts at 0 minutes** (user ruling), also at a station not yet in the route:
  that new station still adds its walks and train ride, and its departure dropdown sets its stay.
  The add page (`plan/[id]/add/+page.svelte`, today 60) and staged `addStop` (today `?? 60`) write
  0 explicitly; `planning.pb.js`'s default for an omitted `dwell_min` is left alone. Removing a
  station's only place removes the station and its time: not a "keep the departure" case.
- A newcomer starts at 0, so it is never reported as `zeroed`.
- The dropdown only offers choices whose total keeps every write in range
  (`total ≤ Σ inner + 600`).

**Writes.** An edit touches several rows (a typed time writes the place and the last place; a
remove deletes one and rewrites another). A half-applied edit would move a train nobody picked,
so:

- **Intent, not rows.** The screen hands the action an edit *intent* (type minutes at a place, pick
  a departure, add, remove, move); the action queues it and fits it against the **latest stored
  rows** inside the queue, so two quick edits never fit against stale minutes and undo each other.
- **Draft:** each edit — reorder included — is **one PocketBase batch request** (transactional; PocketBase 0.40, the JS
  SDK's `pb.createBatch()`): the changed `dwell_min` updates plus, for add/remove, the create or
  delete, all or nothing, under the same API rules as single writes. Batch is off by default: a
  migration enables it in the settings (`batch.enabled`, small `maxRequests`). `PlanActions` gains
  one method taking the whole edit (e.g. `applyStation(edit)`), replacing the per-row `setDwell`
  for these paths; the add page (`plan/[id]/add/+page.svelte`) and `recordActions.remove` use it.
  A rejected batch writes nothing. A failure whose outcome is unknown (the connection drops after
  the commit) is treated the same way on screen: error shown, rows re-read, nothing retried
  automatically. A draft add mints the new stop's id once (`newRecordId`), so a repeated add
  collides with itself instead of adding the venue twice. Edits are serialized as `groupWriter` does today, each computed from the latest
  stored values. The builder verifies (hooks test) that the recompute hook sees only the committed
  state, never an intermediate one.
- **Event-day editor:** edits are staged (staged `addStop` / `removeStop` / `setDwell` call the same
  helper) and saved by `POST /api/plan/commit`. That endpoint is **not** atomic (it writes rows in
  sequence, `commit/+server.ts` ~line 51) but it reconciles the full staged plan and a retry
  converges; the editor keeps the staged plan until a Save succeeds. Unchanged.

### Flash

A transient `role="status"` message in `ItineraryView`, above the stop list, for about 6 s and
dismissible, naming the places cut to zero, e.g. "Pizza Barn has no time left. Pick a later departure
or shorten the places before it." Strings in `labels.ts`. Shown in the draft planner and the
event-day editor. No flash for silent shrinking. New small component; the Tab's toast in
`TabHost.svelte` is Tab-specific and stays.

### Planner (`web/src/lib/metra/plan.ts`)

`computeLegs` remains the only thing that plans legs.

- Train choice: unchanged (target `S + T + W(0) + walkL`, `S` = the station arrival).
- Choice totals: `total(board) = board − S − W(0) − walkL` (the unanchored formula, now the only one).
- Inner legs use typed minutes instead of the even split: place `j` leaves at `t + dwell_j`, walks to
  `j+1` as today. If they do not fit before the leave (a snapped train earlier than the typed total),
  the planner compresses them from the latest backwards **in the leg times only**; it never writes
  `dwell_min` and does not warn.

### Planner cards (`StopRow.svelte`, `ItineraryView.svelte`)

```
1  Half Acre                    Arrive 7:05
   Time here [ 45 ] min
   Same station
2  Pizza Barn                   Leave 8:38
   Departure [ 8:52 · 1h45 layover ▾ ]
```

- Arrive only on the group's first place; Leave only on the group's last place (its out leg's
  `ready_at`); a single-place group shows both; middle places neither.
- Editable: inner places get the minutes box (label "Time here"), saved on change (blur / Enter);
  invalid input (not a whole number in `0 … 600`) puts the stored value back, no write. The last
  place keeps the dropdown.
- Read-only (The Route): inner places show "45 min"; the last place keeps the station layover line.
- Inner leg rows unchanged ("Same station" / "Walk N min", no times).

### Live

- **Clock.** `currentStop()` (clock only now) moves the crew by leg arrivals; inner legs are timed from
  the typed minutes, so A→B happens at A's typed time. A place with 0 minutes and a 0-minute walk
  gives B the same arrival as A: the clock steps to the later stop in order at that minute (ties go
  to the later stop), so the crawl still reaches the last place and can finish.
- **Last station.** At *any* place of the last station, Live treats the crew as at the last
  station: the run-home countdown (`rideHome`) and the trains home (`loadTrains`' `lastStop`) apply
  from its first place. Today, at place A of a two-place final station, `to` is undefined and no
  trains show. Crawl end is unchanged (the train home's arrival).
- **Route strip** (`strip.ts`, `RouteStrip.svelte`): one item per station group.
  - The group's icons side by side in one dot-row; names stacked below, each a button opening that
    place's stop sheet.
  - Time under the names: the station arrival.
  - The group is `done` / `current` / `next` as a whole; inside the current group the current
    place's name is highlighted. The current slot keeps its wider basis.
  - `arriveBy` from the leg into the first place, `leaveBy` from the leg out of the last place; walks
    inside a group are not drawn.
  - Test ids: `strip-stop-{i}` per place button (stop index), `strip-station-{g}` per slot.

### Bulletin (`web/src/lib/live/diff.ts`)

A Hold is reported once per **station visit** (consecutive group, not per station id: a route can
visit a station twice) **whose departure the Conductor picked in this edit**, named for its last
place, with the new departure. The staged plan records the picked visits (by their last stop's
id); downstream visits whose train only moved because of an earlier pick get no Hold of their own,
as today. Typed minutes and added,
removed or reordered places add no Hold (added/removed places are already `extra` / `annul`).
`DiffStop`/`PlanSnapshot` gain `station_id` and the snapshot keeps the saved legs (the editor's
snapshot currently drops `station_id`, `edit/+page.svelte` ~line 87). Visits are matched
before/after by their stops' ids.

## Constraints and traps (from `CLAUDE.md`)

- Tests first; each task ends with the full gate green, **plus `npm run test:sim`** (the rehearsal,
  `web/tests/sim/rehearsal.spec.ts`, asserts check-in creation and that removing a venue removes its
  share of the total: both get rewritten — no check-ins, removal keeps the departure — keeping its
  failed-response retry coverage). One test run at a time across worktrees: `feat/menu-phases` may
  be running its gate.
- `ItineraryView` writes nothing itself.
- Strings in `labels.ts`; README glossary: add "Time here", remove Punch.
- `layoutSweep.spec.ts`: one line for the planner with a multi-place station and the flash shown.
- Seeding stops fires recompute; fixtures must expect inner times from typed minutes.
- `CLAUDE.md`'s anchor trap ("The anchor drives two things at once") is removed or rewritten, and the
  "Capture clock context" note checked for anchor wording.

## Data and deploy

- No data or schema migration: existing groups were written by the even spread; they read as typed
  times as-is. One **settings** migration (`pocketbase/pb_migrations/1760000000_batch.js`) enables
  PocketBase batch requests, which every draft station edit uses (`/api/batch`).
- Deploy order: restart PocketBase (so the migration applies) **before or together with** the web
  deploy. A web build running against a PocketBase without the migration fails every draft station
  edit, because `/api/batch` is refused.
- After deploy, replan the routes on the stack that holds data (staging: the recompute endpoint on
  port 3100 with staging's `INTERNAL_SECRET`; `just recompute-all` only targets production's 3000).
  The endpoint replans routes dated today or later; past routes keep their legs as they were.
- `feat/menu-phases` (unmerged) edits `crawlEnd`, `currentStop`'s override branch (`closingFresh`
  call), `lastTrainHome` and the run-home branch of `planGroup`. This branch deletes the override
  branch and `closingFresh`; whichever lands second rebases and resolves.

## Testing

- `dwell.test.ts`: `fitStation` for each edit row of the table, **with nonzero, unequal walks** —
  the board minute is unchanged after add, remove and reorder (check the planner's pick, not just
  the sum); a stored sum differing from the snapped choice is normalized; clipping from the latest;
  `zeroed` only for clipped-to-zero; `over_cap` refusal writes nothing; serialized edits.
- hooks / planActions: a station edit is one batch; a failing batch leaves every row as it was and
  the departure unchanged; recompute never sees an intermediate total.
- `plan.test.ts`: no anchor parameter; inner legs follow typed minutes; compression without writes;
  linear choice totals.
- `current.test.ts`: clock-only `currentStop`; A→B at A's typed time; zero-minute place with a
  zero walk reaches the last place and finishes.
- `cohesion`/commit tests: the boundary comes from the saved plan; an impossible candidate leg
  whose synthetic arrival is in the past still blocks; `before` blocks the opening leg; `after`
  blocks nothing; removed boundary stop → next surviving; impossible run home at the last station
  does not block; commit writes no `checkins` row.
- `board`/`day` tests: run-home countdown and trains home from the first place of the last station.
- `strip.test.ts`: grouping, states, links, highlighted current place.
- `diff.test.ts`: one Hold per changed visit; redistribution adds none; a repeated station visit
  with opposite changes reports both.
- e2e: draft planner two-place station — box on the first, dropdown on the last, Arrive/Leave
  placement, typing past the total zeroes the last place and flashes; adding a place keeps the
  departure; event-day editor has no "crew is here", stages and saves; Live strip one slot with
  stacked names. Clock e2e: the crew moves by the clock only.

## Left to the builder

Flash wording and duration; box styling (match the dropdown's field style, 44 px target); how
stacked names truncate on a phone; helper names; the order of Part A and Part B in the plan (A first
is simpler: Part B then has no anchor to handle).
