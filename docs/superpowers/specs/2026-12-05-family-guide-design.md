# Family guide at chugalug.app/docs

Date: 2026-12-05. Branch `feat/guide`.

## Intent

The Conductor is about to invite ~10 family members, not all of them comfortable with tech. A
10-page PDF guide exists (`~/Documents/chugalug-family-guide/`, built 2026-12-05 from staging
screenshots), but a PDF is awkward on a phone and goes stale once sent. The guide moves into the
app as a phone-first page at **`/docs`** that anyone can open, before or after signing up, from a
link in a chat, from the sign-in pages, or from the app's menu. It stays current with the app
because it ships with it, it opens with no signal once visited, and search engines may list it.

## Goals

- A phone-first, readable page at `/docs` covering, in this order: joining, signing in, resetting
  a password, adding the app to your phone, the home screen, planning a route, and using Live on
  the day (train card, stops, crew chat, Tab, Bulletins, bad signal), then quick help.
- A clickable contents list at the top; each section reachable by its own link
  (`/docs#join`, `/docs#live`, …) so the Conductor can send a link straight to one answer.
- Readable **without signing in**, like `/login`.
- Opens **offline** on a phone that has opened the app before (the existing service-worker cache).
- **Indexable:** the page's text is in its HTML at load (pre-built at deploy), with a real title and
  description, so search engines and chat-app link previews see the guide, not an empty shell.
- Real screenshots of the app at phone width, next to the steps they illustrate.
- **Printable:** the browser's Print → Save as PDF produces a clean handout from the same page,
  replacing the hand-built PDF as the thing to send.

## Non-goals

- No search box or multi-page docs site: one page with a contents list.
- No editing the guide from inside the app; it changes through the repo like any other page.
- No translations.
- No new account, analytics or tracking.

## Anti-goals (failure even if it technically works)

- **Revealing the event date.** No date anywhere: not in the text ("on the day of the crawl",
  never "December 26" or "Saturday"), not in any screenshot (the gold ticket's date and day
  countdown, the "Sat, Dec 26" chip on route pages, Live's clock). The page is public.
- **Spoiling the surprises.** No mention of Closing Time, the highlight reel, Golden Spikes,
  awards, laurels or any ranking. Screenshots must not show them (the home screen's Closing Time
  row is cropped out). The Crew Board is described only as "shows everyone's Tab".
- **A blank or broken page** offline, on a slow phone, or opened from a chat app's in-app browser.
- **Wording that reads as technical or intrusive.** Step 4 is **"Add the app to your phone"** with
  the reassurance "It's just an icon. You can remove it any time, like any other app." Never
  "install", "PWA" or "home screen" as a heading.

## Constraints

- The app is SvelteKit with `ssr = false` and `prerender = false` at the root
  (`web/src/routes/+layout.ts`) and a PWA whose worker answers navigations with the `/` shell
  (`web/vite.config.ts`). Pages outside `(app)` (`/login`, `/join`, `/reset-password`) are public;
  `(app)/+layout.svelte` redirects signed-out visitors to `/login`.
- Workbox precaches `client/**/*.{js,css,ico,png,svg,webp,woff,woff2}`: screenshots must be one of
  those types (WebP) to be available offline; `.jpg` is not precached. **Prerendered pages are
  precached too:** `@vite-pwa/sveltekit` adds `prerendered/**/*.{html,json}` and maps
  `prerendered/docs.html` to the URL `docs`, and Workbox's precache route runs before the navigation
  fallback, so a visitor with the worker gets `/docs`'s own prerendered HTML, not the `/` shell.
  adapter-node also serves prerendered files before anything else.
- **Prerendering `/docs` works** (spike, 2026-12-05: `prerender = true` + `ssr = true` on a `docs`
  page built cleanly; `build/prerendered/docs.html` held the page text plus the root layout's header
  and Metra footer; the worker's manifest listed `docs`). The prerendered HTML imports
  **`/_app/env.js`** (dynamic public env, served by adapter-node at runtime) before the client
  starts, and nothing caches that file today, so **offline hydration of `/docs` would fail** without
  a fix.
- Repo convention: user-visible strings live only in `web/src/lib/labels.ts`. Ten pages of prose do
  not belong there (see Decisions).
- The header's ☰ menu only renders when signed in (`+layout.svelte`), so a signed-out visitor reaches
  `/docs` by link, not menu.
- Staging (`staging.chugalug.app`, ports 3100/8190) holds the real route and test users; production
  has no route yet. Screenshots come from staging.
- Each new page or page state gets one line in `web/tests/e2e/layoutSweep.spec.ts`.
- Tests are written before the code they cover; the full gate in `CLAUDE.md` ends the work.

## Approaches

- **A. A page inside the app (chosen by the Conductor).** A SvelteKit route at `/docs` with the
  app's header, fonts and colours; the offline copy comes from the existing precache; it gets the
  layout sweep and e2e tests like every page; a print stylesheet makes the handout.
- **B. A standalone HTML page** reworked from the PDF's HTML and served as a static file. Quicker to
  start, but it looks unlike the app, has no header or menu, and `.html` is not precached, so it
  needs a cache change to open with no signal. Not chosen.
- (Dropped early: rendering Markdown through a new dependency such as mdsvex; nothing here needs it.)

## Decisions (made with the Conductor, 2026-12-05)

1. **Address `/docs`**, public, indexable by search engines ("there's no important data shared").
2. **No date anywhere** (see Anti-goals).
3. **Step 4 is "Add the app to your phone"** plus the remove-any-time line. It also says the app keeps
   working with spotty signal once opened, and that on iPhone the icon keeps its own copy, so open it
   once from the icon, with signal, before the day.
4. **"Guide" in the ☰ menu opens `/docs` in a new tab in a normal browser, and in the same window
   inside the installed app** (detected by `display-mode: standalone` / `navigator.standalone`), with a
   way back to the app. Reason: a new tab leaves the installed app for the browser, whose offline copy
   on iPhone is separate and likely gone by the day.
5. **Names in screenshots:** the Conductor's name ("Gui") shows as **"Bob"** everywhere it appears
   (route authors on the planner list and route pages). **Screenshot route names:** the staging draft "Test" shows as **"Naperville Noodles & Tacos"** by
   **"Sam"**; the archived "Example Route" shows as **"Downtown Classic"**. The real route keeps its
   name ("Breakfast, Zoo Lights & Deep Dish") and its stops.
6. Content follows the existing PDF (sections 1–7 and Quick help) with decisions 2–3 applied.

## Design

### Page

- Route `web/src/routes/docs/+page.svelte`, outside `(app)`, so no sign-in redirect. Uses the root
  layout (header with logo; the ☰ only when signed in).
- `web/src/routes/docs/+page.ts` sets `prerender = true` and `ssr = true` so the build writes
  `/docs` as HTML with the guide's text (shown feasible by the spike). `/_app/env.js` must be
  available offline (for example a runtime-cache rule or an extra precache entry for it); the
  builder picks the mechanism, and the offline test below proves it. Its `<svelte:head>` sets the title
  ("How Chug-a-Lug works" or similar) and a description, plus Open Graph title, description and
  image for chat previews.
- Layout, top to bottom: title and one-line intro; **contents list** (links to `#join`, `#sign-in`,
  `#password`, `#phone`, `#home`, `#plan`, `#live`, `#tab`, `#help`); the sections. Each section has
  a heading with an `id`, short numbered steps in large text (≥ 17 px body on a phone), button names
  styled like the app's buttons, tip boxes, and its screenshot(s) at most ~320 px wide, centred,
  below the steps on a phone and beside them on a wide screen. A small "Back to contents" link after
  each section.
- The Live screenshot carries numbered badges (1–5) matching a numbered list, as in the PDF.
- Text is the app's dark theme on screen; the **print stylesheet** switches to dark text on white,
  hides the header, footer and back-to-contents links, keeps screenshots, and avoids breaking a
  section's steps away from their screenshot where it can.

### Content and strings

- The guide's prose lives in **one content module**, `web/src/lib/guide.ts` (sections with id,
  heading, steps, tips, images), rendered by the page. This is the one stated exception to the
  `labels.ts` rule; `CLAUDE.md`'s Conventions line gets a sentence saying so. Names of app things
  (Route Planner, Live, Tab, Crew Board, Bulletin, Got it, Highball, …) come from `labels.ts` /
  `copy` where they exist, so a rename in the app renames them in the guide.
- New short strings outside the guide (the menu item "Guide", the sign-in and join pages' link
  "How it works") go in `labels.ts`, and the README UI glossary gets rows for them.

### Entry points

- **☰ menu:** a "Guide" item that is a link to `/docs` (not the current `go()` button style that
  closes the menu and navigates in place): `target="_blank"` in a browser tab, same window in the
  installed app (Decision 4). In the installed app `/docs` offers a way back (the logo already links
  to `/`; a visible "Back to the app" link is the builder's call).
- **The ☰ menu on `/docs` itself** (signed in): `/docs` is outside `(app)`, so the Bulletin
  composer (`liveDay.composing`, handled only in `(app)/+layout.svelte`) is not mounted there. Any
  menu action that needs the app layout must first navigate into the app (e.g. Post Bulletin goes to
  `/live` and opens the composer there) or not be offered on `/docs`; builder's call, covered by an
  interaction test.
- **Sign-in (`/login`) and join (`/join`) pages:** a quiet "How it works" link to `/docs`, below
  the form, that **opens in a new tab**, because `/join` keeps the typed name, email and password
  only in component state and a same-tab visit would lose them.

### Screenshots

- WebP files under `web/static/docs/`, captured at a 390 × 844 viewport, device scale 2, dark
  scheme, by a committed script `web/scripts/guide-shots.mjs` so they can be refreshed after UI
  changes. It runs against **staging** and:
  - signs in by superuser impersonation (as the e2e helpers do) as staging's plain crew account
    "Test" (shown as "Sam") for every shot, and as the Conductor only to move staging's clock;
  - blocks the service worker in the capture browser (screenshots must not depend on it);
  - hides the Staging badge, and hides or blanks every date and day countdown (see Anti-goals);
  - rewrites route titles and author names ("Test" → "Sam", "Gui" → "Bob") per Decision 5 in the
    browser (response interception),
    never by writing to staging;
  - for the Live shots, seeks staging's clock to the event day mid-morning, pauses it, captures,
    then always returns it to real time (`follow`) in a `finally`;
  - **never creates or revokes a real join link:** staging's `links.create()` revokes every active
    link and the original cannot be restored (only its hash is stored). The join shot intercepts the
    join-link check in the browser so the form appears;
  - suppresses anything that could spoil the surprises regardless of staging's activity: Golden
    Spike and milestone rows in Crew chat, laurels, and the home screen's Closing Time row; no shots
    of the Crew Board, route comments or chat messages from real people;
  - writes cropped images (home screen without the Closing Time row; Tab sheet; one stop card's
    Departure box; venue details) and adds the Live badges.
- **Every final image, and the printed output, is checked by eye** for dates, spoilers and real
  names before the branch is handed back; a word test cannot see pixels.
- The script reads staging credentials from `.env` (`PB_ADMIN_EMAIL`, `STAGING_PB_ADMIN_PASSWORD`,
  `STAGING_INTERNAL_SECRET`) and refuses to point at production ports or hosts.

### Tests (written first)

- **e2e:** signed out, `/docs` shows the guide's first heading and the contents list, no sign-in
  redirect; a contents link scrolls to its section; signed in, the ☰ menu's Guide item is a link to
  `/docs` with `target="_blank"` in a browser and without it when emulating standalone display mode; `/login` and `/join` show the How it works link, opening a new
  tab; a half-filled join form is still filled after following How it works; on `/docs`, signed in
  as the Conductor, Post Bulletin reaches a working composer.
- **Unit:** the guide content has no month or weekday name and none of the spoiler words
  (Closing Time, Golden Spike, award, laurel, highlight reel); every section id in the contents
  exists; every image path exists under `web/static/docs/`.
- **Production build:** `build/` contains a prerendered `docs` HTML file that includes the first
  section's heading text (guards "indexable").
- **Layout sweep:** one line for `/docs` (signed out) in `layoutSweep.spec.ts`.
- **Offline (required):** in the production-SW suite (`tests/sim/`, run by
  `npm run test:sim:offline`), open `/docs` online once, then in a **fresh page** with the network
  off load `/docs`: the response comes from the worker, the client starts (hydration, e.g. a
  contents link scrolls), and the screenshots load.

## Risks and open items for the builder

- The e2e suite runs on `vite dev`, which will server-render the root layout for `/docs` on each
  request (`ssr = true`); the build spike passed, but dev-mode SSR of the root layout is unproven.
- Screenshots are of today's UI; the script is the refresh path. Images add roughly 1–2 MB to the
  precache; keep each under ~150 KB.
- `robots.txt` (none today): the builder may add one that allows `/docs`; not required.

## Left to the builder

Exact headings and wording within the decisions above; component structure; image sizes and crops;
how dates are hidden in screenshots (CSS hide vs. blur), as long as none is legible; the exact
print rules.

## Answered by the Conductor (2026-12-05)

- Q1, Guide inside the installed app: same window in the app, new tab in a browser (Decision 4).
- Q2, real names in screenshots: replace "Gui" with "Bob" (Decision 5).

## Review log

- Builder check (2026-12-05): prerender fallback (settled by the spike), Q1, Q2, crew account
  (settled: "Test", shown as "Sam").
- Codex adversarial review (2026-12-05): all seven findings accepted and applied: join-link
  revocation, `env.js` offline hydration, actual precache path, ineffective `+layout@` reset
  (removed), menu actions on `/docs`, same-tab help losing the join form, screenshot spoilers and
  visual inspection.
