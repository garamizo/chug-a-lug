# Mute: silence someone during Live without putting them off

Status: design, 2026-11-29. Branch `feat/mute`.

## Intent

On the day, the Conductor may need to stop one person from adding to the night (flooding Crew chat,
posting photos that should not be in the album, padding their drink count) without throwing them off
the train. **Put off** already exists and is the hard stop: it rotates the token key, so their session
dies on the next request (`pocketbase/pb_hooks/access.js` `setRole`). Mute is the gentle tool: the
person keeps following along (board, Bulletins, chat, route) but cannot post anything, and the prizes
they held go to the next in line.

Mute is a **flag beside the role**, not a fourth role. A Crew member or a Trainspotter can be muted;
their role does not change, and unmuting leaves the role as it was.

## Goals

- The Conductor mutes or unmutes anyone except themselves from the existing role window.
- A muted person can read everything and can still tap "Got it" on a Bulletin, check in and share
  their position. They cannot: send chat messages, post photos (plain or Tab proof, so no drinks),
  Cheers, write or edit planner comments, cast or change Highball / approval votes, add stop photos.
- The server refuses those writes on its own; the phone also greys out the controls and says why.
- **Forfeit at the moment of muting.** Every Golden Spike the person holds passes to the next in line
  at once (e.g. Pathfinder for beer goes to the second person who had a beer; Big Boy goes to whoever
  is next by count). Nothing they did before the mute counts again: on unmute they start from zero and
  can win anything still open, but never take back what passed.
- **One chat line at the moment of muting**, in Crew chat only, naming the person and each spike that
  passed and to whom. Example:
  `🔇 Uncle Joe was muted by the Conductor · Pathfinder (beer) passes to Ana · Big Boy passes to Sam`.
  With no spikes held, the line just says they were muted.
- The new holder of a passed spike gets the usual winner's card right away.

## Non-goals

- Hiding or deleting what the person already posted. Their messages and photos stay in chat and the
  album; the Conductor can already delete a photo (`media.deleteRule` is admin-only).
- An announcement on unmute. Unmuting is quiet; the mute line stays in chat history.
- Undoing a drink from a muted phone. The Tab is closed to them (Trainspotter pattern), so Undo Last is
  out of reach; the server still allows deletes, but nothing on the phone offers one.
- Muting the Conductor, or anyone muting themselves.
- Centralizing Golden Spikes on the server (discussed and declined; see Approaches).

## Anti-goals

- Losing anyone's posts or drinks rows.
- A mute that silently reverts (self-unmute through the records API, a stale save writing the old
  value back).
- Phones disagreeing about who holds a spike after a mute, beyond the usual few seconds of a stale feed.
- Naming the muted person anywhere beyond that one chat line (no Bulletin, no Board mark).

## How it works today (the parts this touches)

- **Golden Spikes are derived, never stored** (`docs/superpowers/specs/2026-11-16-golden-spikes-design.md`
  §Approaches; `web/src/lib/live/spikes.ts`). Every phone runs `spikes()` over the same server-stamped
  rows in a canonical order. `spikeTally()` gives who holds what.
- **Trainspotters are already filtered out of every aggregate** by `riderFilter(roster)` /
  `ridersOnly(rows, isRider)` in `web/src/lib/roles.ts`, used in `liveDay.riderFeed`
  (`web/src/lib/live/day.svelte.ts:45`, feeding spikes, milestones, the Closing Time reel and the Tab's
  crew count) and separately on the Crew Board (`web/src/routes/(app)/crew/+page.svelte:30-36`).
- **The roster** (`id,name,role,is_admin`) is read with every feed load
  (`day.svelte.ts` `loadFeed`), and a realtime subscription on `users` reloads it, so a change to any
  user reaches every open phone within a feed round.
- **Spike chat lines** come from `spikeEntries()` (`web/src/lib/live/chat.ts:30`), merged into Crew chat
  with the other computed entries.
- **The winner's card** (`web/src/lib/live/celebrate.ts`) only shows spike events whose `at` is within
  `CELEBRATION_WINDOW_MS` (10 min) of the live clock, once per device.
- **Event time.** Rows' `at` is stamped by the server's shared clock (`clock.js` `eventNow`), which a
  rehearsal moves. Anything compared with `at` must be on the same clock.
- **Users self-update** is restricted by `users.updateRule` (no `role`, `is_admin`, `email`, …) and by
  the `onRecordUpdateRequest` hook in `access.pb.js`, which copies unnamed protected fields from a fresh
  read so a stale save cannot write them back.
- **Role window** `web/src/lib/components/RoleWindow.svelte`, opened from the Crew Board and the Manifest,
  posts to `POST /api/crawl/users/{id}/role` (Conductor only, never self, never the Conductor).
- **Trainspotter drink refusal** is the precedent for a server refusal with a code:
  `throw new BadRequestError('trainspotter')` in `live.pb.js`, mapped to copy in `web/src/lib/live/proof.ts`.

## Approaches

**A. Fields on the user; the forfeit and the chat line are derived (chosen).** `users.muted` and
`users.mutes` (the list of mute times; first drafted as a single `muted_at`, widened after review so
every mute line replays exactly). Each phone drops a person's rows from before their latest mute out
of the aggregates, and works out each chat line by comparing spike holders just before that mute with
and without it. Fits "derived, never stored"; the chat line can never disagree with the spikes because
both come from the same function. Cost: phones need the roster first (already true for Trainspotters).

**B. A `mutes` collection plus a server-written chat line.** Keeps every mute. Chat messages today are
always authored by a person, so a system line needs a new message kind, the reel and Whistle Stop must
learn to skip it, and its stored "passes to" text goes stale when a drink is later deleted. Rejected:
more code and a second source of truth.

**C. Centralize spikes on the server** (the SvelteKit server runs `spikes.ts` and phones read the
answer). One authority, but loses offline spike updates and reverses the Golden Spikes decision.
Declined by the user for this work.

Also dropped: mute as a fourth role (the user wants the role kept), and deleting the person's rows on
mute (loses data).

## Design

### Data (one migration)

- `users.muted`: bool, default false. Role changes never touch it: a muted person put off and let back
  on is still muted.
- `users.mutes`: JSON array, empty by default. Every mute appends `{ at, created }`: `at` is **event
  time** (`clock.eventNow`, the clock rows' `at` uses), `created` is wall time with milliseconds. Unmute
  appends nothing. Keeping every mute (not just the latest) lets each mute line be replayed exactly,
  however many mutes happen, so no line ever disappears or changes.
- **Ordering a row against a mute** uses the pair `(at, created)` on both sides, compared in that order:
  a row is *before* a mute if its `at` is earlier, or equal with an earlier `created`. The tie-break
  matters when a rehearsal pauses the clock (rate 0), where a drink and the mute after it share one `at`.
  Row `at` falls back to `created` exactly as `spikes()` already places rows.
- `users.updateRule` gains `@request.body.muted:isset = false && @request.body.mutes:isset = false`.
- The `onRecordUpdateRequest` users hook (`access.pb.js`) adds `muted` and `mutes` to the fields
  copied from the fresh read when the request does not name them.
- `access_log.event` gains `muted` and `unmuted`.
- Down migration removes the fields and values and restores the rule.

### Server

- **One endpoint for the role window.** `POST /api/crawl/users/{id}/role` (`access.js` `setRole`) takes
  `{ role?, muted? }` (at least one) and applies both in its existing transaction on the fresh read,
  with its existing guards (Conductor only, never self, never the Conductor, 404). On a mute it sets
  `muted` and appends to `mutes`; on unmute it clears `muted`. Each change logs its own access-log row
  (`role_changed`/`put_off`/`let_back_on`, `muted`/`unmuted`). Returns `{ role, muted }`. One request,
  so a Save never half-applies.
  - Changing someone to Trainspotter in the same Save as muting them removes their rows from the
    aggregates through the role (as any role change does today), so the mute line names no passes.
    That matches today's role-change behaviour and is accepted.
- **One refusal hook**: `onRecordCreateRequest` for `chat_messages`, `media`, `reactions`, `comments`,
  `votes`, `approval_votes`, `stop_photos`, plus `onRecordUpdateRequest` for `comments`, `votes`,
  `approval_votes`: if the auth is a `users` record with `muted = true`, `throw new BadRequestError('muted')`.
  `e.auth` is loaded from the database when the request starts. **A request already admitted when the
  mute commits may finish**: the window is milliseconds, the row's `at` is before the mute so the
  forfeit discounts it anyway, and the only visible effect is one more message or photo in chat.
  For **chat messages and photos**, the rows spikes count, a save-time re-read of the author closes
  that window too (added after plan review: under a paused rehearsal clock such a row would share the
  mute's `at` and escape the forfeit). Superusers are not affected. Deletes stay allowed.
- `ensureConductor` clears `muted` when it promotes or repairs the Conductor, so a muted rider made
  Conductor through `CONDUCTOR_EMAIL` is never stuck muted.
- The drink transaction in `live.pb.js` (`onRecordCreate` for media) already re-reads the owner's role
  inside the transaction; it also refuses a fresh owner who is muted, since that re-read is already there.
- **Planner writes are blocked too** (user's decision, 2026-11-29: "can't post anything" means
  anything). The refusal hook also covers `onRecordCreateRequest` and `onRecordUpdateRequest` for
  `itineraries` and `stops`, which closes the draft-rename note (`planning.pb.js` writes it inside the
  itinerary update the hook already refuses). `POST /api/crawl/clone` (`clone.pb.js`) refuses a muted
  caller up front with the same `muted` code. Deleting their own draft or stop stays allowed.
- **The SvelteKit server's write route** `POST /api/places/attach` (it spends the Google Places budget
  and writes as a superuser, so a PocketBase hook never sees the caller) calls
  `requireUser(request, { fresh: true })` and answers 403 `muted` for a muted user. The fresh read skips
  `requireUser`'s one-minute cache, so a mute is not dodged for a minute. Read-only routes (places
  search, nearby, photos, plan preview, title check) stay open. `POST /api/plan/commit` is
  Conductor-only and the Conductor cannot be muted.
- `/api/crawl/me` already returns the whole record, so `muted` rides along for the person's own phone.

### The forfeit (client, `web/src/lib/roles.ts` + callers)

- The roster read adds `muted,mutes` to its `fields`.
- A person's **counting mutes** for a day are the entries of `mutes` whose `at` is on that Chicago date
  and, once Closing Time is known, before `closedAt`. A mute on another day forfeits nothing (a past
  day's mute predates every row of today anyway, and a rehearsal's moved clock cannot reach into a real
  day). **A mute after Closing Time silences but forfeits nothing**: the night's results, the Board and
  any reel built later stay as they were at Closing Time.
- `riderFilter(roster, { date, closedAt })` becomes a **row** filter: a row counts if its author is a
  rider (as today) **and** the row is not before the author's latest counting mute (ordering above).
  `ridersOnly` filters by that row predicate. Both callers (`liveDay.riderFeed` and the Crew Board page)
  pass the day and Closing Time, so spikes, milestones, the reel, the Tab crew count and the Board
  ranking all forfeit the same rows. While the person stays muted they cannot post, so nothing after
  the mute exists until they are unmuted.
- Their personal Tab counters stay as they are (they are theirs, not an aggregate). *(Builder's call
  if a counter turns out to read the filtered feed; prefer leaving the person's own view unfiltered.)*

### The chat line and the passed spikes (client, new pure function beside `spikes.ts`)

`mutePasses(input, roster)` returns one result per counting mute `M` (person `P`, all days' rules
above), each replayed **as the crew saw it at that moment**:

1. `rows` = the riders' rows before `M`.
2. `before` = spikes over `rows`, with each person's latest counting mute **earlier than `M`** applied
   (P's own earlier mutes included, so a second mute never re-announces what the first already passed).
   Mutes later than `M`, anyone's, are ignored, so a later mute never rewrites an earlier line.
3. `after` = the same, with `M` applied too.
4. For each spike P held in `before`:
3. For each spike the person held in `before`:
   - **Pathfinder (per drink kind)**: passes to whoever holds that kind's Pathfinder in `after`, or
     "open again" if nobody else had one.
   - **Held spikes (Big Boy, Whistle Stop, Railfan)**: passes to the holder in `after`, or "open again".
   - **Triple Header, Full Consist**: personal achievements, not passed; listed as lost only if the
     builder finds the line reads better that way (default: not listed).
   - **Caboose** is only decided at Closing Time, so a mute before it simply means they are not counted.

The result is **stable**: it is computed from rows and mutes before `M` only, so later drinks and later
mutes never rewrite it (a deleted earlier drink can, exactly as it can rewrite any spike today).

From it:
- **`muteEntries()`** gives one `ChatEntry` per counting mute at the mute's `at` (and `created` for
  ordering), `kind: 'mute'`, author the same
  as spike lines, `target: null` (no Cheers on it), merged into Crew chat with the spike entries.
  Body built from `labels.ts` copy, e.g. `🔇 {name} was muted by the Conductor` then
  ` · {Spike} ({drink}) passes to {holder}` or ` · {Spike} is open again`.
- **Passed spikes join the celebration.** Each pass yields a `SpikeEvent` for the new holder at the
  mute's `at`, with a stable id (`spike:passed:{P}:{M.at}:{M.created}:{kind}:{detail}`), added to
  `liveDay.celebrationSpikes` only (not to chat, which already shows the holder's own original line).
  The mute is now, so the 10-minute window lets the card show at once. The card copy is the usual one.
  **No second card**: when building `celebrationSpikes`, the ordinary event that a pass stands for (same
  kind, same detail, same new holder, the one `after` produced) is dropped, so a recent original never
  plays alongside its pass. Tested on the combined celebration input.
- The Crew Board's laurels read `spikeTally` over the filtered rows, so they move by themselves.

### The muted person's phone

- `isMuted(me)`: the roster entry for the signed-in user if the roster has one, else `$auth.user.muted`.
  The roster updates by realtime, so the phone changes within a feed round without a reopen.
- **Crew chat**: the compose box is replaced by a note: "The Conductor muted you. You can still follow
  along." (copy in `labels.ts`).
- **Tab**: the 🍻 button is disabled with the same pattern as Trainspotters (`noTab` returns true when
  muted, with its own hint "Muted: no Tab for now").
- **Cheers**, **photo capture**, **planner comments**, **Highball / approval votes**, **stop photos**,
  **route building** (new route, clone, add/move/edit stops, venue attach): disabled. The builder locates every write control; the server refusal is the backstop.
- A refused write that slipped through (stale phone) shows the muted copy: `proof.ts`'s code mapping
  and the other error paths map `'muted'` to it.

### The Conductor's side

- **Role window** gains a **Mute** checkbox under the three roles, hint "Can read along; no posts, no
  Tab, loses their Golden Spikes". Save sends whatever changed in one request (see Server). The checkbox
  is hidden when the chosen role is Put off; the stored flag is left as it is.
- Mute confirms once on turning it on (like Put off): "Mute {name}? Their Golden Spikes pass on and
  don't come back."
- The **Manifest** status line reads e.g. "Crew · Muted"; the people list from `/api/crawl/manifest`
  adds `muted`. The access log shows `muted` / `unmuted` rows.
- The Crew Board shows nothing extra for a muted person (anti-goal: no second naming).

### Strings and docs

- All new copy in `web/src/lib/labels.ts`.
- README UI glossary: **Muted**, **Mute line**.
- `docs/FEATURES.md`: a Mute paragraph beside the roles.

## Edge cases

- **Mute while their drink upload is in flight**: the request hook or the transaction re-read refuses
  it; the phone shows the muted copy. No half-written drink.
- **Mute twice**: both lines stay. The second line names only what P won after being unmuted.
- **Mute A, then later mute B, who inherited from A**: A's line still names B; B's line passes it on
  to the next person.
- **Mute after Closing Time**: no line and no forfeit; the person is silenced, the results stand.
- **Paused rehearsal clock**: a drink, then the mute, then (after unmute) another drink can share one
  `at`; `created` orders them, so the first is forfeited and the last counts.
- **Mute in flight with a post**: the post may land (see Server); it is forfeited by its `at`.
- **Roster not loaded yet**: unknown ids count as riders (as today) and no mute line is shown; nothing
  is celebrated before the first roster read (`celebrationSpikes` gate, as today).
- **Trainspotter muted**: they held no spikes; the line just says they were muted.
- **Rehearsal / practice day**: a mute's `at` is on the event clock; the same-day gate keeps a practice
  mute from touching the real day.

## Testing

- Unit (`web/tests/unit/`): the row filter (before/after a mute, the `(at, created)` tie-break under a
  paused clock, other day, after Closing Time, unknown user); `mutePasses` for Pathfinder per kind, each
  held spike, open again, the same person muted twice, two people muted in sequence (A then B who
  inherited), a Trainspotter; `muteEntries` body copy; passed events' ids and `at`; the combined
  celebration input has one card per pass.
- Hooks (`scripts/test-hooks.sh`): the endpoint's guards (non-Conductor, self, Conductor, unknown id,
  unchanged), role and mute in one request, a mute appended on event time under a moved clock, unmute
  appends nothing, a role change leaves `muted` alone; each refused create/update returns
  `muted`; deletes, Got it and check-ins still allowed; self-update of `muted`/`mutes` refused; a stale
  user save does not unmute; the drink transaction refuses a freshly muted owner; itinerary and stop
  create/update, the draft rename and clone refused, their deletes allowed.
- Web unit: `places/attach` answers 403 `muted` for a muted user, even with a cached unmuted session.
- e2e: the Conductor mutes a rider from the Crew Board; the mute line with a passed Pathfinder appears
  in chat on another phone; the new holder sees the card; the muted phone shows the note and a disabled
  Tab without reopening; unmute restores the compose box. One `layoutSweep.spec.ts` line for the muted
  chat state.

## Left to the builder

- Exact component edits for each write control, and whether `noTab` grows a parameter or a sibling
  `isMuted`.
- Whether `mutePasses` lives in `spikes.ts` or its own file.
- The confirm wording and exact copy, within the meaning above.
