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
5. **Closing Time is a sealed snapshot.** When the train home arrives, the server saves the night as
   a fixed record, and everyone plays that record: on the night and on every day after. Nothing in it
   changes afterwards: later renames, role changes, deleted photos or recomputed legs do not touch it.
   - **Who builds it: the SvelteKit server**, from the database, with the same code the phones use
     today (`buildReel`, `stopWindows`, spikes, mutes, rider filter). A phone can only ask for the
     night to be sealed (`POST /api/closing/seal`, signed-in user, same auth check as
     `/api/plan/commit`); it never sends slides. The server reads with `adminPb()`.
   - **When:** the server seals only once Closing Time has passed on its own event clock (the
     `ClockContext` `eventNow`, so a staging clock works), computing Closing Time the same way the
     client's `liveDay.closedAt` does (run-home arrival from the stored legs, `crawlEnd`, with the
     event-day anchor gate). One shared function decides it for both. Before then the endpoint
     answers "not yet". Any phone that reaches Closing Time asks; if none does, the first request
     afterwards (the menu item or Live on a later day) seals it, from the database as it is then.
   - **What it holds:** a `closing_snapshots` record keyed by route, event date and simulation run
     (unique; `run_id` empty outside simulation): the slides as JSON with every name, caption, message
     body, count and Golden Spike resolved to text at seal time, plus **copies of every picture the
     slides show** in a multi-file field: the crew's photos (the original image files) and each stop's
     venue photo. Slides reference the snapshot's own files, never `media` or `places` records.
     Video media is left out of photo slides (the reel cannot show them today either).
   - **Once only:** the unique key makes a second seal (two phones at once, a retry) return the
     existing record. A failure mid-build saves nothing; the next ask tries again.
   - **Who can read it:** any signed-in person who is not put off (same as reading the night's
     media); only the server writes. Its files follow the `media` collection's file protection.
   - **Playing it:** `/live/closing` fetches the snapshot for the current route (sealing it on the
     way if needed) and plays the stored slides and images. Loading, "not yet", error with Try again,
     and ready are explicit states. The phone no longer builds the reel: `liveDay.closingReel()`,
     `reelReady`, `checkClosing` and their qualifying-read bookkeeping go, along with whatever only
     they used. Auto-open on the night keeps its rules (`shouldAutoOpen`, `eventfulReel`, the
     per-phone "shown" marker) but reads "ready" and "eventful" from the snapshot.
   - **The days after:** the menu's Closing Time item opens the same page and the same record. No
     auto-open on later days; Live off the day still says See you, and the live day's today-only
     reads (feed, chat, Tab, Bulletins, Spike celebrations; `liveDay.here` null off the day) are not
     touched.
   - "After the event date" is decided on the event clock, like everything else.

## Non-goals

- No Hall of Fame (per-stop drinks, stop likes); the M5 roadmap item stays.
- No change to the tab bar, the home screen, or Live's off-day "See you".
- No new email editing; email stays the primary key.
- No replay of nights other than the current route's.
- Rehearsal sign-in by name (`/api/crawl/login`, SIM=1 stack only) stays; removing it is a separate
  branch.

## Constraints

- User-visible strings only in `web/src/lib/labels.ts`; README UI glossary updated (Crew Board row,
  Role window → edit window on the Manifest only, Closing Time replay).
- Times UTC in data; Chicago rendering through `$lib/time.ts`.
- Tests first; the full gate from `CLAUDE.md` green at the end. `layoutSweep.spec.ts` gets a line for
  the Manifest edit window and for the Closing Time replay page state.
- Hooks change = production deploy when merged (`pb_hooks` is bind-mounted).

## Approaches considered

- **Closing Time after the day**
  - **Picked: replay the night** (vs. a menu item that opens Live's See you, which would mislead).
  - Rebuilding the replay from the current database was rejected by the user: the night must be a
    fixed record.
- **Who seals the snapshot**
  - **A (picked): the server**, from the database: trustworthy, and it retires the phone's
    qualifying-read logic.
  - B: the first phone uploads its slides: the server would trust any signed-in phone's numbers, and
    a dropped upload leaves half a record.
  - C: the Conductor's phone seals: depends on that one phone being online at Closing Time.
- **Rename transport**: extend the existing role endpoint (picked: one window, one save, one
  transaction) vs. a separate `/name` endpoint (two calls that can half-succeed).
- **Role editor**: dropdown with the selected hint (picked, the user's ask) vs. the current radios.

## Left to the builder

- Where the shared "has Closing Time passed" function lives, and the snapshot's exact JSON shape.
- Image sizes: originals or a capped size for the copies, as long as the reel looks as it does now.
- Icon for the edit button (existing `icons.ts` set, or add a pencil path).
- Window title and label wording (in `labels.ts`).
- Snapshot tests at least: the server refuses to seal before Closing Time and seals after; two seals
  give one record; a photo deleted, a person renamed or put off after the seal leaves the replay
  unchanged; a clock test that sets the clock to the day after a crawl and plays the reel from the
  menu; the reel's error state with Try again when the snapshot cannot be read.
- Rename tests at least: Conductor renames someone (log row, taken name refused, role and name in
  one save); Conductor renames themselves on the Manifest, then opens and saves Your Ticket without
  undoing it.
