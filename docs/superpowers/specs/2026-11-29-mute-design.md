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
- History of repeated mutes. Only the latest mute is kept (`muted_at`); a second mute moves the line
  and the forfeit point to the second mute, and the first line disappears. Accepted for one night.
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

**A. Two fields on the user; the forfeit and the chat line are derived (chosen).** `users.muted` and
`users.muted_at`. Each phone drops a muted-at-some-point person's rows from before `muted_at` out of the
aggregates, and works out the chat line by comparing spike holders just before the mute with and
without that person. Fits "derived, never stored"; the chat line can never disagree with the spikes
because both come from the same function. Costs: only the latest mute is remembered; phones need the
roster first (already true for Trainspotters).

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

- `users.muted`: bool, default false.
- `users.muted_at`: date, empty until the first mute. Set to **event time** (`clock.eventNow`) on every
  mute; left unchanged on unmute.
- `users.updateRule` gains `@request.body.muted:isset = false && @request.body.muted_at:isset = false`.
- The `onRecordUpdateRequest` users hook (`access.pb.js`) adds `muted` and `muted_at` to the fields
  copied from the fresh read when the request does not name them.
- `access_log.event` gains `muted` and `unmuted`.
- Down migration removes the fields and values and restores the rule.

### Server

- **`POST /api/crawl/users/{id}/mute`**, body `{ muted: boolean }`, in `access.js` beside `setRole`, with
  the same guards: Conductor only, never self, never the Conductor, 404 for an unknown id. Inside a
  transaction on a fresh read: if `muted` is unchanged, no write; otherwise set `muted`, and on mute set
  `muted_at = eventNow`. Logs `muted` / `unmuted` to the access log. Returns `{ muted, muted_at }`.
  Muting a put-off person is allowed and harmless (they cannot sign in anyway); the window does not
  offer it.
- **One refusal hook**: `onRecordCreateRequest` for `chat_messages`, `media`, `reactions`, `comments`,
  `votes`, `approval_votes`, `stop_photos`, plus `onRecordUpdateRequest` for `comments`, `votes`,
  `approval_votes`: if the auth is a `users` record with `muted = true`, `throw new BadRequestError('muted')`.
  `e.auth` is loaded from the database on every request, so this holds the moment the mute commits.
  Superusers are not affected. Deletes stay allowed (a muted person can remove their own message or undo
  a drink).
- The drink transaction in `live.pb.js` (`onRecordCreate` for media) re-reads the owner's role inside the
  transaction; it also refuses when the fresh owner is muted, for the same race reason.
- `/api/crawl/me` already returns the whole record, so `muted` rides along for the person's own phone.

### The forfeit (client, `web/src/lib/roles.ts` + callers)

- The roster read adds `muted,muted_at` to its `fields`.
- `riderFilter(roster)` becomes a **row** filter: a row counts if its author is a rider (as today) **and**
  not `(author has muted_at on today's Chicago date && row time < muted_at)`. Row time is `at`, falling
  back to `created`, matching how `spikes()` already places rows. `ridersOnly` filters by that row
  predicate. Both callers (`liveDay.riderFeed` and the Crew Board page) change with it, so spikes,
  milestones, the reel, the Tab crew count and the Board ranking all forfeit the same rows.
- The same-day gate: a `muted_at` on another Chicago day forfeits nothing today. A past day's mute
  predates every row of today anyway; this also stops a rehearsal's moved clock (a `muted_at` set in a
  simulated evening) from erasing a real day's rows. While the person stays muted they cannot post, so
  nothing after `muted_at` exists until they are unmuted.
- Their personal Tab counters stay as they are (they are theirs, not an aggregate). *(Builder's call
  if a counter turns out to read the filtered feed; prefer leaving the person's own view unfiltered.)*

### The chat line and the passed spikes (client, new pure function beside `spikes.ts`)

`mutePasses(input, roster)` returns, for each roster user whose `muted_at` falls on today and before
Closing Time:

1. `before` = spikes over the rows with time `< muted_at`, with every **other** mute applied as usual
   but this person's not.
2. `after` = the same rows with this person's forfeit applied too.
3. For each spike the person held in `before`:
   - **Pathfinder (per drink kind)**: passes to whoever holds that kind's Pathfinder in `after`, or
     "open again" if nobody else had one.
   - **Held spikes (Big Boy, Whistle Stop, Railfan)**: passes to the holder in `after`, or "open again".
   - **Triple Header, Full Consist**: personal achievements, not passed; listed as lost only if the
     builder finds the line reads better that way (default: not listed).
   - **Caboose** is only decided at Closing Time, so a mute before it simply means they are not counted.

The result is **stable**: it is computed at the cutoff `muted_at`, so later drinks do not rewrite it
(a later deleted drink can, exactly as it can rewrite any spike today).

From it:
- **`muteEntries()`** gives one `ChatEntry` per mute at `at = muted_at`, `kind: 'mute'`, author the same
  as spike lines, `target: null` (no Cheers on it), merged into Crew chat with the spike entries.
  Body built from `labels.ts` copy, e.g. `🔇 {name} was muted by the Conductor` then
  ` · {Spike} ({drink}) passes to {holder}` or ` · {Spike} is open again`.
- **Passed spikes join the celebration.** Each pass yields a `SpikeEvent` for the new holder with
  `at = muted_at` and a stable id (`spike:passed:{mutedUser}:{muted_at}:{kind}:{detail}`), added to
  `liveDay.celebrationSpikes` only (not to chat, which already shows the holder's own original line).
  Since `muted_at` is now, the 10-minute window lets the card show at once. The card copy is the usual
  one.
- The Crew Board's laurels read `spikeTally` over the filtered rows, so they move by themselves.

### The muted person's phone

- `isMuted(me)`: the roster entry for the signed-in user if the roster has one, else `$auth.user.muted`.
  The roster updates by realtime, so the phone changes within a feed round without a reopen.
- **Crew chat**: the compose box is replaced by a note: "The Conductor muted you. You can still follow
  along." (copy in `labels.ts`).
- **Tab**: the 🍻 button is disabled with the same pattern as Trainspotters (`noTab` returns true when
  muted, with its own hint "Muted: no Tab for now").
- **Cheers**, **photo capture**, **planner comments**, **Highball / approval votes**, **stop photos**:
  disabled. The builder locates every write control; the server refusal is the backstop.
- A refused write that slipped through (stale phone) shows the muted copy: `proof.ts`'s code mapping
  and the other error paths map `'muted'` to it.

### The Conductor's side

- **Role window** gains a **Mute** checkbox under the three roles, hint "Can read along; no posts, no
  Tab, loses their Golden Spikes". Saving sends the role change and/or the mute change (two endpoints;
  each only when changed). Hidden when the chosen role is Put off.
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
- **Mute twice**: second mute moves `muted_at`; the first line disappears; forfeit is from the second
  point, which covers the first.
- **Mute, unmute, earn a spike, mute again**: the second forfeit takes the new spike; the earlier passes
  are no longer announced (only the latest line exists) but stay passed, because the forfeit point is
  later still.
- **Mute after Closing Time**: no line (the night is over); the reel already built keeps its snapshot.
- **Roster not loaded yet**: unknown ids count as riders (as today) and no mute line is shown; nothing
  is celebrated before the first roster read (`celebrationSpikes` gate, as today).
- **Trainspotter muted**: they held no spikes; the line just says they were muted.
- **Rehearsal / practice day**: `muted_at` is on the event clock; the same-day gate keeps a practice
  mute from touching the real day.

## Testing

- Unit (`web/src/lib/live/*.test.ts`, `roles.test.ts`): the row filter (before/after `muted_at`, other
  day, unknown user); `mutePasses` for Pathfinder per kind, each held spike, open again, two mutes, a
  Trainspotter, after Closing Time; `muteEntries` body copy; passed events' ids and `at`.
- Hooks (`scripts/test-hooks.sh`): the endpoint's guards (non-Conductor, self, Conductor, unknown id,
  unchanged), `muted_at` on event time under a moved clock; each refused create/update returns
  `muted`; deletes, Got it and check-ins still allowed; self-update of `muted`/`muted_at` refused; a stale
  user save does not unmute; the drink transaction refuses a freshly muted owner.
- e2e: the Conductor mutes a rider from the Crew Board; the mute line with a passed Pathfinder appears
  in chat on another phone; the new holder sees the card; the muted phone shows the note and a disabled
  Tab without reopening; unmute restores the compose box. One `layoutSweep.spec.ts` line for the muted
  chat state.

## Left to the builder

- Exact component edits for each write control, and whether `noTab` grows a parameter or a sibling
  `isMuted`.
- Whether `mutePasses` lives in `spikes.ts` or its own file.
- The confirm wording and exact copy, within the meaning above.
