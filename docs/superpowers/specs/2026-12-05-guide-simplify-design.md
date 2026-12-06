# Simpler family guide: collapsed sections and one-step-at-a-time balloons

Branch `feat/guide-simple`, cut from `main` 77b56b3 (the first guide). Handoff with the user's words:
`docs/work/guide-simplify.md`. Builds on `docs/superpowers/specs/2026-12-05-family-guide-design.md`;
everything that spec requires and this one does not change still holds (public, noindex, no date, no
spoilers, new tab from the menu in a browser and same window in the installed app, works offline).

## Why

The user, after reading the first guide on a phone: "it's still to complex for non-tech people. Too
much text." The readers are older family members who will follow it once, step by step, while doing
it. Success: a reader opens the one topic they need, sees one picture with one instruction pointing at
the right spot, and taps Next. Failure, even if it all works: a long page they scroll through, or small
text they have to match against a picture by number.

## What the user decided

- Every section collapsed when the page opens.
- The headers say which are **first time** and which are **optional**.
- The numbered step sits on the screenshot as a callout ("3. type your email address"), **one step at
  a time, as a balloon**.

## Approaches considered (balloon)

1. **HTML balloon over a plain screenshot, positioned from coordinates the screenshot script records**
   (chosen). Text stays real text in `guide.ts`: sharp at any size, read aloud by the phone, editable
   without re-shooting. The script already finds elements on screen for the Live badges.
2. Animated GIF / video per section. Rejected: runs at its own speed (an older reader can't stay on the
   step they're stuck at), heavy to download and precache, re-record on every screen change.
3. Balloons baked into one image per step (like today's Live badges). Rejected: text in pixels (blurry,
   not read aloud, every wording change needs a staging re-shoot), and one image per step multiplies the
   precache size.

Also dropped: a guided tour inside the app itself (most helpful, but touches every screen).

## Design

### Page

- Title "How Chug-a-Lug works" and one line under it: "Our family crawl on the Metra, on your phone.
  Tap a topic." The contents box and the section numbers go.
- Seven sections, each a `<details name="guide">` whose `<summary>` is the header: the title, a tag
  chip on the right, a chevron. All closed on load. `name` makes them an exclusive accordion natively
  (Safari/iOS 17.2+, Chrome 120+). Older phones ignore `name`, so a small `toggle` listener also closes
  the other sections when one opens (harmless where the native behaviour already did it). Order and tags:

  | id | Header | Tag |
  |---|---|---|
  | `join` | Get on board | FIRST TIME |
  | `live` | On the day: Live | ON THE DAY |
  | `tab` | Log a drink | ON THE DAY |
  | `plan` | Plan a route | OPTIONAL |
  | `phone` | Add the app to your phone | OPTIONAL |
  | `password` | Forgot your password? | OPTIONAL |
  | `help` | Something's not working? | (none) |

  Chips: FIRST TIME gold on dark, ON THE DAY green, OPTIONAL grey outline; uppercase, 13px+, never
  the only signal (the word is the signal, colour is decoration). Headers at least 56px tall.
- `/docs#<id>` opens that section and scrolls to it (on load and on `hashchange`). Opening a section
  does not change the URL (the back button keeps leaving the page, as today).
- Ids `sign-in` and `home` disappear; their content moves (below). Nothing in the app links to a
  `/docs#…` anchor today.

### Walkthrough (sections with steps)

A section's steps render as one walkthrough:

```
┌───────────────────────────┐
│ [ Name            ]       │
│ ┏━━━━━━━━━━━━━━━━━┓       │  ← gold ring round the target
│ ┃ Email           ┃       │
│ ┗━━━━━━━━━━━━━━━━━┛       │
│   ╭──────▲──────────────╮ │
│   │ ③ Type your email.  │ │  ← balloon, arrow at the target
│   ╰─────────────────────╯ │
└───────────────────────────┘
   ◀ Back     3 of 7     Next ▶
```

- Each step is `{ text, shot?, target?, icon? }`.
  - `shot` + `target`: the screenshot with a gold ring round the target's rectangle and the balloon
    (step number in a circle + text) pointing at it.
  - `shot` without `target`: the screenshot with the balloon at its bottom edge, no arrow.
  - no `shot`: a plain card the size of a short screenshot with a large `icon` (emoji) and the text
    ("Open your email. Find the 6-digit code."). For steps that happen outside the app.
- **The screenshot keeps a readable scale and pans to the target** instead of shrinking to fit. The
  image is shown at the walkthrough's width (the content column, at most 360px; screenshots are 390
  CSS px wide, so a phone screen's text stays at about 80–90% of its real size). It sits in a frame
  whose height is the image's own height or, when that is too tall,
  `max(240px, 100svh − top bar − section header − controls − margins)`, so the frame, the balloon and
  the controls fit one screen with the section header pinned at the top. A tall shot is moved
  vertically inside the frame (`translateY`, eased) so the target sits in the frame's middle third,
  clamped so no empty space shows above or below the image. Auth and sheet crops are short and simply
  show whole.
- **Balloon placement is measured, not guessed.** `placeBalloon(target, frame, balloon)` in
  `web/src/lib/guideBalloon.ts`, pure, everything in CSS px of the frame after the pan: put the balloon
  below the target if its measured height fits between the target and the frame's bottom, else above
  if it fits there, else **outside the frame as a caption directly under it** (arrow dropped, the ring
  still marks the target). Horizontally centred on the target, clamped 8px inside the frame; the
  arrow's x is the target's centre, clamped inside the balloon. The component renders the balloon,
  measures it (`ResizeObserver`, so larger system text and rotation re-place it), then positions it.
  Balloon max-width 86% of the frame, text 17px, dark card with a gold border, high contrast.
- Controls under the frame: Back, "3 of 7", Next; buttons at least 48px tall. Back is disabled on step
  1. On the last step the same Next button reads **Done** (focus stays on it while its label changes);
  Done closes the section and **moves focus to that section's header** (its `<summary>`), scrolled into
  view. The frame also swipes: a horizontal pointer drag over 40px goes to the next/previous step.
  Left/right arrow keys work while focus is in the walkthrough.
- When the reader opens a section, its walkthrough starts at step 1. (Printing opens sections
  without resetting anything; see Print.)
- The step text is in an `aria-live="polite"` region; each shot keeps its `alt` text.
- After the steps, a section may have one **Trouble?** line (small, muted, one or two sentences) and
  plain bullets (only `phone` and `help` use bullets).
- Moving to a step whose `shot` differs swaps the image; every shot is precached, so this works
  offline.

### Print

Print expansion is kept apart from reading. The step-1 reset happens only on the reader's own click on
a header (Enter and Space on a header fire `click` too), never on `toggle`; opening a section from code
never resets a walkthrough. The `toggle` fallback reads each section's live `open` state, so toggle
events the browser delivers late are harmless. On `beforeprint`: remember which section is open, remove
`name` from every `<details>` (with `name` set, opening one closes the others), then open them all. On
`afterprint`: close them all, restore the names, reopen the remembered section; every walkthrough is
still on its step. Cancelling the print dialog
fires `afterprint` too, so it ends in the same place.

In print every walkthrough renders as a numbered list of its step texts (an `<ol>` hidden on screen);
screenshots, balloons and controls are hidden. Print is a text handout, not a picture book. The printed
output is checked by eye once before merge (a PDF from Chromium), as the first guide's was.

### Screenshot coordinates

`web/scripts/guide-shots.mjs` writes `web/src/lib/guideTargets.json` next to the images:

```json
{ "join": { "width": 804, "height": 1210, "targets": { "name": { "x": 40, "y": 210, "width": 724, "height": 96 } } } }
```

Image pixels, after cropping (the same frame the `.webp` has). The page imports the JSON statically
(bundled into the page's JS, which the existing Workbox glob already precaches, as it does the `.webp`
files; a runtime `fetch` of the JSON is not allowed). The baked numbered badges on `live.webp` go: Live
is a walkthrough now. The script records rectangles (`boundingBox`), not the badge points it records
today, and fails if a target is missing or falls outside its crop.

Targets (shot → key: what it is; every one is visible inside today's crops, per the Codex review):

| shot | key | element |
|---|---|---|
| join | name / email / password / continue | `name-input`, `email-input`, the join password field (`#join-password`), `send-code` |
| sign-in | forgot | `forgot` |
| forgot | email / send | `email-input`, `send-link` |
| home | planner / live | the Route Planner row, the Live row |
| planner | new-route | union of the title input (`#title`) and its gold + button |
| editor | start / add | union of the start-time input and `board-at`; the first station's green ⊕ that is in view |
| add-stop | place | the first starred venue button (the one the script already opens) |
| venue | add | `sheet-add` |
| departure | departure | the card's `dwell-*` select |
| live | board / stops / chat / tab / bar | `departure-board`, `route-strip`, `crew-chat`, `tab-drinks`, `tab-bar` |
| tab | buttons | union of the five drink buttons |

"Union" means the smallest rectangle round both (or all) elements.

**Re-shooting moves staging's clock for about two minutes** (the script saves and puts it back). It
needs the user's OK before each run (memory: they rehearse on staging). The join and sign-in shots need
re-taking anyway (they predate the How it works link).

### Copy (draft; the user may edit wording)

Every step is one sentence of at most 12 words (aim for 8). `[[x]]` is a button name, `**x**` bold, as
today. Names come from `labels.ts`; shown here resolved.

**Get on board** (FIRST TIME)
1. 🔗 card: Tap the **join link** the Conductor sent you.
2. join/name: Type your name.
3. join/email: Type your email address.
4. join/password: Make up a password, at least 8 letters.
5. join/continue: Tap [[Continue]].
6. ✉️ card: Open your email. Find the **6-digit code**.
7. 🔢 card: Back in the app, type the code. Tap [[Verify email]].
Trouble? No code? Check spam, or tap **Resend code** after a minute. Link opened inside WhatsApp or
Facebook? Tap **⋮** or **…** and choose **Open in browser**.

**On the day: Live** (ON THE DAY)
1. live/board: On the day, the app opens here: the next train.
2. live/board: **Last Call** (orange): finish your drink. **All Aboard** (red): go!
3. live/stops: Our stops today. The gold dot is where we are.
4. live/chat: Crew chat. Type, or tap the camera for a photo.
5. live/bar: **The Route** shows the whole day. **Crew Board** shows everyone.
Trouble? Lost? The train card says which station and what time. Or ask in the chat.

**Log a drink** (ON THE DAY)
1. live/tab: Tap **Tab** at the bottom.
2. tab/buttons: Tap what you're having.
3. 📷 card: Snap a photo. It counts once it sends.
4. 📣 card: A **Bulletin** from the Conductor stays on top until you tap [[Got it]].
Trouble? Tapped the wrong one? Tap **Undo** on the message that pops up.

**Plan a route** (OPTIONAL)
1. home/planner: Just for fun. Tap **Route Planner**.
2. planner/new-route: Name your route and tap the gold [[+]].
3. editor/start: Set the start time and the station.
4. editor/add: Tap a green **⊕** to add a stop there.
5. add-stop/place: Tap a bar or restaurant to see it.
6. venue/add: Tap [[Add stop]].
7. departure/departure: Pick the train we leave on.
8. 🗳️ card: The Conductor picks the final route. Vote **Go** or **No go** when asked.
Trouble? It saves by itself. A warning means no train fits: pick another train.

**Add the app to your phone** (OPTIONAL), no walkthrough (we can't screenshot Safari's or Chrome's own
menus): "It's just an icon. You can remove it any time, like any other app." (wording the user agreed,
kept), then two short lists:
- iPhone: Open **chugalug.app** in **Safari**. Tap **Share** (square with an arrow). Tap **Add to Home
  Screen**, then **Add**.
- Android: Open **chugalug.app** in **Chrome**. Tap **⋮**. Tap **Add to Home screen** or **Install
  app**.
- One line: Before the day, open it once from the new icon, with signal. Then it works where signal
  is spotty. (On iPhone the icon keeps its own copy, so "from the icon" matters.)

**Forgot your password?** (OPTIONAL)
1. sign-in/forgot: Tap **Forgot password?**
2. forgot/email: Type your email address.
3. forgot/send: Tap [[Send reset link]].
4. ✉️ card: Open the email and tap the link within 30 minutes.
5. 🔑 card: Type a new password. Tap [[Set password]].
Trouble? No email? Check spam. Link expired? Start again.

**Something's not working?** bullets, each a bold question and a one-line answer:
- **Signed out?** Go to **chugalug.app**, type your email and password, tap **Sign in**.
- **No signal?** You still see the last plan. Messages, photos and drinks don't send: try again
  when you have signal. (The app does not queue them; it keeps a failed chat message's text for retry.)
- **"Timetable only"?** Times come from the Metra schedule. That's fine.
- **Join link doesn't work?** Ask the Conductor for a new one.
- **Page stuck or empty?** Close the app completely and open it again.
- **Still stuck?** Ask the Conductor.

Target: the whole guide under 600 words (today 1,646).

### Data model (`web/src/lib/guide.ts`)

```ts
export type GuideTag = 'first-time' | 'on-the-day' | 'optional';
export type GuideStep = { text: string; shot?: string; target?: string; icon?: string };
export type GuideSection = { id: string; title: string; tag?: GuideTag; steps?: GuideStep[];
  lead?: string; bullets?: string[]; lists?: { title: string; items: string[] }[]; trouble?: string };
```

`guide.ts` also exports the page's own words (tag names, Back, Next, Done, "n of m", Trouble?,
alt text per shot). CLAUDE.md's exception sentence grows to "the guide's prose and its own controls".

## Testing

Unit (`web/tests/unit/guide.test.ts`, new `guideBalloon.test.ts`):
- sections in the order above, with the tags above;
- every step's text has at most 12 words (markup stripped); the whole guide is under 600 words;
- `target` never without `shot`; every `shot` has a `.webp` in `static/docs/` and an entry in
  `guideTargets.json`; every `target` exists there and its rectangle lies inside the image;
- the existing checks stay: no date, no spoilers, the phone wording, noindex;
- `placeBalloon`: room below → below; room only above → above; room on neither side → caption under
  the frame; a target at the left or right edge keeps the balloon inside and the arrow on the target;
  a taller balloon (larger text) flips from below to above or to caption.
- the pan: a target near the bottom of a tall shot ends in the frame's middle third, and the image never
  shows empty space above or below it.

E2E (`web/tests/e2e/guide.spec.ts`; the four menu / How it works tests stay as they are):
- signed out, `/docs` shows seven headers, all closed, with their tag words;
- opening Get on board shows "1 of 7" and the first text; Next shows "2 of 7" and the name balloon with
  the ring; Back returns; Done on the last step closes the section;
- keyboard only: Tab to a header, Enter opens it, Enter on Next through to Done closes it, and focus is
  then on that header;
- opening another section closes the first, also with `name` removed from the elements (the script
  fallback older phones rely on);
- `/docs#password` opens Forgot your password?;
- print: with Live open on step 3, `page.emulateMedia({ media: 'print' })` + `beforeprint` → all seven
  open, every step's text visible, no screenshot or control visible; then `afterprint` + screen media →
  only Live open, still on step 3 (the same path as a cancelled print);
- a horizontal drag over the frame moves to the next step;
- fit: at 375×548 (the short phone the menu test uses) and at 390×844, on Live's step 1 (a tall shot,
  target near the top) and Live's step 5 (the bottom bar, near the bottom of the shot), the target's
  ring, the balloon and the Next button are all inside the viewport, and the shot is shown at least
  300px wide.

`layoutSweep.spec.ts`: the guide line keeps `/docs`, plus lines with Get on board open on step 2 and
Live open on step 5. Sim (`tests/sim/guide.spec.ts`): keeps today's stronger setup (the worker installed
from `/login`, then `/docs` opened for the first time offline); a section opens, and every shot in
`guideTargets.json` is served by the worker (fetched from the page) and decodes.

The test browser is Chromium even under its iPhone preset, so it cannot prove old-Safari behaviour;
the script fallback is tested by removing `name`, and the user checks on a real phone before merge.

## Out of scope

- A guided tour inside the app.
- Screenshots of the code-entry and new-password screens (both need a real account or reset token on
  staging; the steps use cards).
- Changing the menu link, How it works links, noindex or offline behaviour.

## Left to the builder

Locators for the new targets, chip colours within the dark theme, the swipe threshold's feel, icon
choice for cards, and the exact CSS of the ring and arrow.

## Changes after the user's review on staging (2026-12-05)

- An open walkthrough topic is exactly one screen tall under the top bar (`100svh`, so it does not
  change as the browser's bars hide), and a mandatory scroll snap holds the page on it until it is
  closed. The picture takes what the header and Back/Next leave; Back and Next never move.
- No Trouble line under a topic: the Tab's was dropped as unneeded, the others are bullets under
  "Something's not working?".
- Log a drink drops the Bulletin step. Plan a route ends with voting (Cheers / Pass) and commenting on
  any route, replacing the Go / No go step; their screenshots (`route`, `route-comments`) need
  staging's clock off the event day and wait for the user's OK, so they are icon cards until then.
- New screenshots: the code email (rendered from `ticketMail.js` with a made-up code), the code step
  (the join POST answered in the browser: no sign-up, no email) and the new-password screen. Forms are
  unfocused before a shot, so no focus outline competes with the ring.
- `guide-shots.mjs --only=signed-out|crew|live` takes part of the set; signed-out never touches the clock.
