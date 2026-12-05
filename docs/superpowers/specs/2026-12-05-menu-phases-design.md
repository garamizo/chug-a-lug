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
   - **Name**: editable text field. Email shown read-only (it is the production sign-in key; a
     Shakedown Run signs in by name, see 4).
   - **Role**: a `<select>` (Crew / Trainspotter / Put off) instead of radios; the selected role's
     hint shows under it. Mute checkbox below, hidden while Put off is selected (as now).
   - The Conductor's own row and any `is_admin` row: name only (no role, no Mute), since those cannot
     change.
   - Confirms as now: putting someone off, muting someone.
   - Save sends only what changed; nothing changed closes the window.
4. **Rename on the server.** Renaming yourself already exists: Your Ticket updates the users record,
   and the `onRecordUpdateRequest` hook in `pocketbase/pb_hooks/access.pb.js` normalizes with
   `pb_hooks/names.js`, refuses a taken `name_key` (409 "That name is taken."), sets `name` and
   `name_key`, and logs `name_changed` (detail `was <old>`) after the commit.
   - **Someone else's name:** the role endpoint becomes the person-edit endpoint.
     `POST /api/crawl/users/{id}/role` accepts `{ name?, role?, muted? }`, at least one; Conductor
     only. `role`/`muted` keep every existing rule (not yourself, not a Conductor, put-off kills
     tokens…). `name` goes through the same `names.js` normalization and the same uniqueness check
     (inside the endpoint's transaction, excluding the target user), and is saved with any role
     change in that one transaction. A real rename (key changed) logs `name_changed` with
     `actor` = the Conductor, the same event and label as today (no schema change), after the
     commit, as the endpoint already does for role events. The response carries the saved name.
   - **The Conductor's own name** (and any `is_admin` row's own) from the Manifest: saved through the
     same path Your Ticket uses (`pb.collection('users').update` on yourself, then
     `pb.authStore.save` with the returned record), so the header, Your Ticket and every
     `$auth.user` reader show the new name at once and a later Your Ticket save cannot write the old
     one back. The endpoint keeps refusing role/mute for yourself. An `is_admin` row that is not you
     gets name only, through the endpoint.
   - Display names everywhere (chat, Tab, Crew Board, reel captions) read the users record, so a
     rename shows at once. The `access_log` keeps the name as it was at each event: that is history
     and stays as is.
   - **Shakedown Run identity:** rehearsal sign-in (`pb_hooks/login.pb.js`) finds people by
     `name_key` and creates a new person for an unknown name. After a rename on staging, the person
     signs in with the new name; the old name would create a new rehearsal person. Accepted, and
     noted in the README.
5. **Closing Time replay after the day.** On any day after the current route's `event_date`,
   `/live/closing` plays that night's reel, **rebuilt from the records as they are now**: the
   night's rows (drinks, media, chat, Cheers) with today's names and roles. So a rename shows the new
   name, and someone put off since is left out, as everywhere else in the app. Mutes are stored with
   their times (`mutes`), so mute forfeits come out as they did on the night.
   - The reel's inputs are read for the **event date's** Chicago day (`dayBounds(event_date)`), not
     today's: drinks, media, chat messages, reactions and the roster, with the same filters as
     `loadFeed`.
   - `closedAt` for a past night is the run home's arrival from the stored legs (`crawlEnd`), the same
     instant the event day computed.
   - Mute cut-offs, rider filtering and Golden Spikes use the event date and that `closedAt`.
   - The live day stays untouched: `liveDay.closedAt`, `liveDay.feed` and its today window
     (`window()`), chat, Tab, Bulletins and Spike celebrations keep reading **today** only, and
     `liveDay.here` stays null off the day. The replay is a separate read of the night with its own
     state: its own scope keyed on the event date (not today), its own loading / error / ready
     states, its own rows. `ClosingReel.svelte` today reads readiness, media and errors straight
     from `liveDay`; it takes its source from whichever applies (the event day's live path, unchanged,
     or the replay).
   - The replay's read is all or nothing: the roster is part of it. If any request fails (the roster
     alone included), the reel shows the error with Try again, never an endless "Putting the night
     together…". The live path's own roster handling is not changed.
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
- Which e2e/clock tests cover the replay. At least: a clock test that sets the clock to the day after a
  crawl and sees the reel's slides; a replay where only the roster read fails, then Try again
  succeeds; a rename and a role change made after the night, showing in the replay as described in 5.
- Rename tests at least: Conductor renames someone (log row, taken name refused, role and name in
  one save); Conductor renames themselves on the Manifest, then opens and saves Your Ticket without
  undoing it; rehearsal sign-in with the new name reaches the same person.
