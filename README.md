# Chug-a-Lug Choo-Choo

**chugalug.app**: a mobile-first web app for our family's annual Christmas bar crawl on the Chicago Metra.
One screen tells everyone where we are, where we go next, and when we must leave the bar to catch the train.

| Phase | What it is | Status |
|---|---|---|
| **Planning** | Propose routes, vote, pick the favorite | Built |
| **Live** | The day-of screen with the departure banner; idle on any other day | Built |
| **Wrap-up** | Closing Time reel and replay built; album and Hall of Fame still to do | Partly built (M5) |

This document, the code, and our conversations use plain developer terms. The themed rail-and-bar
vocabulary is for the UI only and is defined in the [UI glossary](#ui-glossary).

## Docs

- [docs/FEATURES.md](docs/FEATURES.md): how planning, Live and the Shakedown Run behave,
  and the design decisions behind them.
- [docs/ROADMAP.md](docs/ROADMAP.md): **what is left before Dec 26**, milestones, M5 wrap-up, later ideas.
- [docs/OPERATIONS.md](docs/OPERATIONS.md): deploy, backups, crew access, Cloudflare, recordings, rehearsals.
- [docs/REFERENCES.md](docs/REFERENCES.md): the open-source survey and verified facts behind the design.
- [docs/superpowers/](docs/superpowers/): the design spec and implementation plan for every change.
- [AGENTS.md](AGENTS.md): working rules for this repo (worktrees, test ports, traps).

## Mission

Every Christmas the family rides Metra between suburbs and downtown, hopping bars and restaurants.
The pain points, in priority order:

1. **Missing trains.** Nobody watches the clock, and on a Saturday timetable the next UP-W train may be two hours out.
2. **Not knowing the stop.** Which station, which platform, which direction.
3. **Sharing the plan.** It lives in one person's head or a group chat that scrolls away.
4. **Changing the plan mid-crawl.** A bar is closed or packed and the group splinters.
5. **Planning together beforehand.** Everyone wants a say; nobody wants a spreadsheet.

Success looks like: zero missed trains, everyone sees the same plan at all times, and we end up
with an album and a scoreboard to argue about at dinner.

## Ground rules

- **Event: Saturday, December 26, 2026.** Metra runs its Saturday timetable. About 10 users.
- **Web only, no app stores.** Installable PWA is encouraged, never required.
- **Works on a phone in a loud bar with one bar of signal.** Big buttons, cached plan, degrades gracefully.
- **Public feedback at `/ideas`.** Anyone with the link can read, like and comment on suggestions.
  The page is unlisted and asks search engines to skip it. The Conductor can remove comments.
- **Private planner and event.** Everyone has their own account, keyed by email. Getting in takes the Conductor's
  join link (limited seats, an end date); from then on sign-in is email and password. No shared password.
- **Lines:** UP-W (Ogilvie), MD-W (Union Station, turns at Elgin on weekends), BNSF (Union Station).
  Ogilvie and Union are a 6 min walk apart, so the plan can switch lines downtown.
- **The crawl is settled on the BNSF line** (Aurora to Union Station). The planner shows only that line;
  the schedule still loads all three so a stop on another line in an older draft keeps its train times.
- **Runs on the admin's own computer.** One machine at home holds the database, the media, and the API
  keys, published to the internet through a Cloudflare Tunnel at chugalug.app. No cloud accounts to manage.
- **Simulation is a first-class feature.** The whole live experience must be rehearsable at home with a fake
  clock and a replayed train feed; where the crew is comes from the plan's clock. No GPS.
- **Metra data is proxied through our server** (their license requires it) and displayed with
  "not affiliated with Metra" and a last-updated time.

## Architecture

- **Host**: the admin's home computer, Docker Compose (`pocketbase`, `web`, `cloudflared`), published
  through a Cloudflare Tunnel. chugalug.app is on the HSTS preload list, so HTTPS is mandatory; the
  tunnel provides the certificate and needs no port forwarding. Runtime state (database, GTFS, Places
  budget, recordings) lives in `~/.chug-a-lug` (`CHUG_DATA`), outside every git checkout.
- **Frontend**: SvelteKit PWA (Svelte 5, `@vite-pwa/sveltekit`); the BNSF line is drawn as SVG from the
  GTFS station order.
- **Backend**: PocketBase, a single binary with SQLite, file storage on local disk, and server-sent-event
  realtime. Server logic lives in `pocketbase/pb_hooks/`, schema in `pocketbase/pb_migrations/`.
- **Metra proxy**: SvelteKit server routes using `gtfs-realtime-bindings` and a pure-TypeScript GTFS loader.
  Polls Metra every 30 s, caches, computes "next train from station A to B", and serves recorded replay
  in simulation. The only component that talks to Metra.
- **Auth**: per-person accounts keyed by email. A newcomer follows the Conductor's join link
  (`just invite`) to `/join`, picks a password and confirms the email with a code. Sign-in is email and
  password; a forgotten password is reset by a link emailed through Resend SMTP. The Conductor is the
  account minted from `CONDUCTOR_EMAIL`.
- **Places**: Google Places (server-side, key never leaves the box) for the rated list near each station,
  text search by name, and venue photos fetched once and stored; OpenStreetMap (Overpass) is the
  fallback without a key.
- **Uploads**: PocketBase multipart, images compressed in the browser, videos capped at 90 MB because the
  Cloudflare free tier rejects requests over 100 MB.

The full original design is [docs/superpowers/specs/2026-09-19-chugalug-design.md](docs/superpowers/specs/2026-09-19-chugalug-design.md).

**Data model** (PocketBase collections): `itineraries` (draft or locked), `stops`, `places` and
`place_lookups` (venues and their photos), `legs` (computed: walk, one train, or two trains via a
downtown transfer), `votes`, `approval_votes`, `comments`, `checkins` (unused: no one checks in),
`broadcasts` and `broadcast_acks` (Bulletins), `chat_messages`, `drink_entries` (the Tab), `media`
(Freight), `event_log`, `crawl_settings` (the current route); for crew access `users`, `join_links`,
`signups`, `access_log`; for simulation `simulation_clock` and `action_sequence`. Stations come
straight from GTFS.

## Family feedback

Share `/ideas` directly. Only the Aurora–Chicago round trip is fixed. The suggested stops and
requirements live in `web/src/lib/labels.ts` independently of saved routes. Keep the stable topic IDs
in sync with `pocketbase/pb_hooks/ideas.js`. The public API returns counts and pages of 20 comments.
For a later review, group the private `idea_feedback` records by topic and kind. The app never
promotes these suggestions to an itinerary automatically.

Every page has a menu. Guests can sign in or open Your ticket to set a display name.
The first like, reaction or comment asks for a name if the guest has never chosen one.
Saving continues that action. Cancelling leaves any draft in place. Your ticket saves the
display name in this browser for public feedback only. Signed-in people can switch between
a nickname and their account name. A blue check beside a name marks a signed-in account.
Only people using their account identity can share photos. These are public, separate from
private chat, and the app renders a fresh JPEG without the original filename or embedded location data.

The Boarding Instructions poster invites everyone to shape the draft rules. The start and return times share one vote and discussion. 🍻 votes
for a rule or venue. The speech bubble opens its discussion. Both icons show the count in the
top corner. The route planner uses the same icons for Cheers and Comments on routes and stops.

Rule and venue sheets show Cheers on the left edge and × on the right. The discussion is always visible.
In public discussions, planner comments and Crew Chat, your messages appear on the right.
Other people’s initials appear beside their messages on the left. Press and hold a message, right-click it
or focus it and press Enter to react. Choose 🍻, ❤️, 😂, 👍, 😮, 😢 or 🎉. Pick another to switch
or the same one to undo. Times use Chicago time, with a divider for each date. The Conductor
can hold a public comment to remove it.
Clearing browser data resets the guest identity. These are informal preferences. Rolling limits per minute are 10 comments, 40 likes
and 90 reads per address, with page-wide caps of 60, 240 and 600 respectively. The web server
also limits direct page loads to 90 per address and 600 in total per minute.

The page snaps to Station maps as you scroll past the poster. The direct link `/ideas#maps`
opens a directory of all 26 BNSF stations, independent of any saved itinerary. The default maximum walk is
15 minutes, the minimum rating is 4.0 stars, and all three category icons start selected.
Search by name filters both pins and rows locally. It accepts partial names, ignores accents
and punctuation, and allows one typo per word from four characters or two from eight.
The search stays active across stations. Clear it with the × to keep just the other filters.
On a phone, scroll with one finger and pan or pinch with two. On a computer, drag to pan and use the zoom buttons or Ctrl-scroll to zoom. Changing a filter
preserves the map position. Choosing another station fits its full set of venues.
The yellow arc on each white pin ring shows the rating. It uses a logarithmic scale for
the gap below five stars so small differences near five are easier to see.
The line shows all 26 stations as dots from Aurora to Chicago Union Station.
Drag the gold dot or station name, or tap any stop. Tap the selected name to open the full list.
Aurora and Chicago stay below the line. Changing filters
keeps that station selected even if only its train marker remains. A pin or numbered row opens the
same venue dialog. Closing it preserves an unsent comment for that venue while the page stays open.
When two markers would overlap, a connector marks the original position. The numbered rows work
without map tiles. Only the visible map requests tiles from
[OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/), sending the page origin.

Station locations come from Metra GTFS. The original 99 suggestions retain their IDs, photos
and ratings. Their ratings and coordinates are December 2026 snapshots
from the planner's venue directory and the following public listings.

- [Blume & Ferris](https://tapped.steve.ly/bar/blume-ferris-public-house),
  [The Open Door](https://letsgonook.com/chicago-il/bars/the-open-door-taproom-bottle-shop-53268/),
  [Vistro Prime](https://gql.hungru.co/restaurants/vistro-prime-hinsdale),
  [Davanti Enoteca](https://restaurantguru.com/Davanti-Enoteca-Chicago-3)
- [Fuller House](https://restaurantguru.com/Fuller-House-Chicago),
  [The Country House](https://restaurantguru.com/Country-House-Chicago),
  [Il Mio](https://restaurantguru.com/IL-Mio-Italian-Restaurant-Clarendon-Hills),
  [Quigley’s](https://restaurantguru.com/Quigleys-Irish-Pub-Naperville),
  [Petite Vie](https://restaurantguru.com/Petite-Vie-Brasserie-Western-Springs),
  [Dan’s Pizza](https://restaurantguru.com/Dans-Pizza-Chicago),
  [Hillgrove Tap](https://restaurantguru.com/Hillgrove-Tap-Western-Springs),
  [Rosebud](https://wanderlog.com/place/details/2642405/rosebud-naperville)
- [Aurora Regional Fire Museum](https://wanderlog.com/place/details/297036/aurora-regional-fire-museum),
  [Paramount Theatre](https://wanderlog.com/place/details/297032/paramount-theatre),
  [DuPage Children’s Museum](https://wanderlog.com/place/details/277421/dupage-childrens-museum),
  [Tivoli Theatre](https://wanderlog.com/place/details/246116/classic-cinemas-tivoli-theatre),
  [La Grange Theatre](https://wanderlog.com/place/details/364970/classic-cinemas-la-grange-xq),
  [Skydeck Chicago](https://wanderlog.com/place/details/2070/skydeck)

For the original suggestions’ `walkMin`, use the [OSRM foot route](https://routing.openstreetmap.de/about.html) from the
station pin to the venue pin, rounded up to a whole minute. The one exception is the
[Skydeck's published estimate](https://theskydeck.com/group-information/) from Union Station,
as the routing engine returned a long detour across the river. Recheck the walk if a pin changes.
Platform access and crossing delays can vary.

Each original suggestion has a source link and a public image in `web/src/routes/ideas/venuePhotos.ts`, keyed by
the same ID as its feedback topic. Images come from venue websites, Restaurantji, Wanderlog,
Restaurant Guru and Oak Park and Beyond. Only the open dialog requests a photo, without a referrer.
If the image is unavailable, the source link stays visible. Private uploads, cached place files
and live Places lookups stay out of the page.

### Saved Ideas directory

The expansion uses a one-time [Illinois extract from Geofabrik](https://download.geofabrik.de/north-america/us/illinois.html).
The [directory](web/src/routes/ideas/directory.json) and the generated venue IDs are
© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under
the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
The app serves the saved snapshot with Ideas. It makes no directory search or routing requests
when somebody opens the page. Map tiles, original photos and public feedback still use the network.

Each venue gets one feedback ID across all stations. The importer calculates walks of up to
30 minutes. For stations with over 100 candidates, it publishes at most 33 bars, 33 food
venues and 33 activities, including the original suggestions. It ranks rated venues first by
descending stars, then breaks ties and fills unrated slots by shortest walk, name and ID.
Stations with 100 or fewer candidates keep all of them. This happens before the web build.
The importer uses the connected walking network, the closest segment to each pin and
80 metres per minute, rounded up. It includes the short distances from the pins to the network.
These estimates can miss entrances, crossings and access restrictions. Coverage depends on
mapped venues, category tags and connected paths. A station on the line does not imply
every train stops there. An absent rating is stored as null and passes every star threshold.
Walking time and category filters always apply. A blue count on the map zooms into nearby pins.

For a deliberate refresh, use Node 22, Python 3 and a local Python environment with
`osmium` 4 and `shapely` 2. From the repository root run
`python3 scripts/idea_directory.py /path/to/illinois-latest.osm.pbf`.
Inspect the snapshot and `pocketbase/pb_hooks/ideaDirectory.js` together before deploying.
The source extract is only needed to regenerate the files. No job refreshes them on a schedule.
The import reads no application database and writes no posts or votes.

## Getting started

Use Node 22.18 or newer in the 22.x line and run `cd web && npm install` in each worktree.
The development commands generate credentials separate from production. See
[local setup](docs/OPERATIONS.md) for the dashboard login and optional development keys.

```bash
just pb-download          # once: pinned PocketBase binary
just pb                   # terminal 1: PocketBase with --dev on ~/.chug-a-lug-dev/pb_data
just web                  # terminal 2: vite dev on http://127.0.0.1:5173
```

The full gate, one run at a time across all worktrees (the harnesses bind fixed ports):

```bash
(cd web && npm test && npm run check && npm run test:e2e && npm run test:clock)
bash scripts/test-hooks.sh
python3 -m unittest discover -s scripts -p 'test_*.py'
bash scripts/check-compose.sh
```

Deploy with `just up` (`docker compose up -d --build`) from the checkout you want live. Everything else,
`.env` included, is in [OPERATIONS.md](docs/OPERATIONS.md).

## UI glossary

Developer term on the left is what code, docs, and conversations use. UI label on the right is what
users see. Bars and restaurants keep their plain names.

| Developer term | UI label | Origin | Notes |
|---|---|---|---|
| Public suggestions | **Boarding Instructions** | Rail | Share `/ideas`. Like or comment on proposed trip rules, bars, restaurants and activities. |
| Planning phase | **Route Planner** | Plain | |
| Itinerary draft | **Draft** | Plain | |
| Favorite route | **The Favorite Route** | Plain | The bottom tab and its page stay **The Route** |
| Approval vote on the final plan | **Highball** | Rail all-clear signal; also the cocktail | Reference only: a show of hands for the Conductor, not a gate. Go and No go list who voted; anyone signed in may vote |
| Like / dislike | **Cheers / Pass** | Bar | |
| Live phase | **Live** | Plain | |
| Staging | **Staging** | Plain | Header badge on the staging stack (live clock the Conductor can set to any date and time); production never shows it |
| Metra credit | **Schedule from Metra’s public feed. Not affiliated with Metra. Timetable published …** | Plain | Footer on every page; Metra's license. The date shows only when signed in, and only Metra's real publish date |
| Current route | **Current route** | Plain | The favorite the Conductor selected ("Make current"); Live, The Route and photos follow it |
| Wrap-up phase | **Closing Time** | Bar | The night's highlight reel, sealed once by the server when the night ends and never changed after: it opens by itself on the night, and from the header menu on every day after |
| Guest menu | **Sign in, Your ticket** | Plain | Available on every public page. Your ticket sets the name for public feedback. |
| Signed-in menu | **Notifications, phase slot, Your ticket, Guide, Log out** | Plain | The phase slot is one item: Route Planner before the day, Live on the day, Closing Time once the train home arrives and on every day after. The Conductor also sees, in red, Shakedown Run (simulation stacks) and Manifest |
| Admin | **Conductor** | Rail | |
| Users | **Crew** | Rail | |
| Trainspotter role | **Trainspotter** | Rail | Signed up, not riding: plans routes, Cheers, Highball and chat; no Tab, no Golden Spikes, not in Closing Time. The 🍻 Tab button shows disabled |
| Edit window | **Edit {name}** (pencil) | Plain | Conductor only, Manifest only (the Crew Board has no role button): name, fixed email, a Role dropdown (Crew / Trainspotter / Put off, with a hint) and a Mute box; on the Conductor's own row, name only |
| Muted | **Muted** | Rail | A flag on Crew or Trainspotter, set from the edit window (not on Put off): can read along; no posts, no Tab, no Cheers, no route edits; loses their Golden Spikes. The Manifest status reads `Crew · Muted`; their phone shows the muted notice |
| Mute line | **🔇 {name} was muted by the Conductor** | Rail | Crew chat line when someone is muted, with each Golden Spike that passes (`🏅 Pathfinder (🍺 Beer) passes to Ana`, or `is open again`) |
| Sign-in page `/login` | **Sign in** | Plain | "Welcome back"; email and password, with a reset link by email |
| Sign-up page `/join` | **Sign up** | Plain | Name, email, password, then an emailed code; needs a join link |
| Join link | **Join link** | Plain | The one link the Conductor shares; it has seats and an end date |
| Conductor access panel `/crew/access` | **Manifest** | Rail | People, status, last seen, access log |
| Put-off role / back to Crew | **Put off / Let back on** | Rail | A role, set by the Conductor from the edit window; Let back on = back to Crew. A put-off person can't sign in and is hidden from others' Crew Board, Golden Spikes and Closing Time; what they posted stays |
| Account page `/account` | **Your ticket** | Rail | Name edit, email, sign out |
| Family guide `/docs` | **Guide** | Plain | Menu item; public how-to ("How Chug-a-Lug works"), no date and no spoilers, hidden from search engines. Opens in a new tab in a browser, in the same window inside the installed app |
| Guide link on `/login` and `/join` | **How it works** | Plain | Opens the Guide in a new tab, so a half-filled form stays put |
| User roster | **Crew Board** | Rail | The same for every role: plain names, put-off people hidden from everyone |
| Stop (a bar or restaurant on the route) | **Stop** | Plain | A station is always a Metra station |
| Start station | **Board at** | Plain | Draft header select; the station the crew boards at, at Start; the Start field then reads "At the boarding station by". Stop 1's arrival counts the ride in. Defaults to Aurora and is never empty. |
| Run home | **Run home to** | Plain | The planner's closing leg: the last train from the final stop back to Board at, which must arrive before midnight. Finish is its arrival. |
| Dwell time at a stop | **Layover** | Rail | |
| Minutes at a place before a station's last | **Time here** | Plain | The minutes box on every planner card at a station but its last ("45 min" read-only); the last place takes the rest of the station's stay, set by its Departure |
| Train leg | **Run** | Rail, "the 8:40 run" | |
| Walk between station and stop | **Walk** | Plain | |
| Venue card | **Stop card** | Plain | |
| Venue details sheet | **Venue details** | Plain | Opens from Add Stop when a stop card is tapped, before it becomes a stop; photos, rating, hours, walk time, then **Add stop** |
| Departure banner | **Departure Board** | Rail | |
| First warning (about 10 min out) | **Last Call** | Bar | |
| Leave-now alert | **All Aboard** | Rail | |
| Location sharing | **Position Report** | Rail radio | |
| Plan edit: reroute | **Reroute** | Rail | |
| Plan edit: extend a stop | **Hold** | Rail | |
| Plan edit: cancel a stop | **Annul** | Rail, Metra's own word | |
| Plan edit: add a stop | **Extra** | Rail, an unscheduled train | |
| Broadcast message | **Bulletin** | Rail | |
| Crew chat message | **Message** | Plain | Anyone can post; never pinned |
| Computed chat milestone | **Milestone** | Plain | Worked out from the Tab and Freight, never stored |
| Event log | **Train Sheet** | Rail, the dispatcher's log | |
| Drink log | **Tab** | Bar | Opens as a sheet over the current screen from the tab bar's 🍻 Tab button; a drink counts once its photo lands, and the photo is Freight |
| Scoreboard | **Hall of Fame** | Sports | |
| Awards | **Golden Spikes** | Rail | Worked out from the night, never stored: Pathfinder, Big Boy, Caboose, Triple Header, Full Consist, Whistle Stop, Railfan; shown in Crew chat, as a laurel and count on the Crew Board, and as a card to the winner |
| Media uploads | **Freight** | Rail | |
| Album | **Roundhouse** | Rail | |
| Simulation mode | **Shakedown Run** | Rail | |
| Simulation clock | **Railroad Time** | Rail | Railroads invented standard time |
| Meeting point | **Meet Point** | Rail | |
| Straggler flag | **Caboose** | Rail | |
| Left early | **Deadhead** | Rail | |
| Home station | **Home Terminal** | Rail | |
| Metra proxy service | **Dispatcher** | Rail | Internal name; never shown to users |
| Home card for the current route | **Ticket** | Rail | Gold, with the route's title, date/start time and a day countdown; links to `/route`, or to `/plan` with no route yet |
| Home and Route Planner list layout | **Station board** | Rail | Split-flap rows: destination, subtitle, status chip |
| The one message composer | **Chat box** | Plain | Emoji tray, photo/video and camera, send; shared by Live's crew chat and the planner's comments |
