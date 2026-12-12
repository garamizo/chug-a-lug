# Debts

Known gaps we chose to ship with. Each one names what goes wrong, where it lives and why it was
left. Delete an entry when it is fixed.

## An edit parked before the station-stay deploy can show a false Hold

- **What:** This needs a locked-route edit that was parked before the 2026-12-05 deploy and restored
  after it. If the Conductor then picks a train and picks back to the original, the Bulletin can
  announce a Hold that did not happen.
- **Where:** `web/src/lib/live/staged.ts` (`restoreParked`), `snapshot` in
  `web/src/routes/(app)/plan/[id]/edit/+page.svelte`, and `web/src/lib/live/diff.ts` (`planDiff`). The old snapshot stored the saved stops without `station_id`, so
  `stationGroups(before.stops)` puts every saved stop into one visit. Each picked visit's baseline then
  becomes the run-home departure, not its own train.
- **Why parked:** found in the station-stay final review (2026-12-05). A parked edit expires after an
  hour, so the window closed soon after the deploy. The Bulletin is editable before it goes out.
- **Possible fix:** in `restoreParked`, fill a missing `station_id` from `parked.plan.stops` by id.
  Or give an old-format baseline `legs: []`, so it produces no Hold at all.

## The draft planner's "no train" message still says "move this stop"

- **What:** `noTrain` reads "No train works here. Shorten a layover, change the start time, or move
  this stop." With station stay, reordering keeps the station's departure, so moving a stop is no
  longer how you fix an unreachable train.
- **Where:** `web/src/lib/labels.ts` (`noTrain`).
- **Why parked:** this is a copy change only. It needs wording that matches the new rules (pick a
  later departure, or shorten a stay).
