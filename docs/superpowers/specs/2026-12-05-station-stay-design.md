# Station stay: one block of time per station, typed per place

Branch `feat/station-stay`. Status: design, awaiting approval.

## Why

When a route has several stops in a row at one station, the app treats them as separate stays and
splits the station's time evenly between them. Every card shows its own Arrive and Leave, and on the
event day the even split decides when the crew "moves" from one bar to the next and how a check-in at
a later bar re-plans the day. The user's view: the station is one block of time. You arrive once and
leave once, on one train. How that time is spread over the places is the crew's business, so the app
should take it from what the planner types, not invent it.

## What the user decided

- **Arrive / Leave.** Within a station, only the first place shows Arrive and only the last shows
  Leave. A station with one place shows both, as today.
- **Typed times.** Every place at a station except the last gets a minutes box (time spent there).
  The last place has the departure dropdown (as today), which sets the station's total stay.
- **Clipping.** If the typed places add up to more than the station's total stay, the excess comes
  off the later places first (the last place, then the one before it, and so on, down to zero).
  Shrinking a place is silent; **only when a place had to be cut to zero** does the app warn, with a
  flash.
- **Event day.** No check-in and no GPS decides when the crew moves between places at a station: the
  clock does, from the typed times. The clock moves station to station and place to place as today.
- **Live track drawing** (the route strip): one slot per station, the venue icons kept together side
  by side, the venue names stacked underneath.
- **Approach 1** (below): keep today's storage.
- **Out of scope:** the bottom tab bar on off-days (handled by `feat/menu-phases`); GPS check-in.

## Approaches considered

1. **Keep today's storage (chosen).** Each stop keeps `dwell_min`; the station's total stays the sum
   of its stops' `dwell_min`, which the planner already uses to pick the train. A typed time writes
   that place's `dwell_min` and rewrites the last place's `dwell_min` to the remainder, so the total
   and therefore the train do not move. A train pick rewrites only the last place. No migration.
2. **A separate station-stay field.** Cleaner on paper; needs a migration, and everything that sums
   `dwell_min` per station (Bulletin, route stats, `closingFresh`, the planner) changes with it.
3. **Store the chosen train.** Closest to "a pick is a train", but the timetable shifts under a stored
   trip and the planner's nearest-train snap would have to yield to it. Largest and most fragile.

## Model

For a station group `g` (a maximal run of consecutive stops at one station, `stationGroups`) of `n`
places, in order `g[0] … g[n-1]`:

- `T` = the station total = Σ `dwell_min` over `g` (unchanged meaning).
- **Inner places** `g[0] … g[n-2]`: their `dwell_min` is the typed time at that place.
- **The last place** `g[n-1]`: its `dwell_min` is the remainder `T − Σ inner`. It is never typed; it is
  only written as a side effect of a typed time or a train pick.
- A single-place station is unchanged: its `dwell_min` is `T`, set by the dropdown.

### The station-stay helper (replaces `spreadTotal`/`groupWriter` in `web/src/lib/dwell.ts`)

One pure function computes the writes for both edit kinds and is shared by the draft planner
(`recordActions`) and the event-day editor (staged plan), through `ItineraryView`'s `actions.setDwell`:

```ts
/** New dwell_min for every place in the group, given the station total and the typed inner times. */
fitStation(group: {id; dwell_min; name}[], total: number, typed?: {id; minutes}):
  { writes: {id; dwell_min}[]; zeroed: string[] /* names of places cut to 0 */ }
```

- **Typed time** at inner place `p`: `total` is the station total the dropdown currently shows (the
  selected choice's total, `selectedTotal`, not the raw stored sum, so the train does not move);
  inner times are the stored ones with `p` replaced by the typed value.
- **Train pick**: `total` is the picked choice's total; inner times are the stored ones.
- Then: `last = total − Σ inner`. If `last < 0`, set `last = 0` and take the shortfall off the inner
  places from the latest backwards, each down to 0 at most. Every place that ends at 0 *because of
  this clipping* (it was above 0 before) goes in `zeroed`. A place the user typed as 0 is not
  "zeroed".
- Writes are only the changed rows, in group order, serialized as `groupWriter` does today (two quick
  edits must not interleave their writes).
- Input validation: the box accepts whole minutes `0 … 600` (the schema's per-stop cap,
  `MAX_DWELL`); anything else is rejected in place (field shows the stored value again), no write.
- Edge: a typed value larger than `total` zeroes the last place and clips later inner places as
  above; the typed place itself is clipped only if every later place is already 0. **Builder's call
  (stated):** the typed place is treated like any other inner place — the latest places go first.

`zeroed` non-empty → the flash (below). Because only `last` and clipped inner places change, the
station total written is always `total`, so the planner's target and the picked train are stable.

### Flash

A transient `role="status"` message shown by `ItineraryView` above the stop list for ~6 s (and
dismissible), naming the places cut to zero, e.g. "Pizza Barn has no time left. Change the departure
or shorten the places before it." Strings live in `labels.ts`. Shown in the draft planner and the
event-day editor. No flash for silent shrinking. There is no existing flash component; this adds a
small one (the Tab's toast in `TabHost.svelte` is Tab-specific and stays as is).

### Planner (`web/src/lib/metra/plan.ts`, `planGroup` / `recomputeLegs`)

`computeLegs` remains the only thing that plans legs (preview, commit and recompute share it).

- **Train choice: unchanged.** Target = `S + T + W(0) + walkL`, nearest train, tie later.
- **Inner legs use typed times, not the even split.** From the group start, place `j` (inner) leaves
  at `t + dwell_j`, walks to `j+1` as today. If the typed inner times do not fit before the leave
  (`leave − startAt − walks`), the planner compresses them from the latest backwards for the leg
  times only. **It never writes `dwell_min`** and does not warn — this happens on the event day
  when a late check-in or a snapped train leaves less time than typed. (User-approved proposal.)
- **Check-in at place `k` of a group** (the anchor; Conductor check-ins are unchanged elsewhere):
  the station start is counted back with the *typed* times of the places before it:
  `S = anchorAt − Σ_{j<k} dwell_j − (W(0) − W(k))` (was `k·floor(T/n)`).
- **Choice totals** become linear in all cases: `total(board) = board − S − W(0) − walkL`. The
  `X − k·floor(X/n) = R` solve goes away (and with it the odd 59/119 totals). Boards are offered from
  `earliest` on, so an anchored pick's total is ≥ `Σ_{j<k} dwell_j`: clipping on such a pick never
  reaches places the crew has already left.
- **`closingFresh`** (`web/src/lib/live/current.ts`): expected ready time becomes
  `anchor + T − Σ_{j<k} dwell_j + walks from k on` (was `k·floor(T/n)`). It must agree with
  `planGroup`; one shared helper for "minutes from a check-in at k to the run home's ready time" is
  preferred so they cannot drift.

### Planner cards (`StopRow.svelte`, `ItineraryView.svelte`)

```
1  Half Acre                    Arrive 7:05
   Time here [ 45 ] min
   Same station
2  Pizza Barn                   Leave 8:38
   Departure [ 8:52 · 1h45 layover ▾ ]
```

- Arrive: only on the group's first place (its own arrival = the station arrival). Leave: only on
  the group's last place (the out leg's `ready_at`). Single-place group: both. Middle places: neither.
- Editable: inner places show the minutes box (label "Time here", in `labels.ts`); the last place
  keeps the departure dropdown. Saving the box happens on change (blur / Enter), like other draft
  edits.
- Read-only (The Route, non-admin views): inner places show "45 min" (their typed time); the last
  place keeps the station's layover line (from legs, as today).
- Inner leg rows stay as today ("Same station" / "Walk N min", no times).

### Live

- **Clock.** `currentStop` keeps moving the crew by leg arrivals; the inner legs are now timed from
  the typed minutes, so the move from place A to B happens at A's typed time. No other change.
- **Last station.** **My call (stated):** at *any* place of the last station, Live treats the crew
  as at the last station: the run-home countdown (`rideHome`) and the train list home (`loadTrains`'
  `lastStop`) apply from the station's first place, not only from its last place. Today, at place A
  of a two-place final station, `to` is undefined and the board shows no trains. Crawl end
  (`crawlEnd`/`finished`) still keys on the train home's arrival, unchanged.
- **Route strip** (`strip.ts`, `RouteStrip.svelte`): one item per station group.
  - Icons of the group's places side by side in one dot-row; names stacked below, each its own
    button opening that place's stop sheet (as today's single button does).
  - Time under the names: the station arrival (the first place's arrival).
  - States: the group is `done` / `current` / `next` as a whole; inside a current group, the current
    place's name is highlighted, the others plain. The `current` slot keeps its wider basis.
  - Links: `arriveBy` from the leg into the first place, `leaveBy` from the leg out of the last place;
    walks between places in a group are not drawn.
  - Test ids: keep `strip-stop-{i}` per place button (by stop index), add `strip-station-{g}` per slot.

### Bulletin (`web/src/lib/live/diff.ts`)

**My call (stated):** a Hold is reported once per station whose total changed, named for its last
place, with the new departure (today: one per stop whose `dwell_min` changed, so one typed time would
announce two holds). A change that only moves minutes between places of one station, with the same
total, adds no Bulletin line: the train did not change.

## Constraints and traps (from `CLAUDE.md`)

- Tests first; each task ends with the full gate green (`npm test`, `npm run check`, `test:e2e`,
  `test:clock`, hooks, python, compose). One test run at a time across worktrees (fixed ports):
  `feat/menu-phases` may be running its gate in parallel.
- `ItineraryView` writes nothing itself: the box and the dropdown call `actions.setDwell` through the
  helper; the event-day editor stages, Save commits.
- Strings in `labels.ts`; README UI glossary gets "Time here" (and the flash wording if it names a
  thing).
- A new page state gets a `layoutSweep.spec.ts` line: the planner with a multi-place station
  (boxes + flash shown).
- Seeding stops fires recompute; fixtures must expect the planner's inner times from typed minutes.

## Data and deploy

- No migration. Existing groups were written by the even spread; they read as typed times as-is.
- After deploy, `just recompute-all` re-plans every route so inner leg times follow the typed minutes
  (staging holds the real data; prod was wiped). `pb_hooks` are not touched.
- `feat/menu-phases` (unmerged) edits other hunks of `current.ts` and `plan.ts` (`crawlEnd`,
  `lastTrainHome`, the run-home branch of `planGroup`). Whichever lands second rebases; the hunks do
  not overlap.

## Testing

- `dwell.test.ts`: `fitStation` — typed inner, train pick, shortfall clipping from the latest,
  `zeroed` only for clipped-to-zero (not typed 0), single-place group, range rejection, serialized
  writes.
- `plan.test.ts`: inner legs follow typed times; compression without writes when they do not fit;
  anchored at k counts back typed times; choice totals linear; the old odd-total cases removed.
- `current.test.ts`: `closingFresh` with typed times; clock moves A→B at A's typed time.
- `board`/`day` tests: run-home countdown and trains home from the first place of the last station.
- `strip.test.ts`: grouping, states, links, current-place highlight.
- `diff.test.ts`: one Hold per changed station total; redistribution adds none.
- e2e: draft planner with a two-place station — boxes on the first, dropdown on the last, Arrive /
  Leave placement, typing past the total shows the flash and zeroes the last place; event-day editor
  stages the same and Save commits it; Live strip shows one slot with stacked names.

## Left to the builder

Exact flash wording and duration; box styling (match the dropdown's field style, 44 px touch
target); how the stacked names truncate on a phone (max lines before ellipsis); shared helper naming.
