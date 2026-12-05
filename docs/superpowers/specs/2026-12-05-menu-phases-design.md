# Menu by phase, one Crew Board, edit window on the Manifest, Closing Time replay

Date: 2026-12-05 · Branch: `feat/menu-phases`

## Why

Off the event day the header menu still opens the Crew Board and The Route, which show nothing
useful until the crawl (a reported bug). The menu also carries a dead "Drink scoreboard · M5"
placeholder (the Crew Board already ranks the day's drinks) and mixes Conductor tools in with
everyone's items. The Conductor wants a menu that shows only what fits the phase, with Conductor-only
items visibly marked, and wants role changes (and now renames) in one place: the Manifest.

## Goals

1. **Menu** (`web/src/lib/components/AppMenu.svelte`), top to bottom:
   - Notifications (unread badge as today).
   - One phase slot:
     - **Route Planner** (`/plan`): no current route, or the current route's `event_date` is in the
       future.
     - **Live** (`/live`): the event day, until Closing Time.
     - **Closing Time** (`/live/closing`): the event day once the train home has arrived
       (`liveDay.closedAt` set), and every day after the event date.
     - Exception: a past route with no run home (legacy or impossible closing leg, so no Closing
       Time can be computed) shows Route Planner, not a Closing Time that can never play.
   - Your Ticket (`/account`).
   - Conductor only, in red (`--danger`): **Shakedown Run** (`/sim`, still only when the simulation
     clock is enabled, i.e. staging) and **Manifest** (`/crew/access`).
   - Log out.
   - Removed: Drink scoreboard placeholder, The Route, Crew Board, Post Bulletin (the 📣 action on
     Live stays the Conductor's way to post one). `copy.drinkScoreboard`, `copy.comingInM5` and any
     label left unused go from `labels.ts`.
   - On the event day the tab bar still reaches Live, The Route and the Crew Board; off the day the
     tab bar's existing rules are unchanged.
2. **Crew Board** (`/crew`) is the same for every role: names are plain text (no role button), and
   the Put off section is gone for the Conductor too. Put-off people are hidden from everyone.
3. **Manifest**: an edit (pencil) icon button next to each person's name replaces the "Change role"
   button. It opens one **edit window** (the current `RoleWindow`, reworked):
   - **Name**: editable text field. Email shown read-only (it is the sign-in key).
   - **Role**: a `<select>` (Crew / Trainspotter / Put off) instead of radios; the selected role's
     hint shows under it. Mute checkbox below, hidden while Put off is selected (as now).
   - The Conductor's own row and any `is_admin` row: name only (no role, no Mute), since those cannot
     change.
   - Confirms as now: putting someone off, muting someone.
   - Save sends only what changed; nothing changed closes the window.
4. **Rename on the server**: the role endpoint becomes the person-edit endpoint.
   `POST /api/crawl/users/{id}/role` accepts `{ name?, role?, muted? }`, at least one; Conductor only.
   - `role`/`muted` keep every existing rule (not yourself, not a Conductor, put-off kills tokens…).
   - `name` is allowed for anyone including the Conductor themselves, validated and normalized the
     same way sign-up does (`join.js`'s name parsing: same length, pattern and `name_key`), and
     refused with a readable message when another user already holds that `name_key`. Saving sets
     both `name` and `name_key` inside the same transaction as any role change.
   - A rename writes an `access_log` row (new event `renamed`, detail `old → new`, actor = Conductor),
     with a display label in `accessEventLabels`.
   - Renaming changes the display name everywhere (chat, Tab, Crew Board) because they all read the
     users record; nothing stores a copy of the name. *(Builder: verify; if some row snapshots the
     name, note it rather than migrate it.)*
5. **Closing Time replay after the day.** On any day after the current route's `event_date`,
   `/live/closing` plays that night's reel, built exactly as it was on the night:
   - The reel's inputs are read for the **event date's** Chicago day (`dayBounds(event_date)`), not
     today's: drinks, media, chat messages, reactions and the roster, with the same filters as
     `loadFeed`.
   - `closedAt` for a past night is the run home's arrival from the stored legs (`crawlEnd`), the same
     instant the event day computed.
   - Mute cut-offs, rider filtering and Golden Spikes use the event date and that `closedAt`.
   - The live feed, chat, Tab, Bulletins and Spike celebrations keep reading **today** only. The
     replay must not widen the live day's own window or make the off day non-idle
     (`liveDay.here` stays null off the day). Recommended shape: a separate read of the night
     (a function that loads the event date's rows into its own state) that the reel uses when the
     route's date is past, while the event-day path stays as it is.
   - No auto-open on later days and no "first time" bookkeeping change: the replay opens only from the
     menu. Live off the day still says See you.
   - Same clock as everything else: "after the event date" is decided on the event clock
     (`clientClock.eventNow()`), so the staging clock can put a phone on the day after.

## Non-goals

- No Hall of Fame (per-stop drinks, stop likes); the M5 roadmap item stays.
- No change to the tab bar, the home screen, or Live's off-day "See you".
- No new email editing; email stays the primary key.
- No replay of nights other than the current route's.

## Constraints

- User-visible strings only in `web/src/lib/labels.ts`; README UI glossary updated (Crew Board row,
  Role window → edit window on the Manifest only, Closing Time replay).
- Times UTC in data; Chicago rendering through `$lib/time.ts`.
- Tests first; the full gate from `CLAUDE.md` green at the end. `layoutSweep.spec.ts` gets a line for
  the Manifest edit window and for the Closing Time replay page state.
- Hooks change = production deploy when merged (`pb_hooks` is bind-mounted).

## Approaches considered

- **Closing Time after the day**
  - **A (picked): replay the night.** The reel reads the event date's rows; real work, kept apart
    from the live day's today-only reads.
  - B: menu says Closing Time but opens Live's See you. Cheap, but the item would mislead.
- **Rename transport**: extend the existing role endpoint (picked: one window, one save, one
  transaction) vs. a separate `/name` endpoint (two calls that can half-succeed).
- **Role editor**: dropdown with the selected hint (picked, the user's ask) vs. the current radios.

## Left to the builder

- Exact component split for the replay (a `night` loader module vs. a method on `LiveDay`), as long
  as the today-only invariant above holds.
- Icon for the edit button (existing `icons.ts` set, or add a pencil path).
- Window title and label wording (in `labels.ts`).
- Which e2e/clock tests cover the replay: at least one clock test that sets the staging/sim clock to
  the day after a crawl and sees the reel's slides.
