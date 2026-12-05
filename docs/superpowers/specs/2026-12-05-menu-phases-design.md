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
   - **Who builds it: the SvelteKit server**, from the database (`adminPb()`), with the same pure code
     the phones use today (spikes, mutes, rider filter, `stopWindows`, `buildReel`'s ordering). A
     phone never sends slides.
   - **When — the server seals on its own, at Closing Time.** A server-side watcher (started once
     in `hooks.server.ts`, ticking every ~30 s on the event clock, `ClockContext.eventNow`, so the
     staging clock works) seals the current route's night as soon as sealing is permitted. Phones can
     also ask (`POST /api/closing/seal`, signed-in user checked with
     `requireUser(request, { fresh: true })` like `/api/plan/commit`), which only makes the same seal
     happen sooner; the request carries no data. So the record captures the night at Closing Time,
     not whenever someone next opens the app. Only if the server was down at Closing Time does the
     seal happen later, from the database as it is then: accepted, and logged to `event_log`.
   - **"Closing Time has passed", defined once** (shared by the watcher, the endpoint and the phone's
     `liveDay.closedAt`):
     - *Closing instant* (goal 6): the run home's arrival from the stored legs (`closingLeg`,
       `crawlEnd`); when the crew missed the last train home, that last train's arrival at the home
       station. Every route with stops has one, so every night gets a snapshot.
     - *On the event day*: sealing is permitted under exactly today's `closedAt` rule
       (`currentStop` with the event-day anchor gate, `source === 'after'`, including its
       stale-legs/`closingFresh` protection), extended to the missed-last-train case of goal 6.
     - *After the event date*: permitted when the event clock is past the closing instant (this also
       covers an arrival after Chicago midnight).
   - **One build, no second guesses:** once a build starts it reads its inputs once and its result
     is the record. Changes that land while it runs are not chased (no fingerprint, no rebuild). It
     runs under the clock's event-write lease (`withEventWrite`) so a clock seek cannot land
     mid-seal; the key's run id and event date come from the same `ClockContext` sample.
   - **What it holds:** a `closing_snapshots` record, unique on (route, event date, `run_id`; empty
     outside simulation, else `ClockContext.runId`):
     - `slides`: JSON in a **persisted slide contract** defined for this (not the client's current
       `Slide`): every value read from the database (names, captions, message bodies, stop names and
       stations, counts, times, Golden Spike winners) frozen as text at seal time; the app's own
       fixed wording (Golden Spike and drink names, slide headings) stays in `labels.ts`; images referenced by the snapshot's own file
       names, never by `media` or `places` ids. `buildReel` loses its `$lib/pb` dependency (venue
       photo references are passed in) so the server can run it; a converter turns its output into
       the persisted form.
     - `images`: a multi-file field with a copy of every picture the slides show, at the size the
       reel shows them: the crew photos at PocketBase's `1200x0` thumb, venue photos at `400x300`.
       Bounded by the reel itself (at most 2 crew photos and 1 venue photo per stop); per-file cap
       5 MB, and a picture over it is left out.
     - Video media stays out (as `buildReel` already does).
   - **A picture that cannot be fetched** (deleted between the read and the download, a missing
     file): a transient error (network, 5xx) fails the seal and the next tick retries; a permanent
     one (404) drops that photo slide, or shows the stop without its venue photo, exactly as playback
     does today, and the seal goes on. The saved record is always complete in itself.
   - **Once only:** the unique key makes a second seal (watcher and phone at once, a retry) lose the
     create, then fetch and return the winner. A failure mid-build saves nothing.
   - **Who can read it:** any signed-in person who is not put off; only the server writes. The image
     field is **protected**, so pictures are served only with a PocketBase file token
     (`pb.files.getToken()`), thumbnails included. A URL carries a short-lived token (about 2 min),
     so a shared link stops working soon after; without a token, nothing loads.
   - **Playing it:** `/live/closing` fetches the snapshot for the current route (asking for a seal
     if there is none yet) and plays the stored slides and images. Loading, "not yet", error with
     Try again, and ready are explicit states.
   - **Auto-open on the night:** the layout's live-day poller, which today calls `checkClosing`,
     instead fetches the snapshot once `liveDay.closedAt` is set, retrying on its 30 s tick until it
     has one; a response for another route, date or run is discarded. Live's auto-open keeps its
     rules (`shouldAutoOpen`, `eventfulReel`, the per-phone "shown" marker) but reads "ready" and
     "eventful" from that snapshot; the marker is keyed by route, event date and run.
   - The phone no longer builds the reel: `liveDay.closingReel()`, `reelReady`, `checkClosing`, the
     qualifying-read bookkeeping and whatever only they used go.
   - **The days after:** the menu's Closing Time item opens the same page and the same record. No
     auto-open on later days; Live off the day still says See you, and the live day's today-only
     reads (feed, chat, Tab, Bulletins, Spike celebrations; `liveDay.here` null off the day) are not
     touched.

6. **The night always ends.** The end of the route is either the crew reaching the home station
   (Board at) or the trains stopping for the night: the last train home reaching the home station.
   - Today the planner (`lib/metra/plan.ts`, the run-home branch) makes the closing leg
     `impossible` when no train gets the crew home before midnight (none left, or only ones landing
     at or after midnight, `reason: 'after_midnight'`), and then `crawlEnd` returns no end,
     `currentStop` never reaches `after`, and Closing Time never comes.
   - New: when the closing leg is impossible, the planner also records **the night's last train
     home**: the latest arrival before midnight at the home station among the trains (with the same
     transfers `planLeg` allows) leaving the last stop's station that service day. It is stored on the
     closing leg as a new optional field (proposed `last_home_at`, ISO, migration on `legs`), written
     only by `computeLegs`' output so preview, commit and recompute agree. The leg stays
     `impossible`: the planner and its Save gate still say the crew has no way home.
   - `crawlEnd` (and so `closedAt`, `currentStop`'s `after` and the server's seal rule) uses
     `last_home_at` as the end when the closing leg is
     impossible. Builder: audit every reader of `closingLeg`/`crawlEnd`/`no_run_home` and keep
     "impossible" meaning "no ride home" everywhere it is shown to people (the planner's Finish
     stat, `routeFinish`, stays unknown).
   - No train at all that day from that station (no service): the end is the crew's arrival at the
     last stop's station (the leg's existing `arrive_at`), so the night still closes. *(My call.)*
   - Legacy routes without a closing leg keep `crawlEnd`'s existing fallback (last stop's departure,
     else arrival).
   - On the event day an anchor correction recomputes the closing leg as today; `last_home_at`
     follows the recompute.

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

- Where the shared "has Closing Time passed" function lives; field names of the persisted slide
  contract.
- Icon for the edit button (existing `icons.ts` set, or add a pencil path).
- Window title and label wording (in `labels.ts`).
- End-of-night tests at least: a closing leg made impossible by a late last stop gets `last_home_at`
  = the last train's arrival before midnight; Live reaches Closing Time then and the snapshot seals;
  no service that day falls back to the station arrival; preview, commit and recompute agree.
- Snapshot tests at least: refused before Closing Time, sealed after (event day, and later day
  including an arrival after midnight); the watcher seals with no phone asking; watcher and phone at
  once give one record and both get it; a photo deleted, a person renamed or put off after the seal
  leaves the replay unchanged; a last-stop correction with its recompute pending does not seal early;
  a 404 picture drops its slide, a 5xx retries; images
  unreadable signed out and for a put-off person; auto-open on Live without visiting the reel page,
  including a failed first fetch; a clock test that sets the clock to the day after a crawl and plays
  the reel from the menu; the reel's error state with Try again.
- Rename tests at least: Conductor renames someone (log row, taken name refused, role and name in
  one save); Conductor renames themselves on the Manifest, then opens and saves Your Ticket without
  undoing it.
