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
  chip on the right, a chevron. `name` makes them an exclusive accordion natively (opening one closes
  the other), no script; all closed on load. Order and tags:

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
- Balloon placement is a pure function, `placeBalloon(target, image)` in `web/src/lib/guideBalloon.ts`:
  below the target when the target's centre is in the image's top half, else above; horizontally
  centred on the target, clamped 4% inside the image's edges; the arrow's x is the target's centre,
  clamped inside the balloon. All values are fractions of the image, so the overlay scales with it.
  Balloon max-width 86% of the image, text 17px, dark card with a gold border, high contrast.
- The image is capped at `max-height: 60vh` (`width: auto`, max-width 360px) inside a wrapper that is
  exactly the image's box, so a full-screen shot plus the controls fits one phone screen and the
  fractions still line up.
- Controls under the image: Back, "3 of 7", Next; buttons at least 48px tall. Back is disabled on step
  1. On the last step Next reads **Done** and closes the section (its header scrolls into view). The
  image also swipes: a horizontal pointer drag over 40px goes to the next/previous step. Left/right
  arrow keys work while focus is in the walkthrough.
- Opening a section starts its walkthrough at step 1.
- The step text is in an `aria-live="polite"` region; each shot keeps its `alt` text.
- After the steps, a section may have one **Trouble?** line (small, muted, one or two sentences) and
  plain bullets (only `phone` and `help` use bullets).
- Moving to a step whose `shot` differs swaps the image; every shot is precached, so this works
  offline.

### Print

On `beforeprint`, remove `name` from every `<details>` (with `name` set, opening one closes the others),
then open them all; on `afterprint`, restore the names and close all but the one that was open. In print
every walkthrough renders as a numbered list of its step texts (an `<ol>` hidden on screen); screenshots,
balloons and controls are hidden. Print is a text handout, not a picture book.

### Screenshot coordinates

`web/scripts/guide-shots.mjs` writes `web/src/lib/guideTargets.json` next to the images:

```json
{ "join": { "width": 804, "height": 1210, "targets": { "name": { "x": 40, "y": 210, "width": 724, "height": 96 } } } }
```

Image pixels, after cropping (the same frame the `.webp` has). The page imports the JSON (bundled into
the page's JS, so it is precached with it). The baked numbered badges on `live.webp` go: Live is a
walkthrough now. A target is located with the same locators the script already uses where it has one.

Targets needed (shot → keys): `join` → name, email, password, continue; `sign-in` → forgot; `forgot` →
email, send; `home` → planner, live; `planner` → new-route; `editor` → start, add; `add-stop` → place;
`venue` → add; `departure` → departure; `live` → board, stops, chat, tab, bar; `tab` → buttons.
(Builder: confirm each lies inside its crop; `home`'s crop already spans the ticket to the Live row.)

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
1. live/board: On the day the app opens here. This is the next train.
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
  Screen**.
- Android: Open **chugalug.app** in **Chrome**. Tap **⋮**. Tap **Add to Home screen** or **Install
  app**.
- One line: Open it once with signal before the day, so it works where signal is spotty.

**Forgot your password?** (OPTIONAL)
1. sign-in/forgot: Tap **Forgot password?**
2. forgot/email: Type your email address.
3. forgot/send: Tap [[Send reset link]].
4. ✉️ card: Open the email and tap the link within 30 minutes.
5. 🔑 card: Type a new password. Tap [[Set password]].
Trouble? No email? Check spam. Link expired? Start again.

**Something's not working?** bullets, each a bold question and a one-line answer:
- **Signed out?** Go to **chugalug.app**, type your email and password, tap **Sign in**.
- **No signal?** You still see the last plan. Messages and drinks send when signal is back.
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
- `placeBalloon`: top-half target → below; bottom-half → above; a target at the left or right edge
  keeps the balloon inside and the arrow on the target.

E2E (`web/tests/e2e/guide.spec.ts`; the four menu / How it works tests stay as they are):
- signed out, `/docs` shows seven headers, all closed, with their tag words;
- opening Get on board shows "1 of 7" and the first text; Next shows "2 of 7" and the name balloon with
  the ring; Back returns; Done on the last step closes the section;
- opening another section closes the first;
- `/docs#password` opens Forgot your password?;
- dispatching `beforeprint` opens all seven and shows every step's text; `afterprint` closes them;
- a horizontal drag over the image moves to the next step.

`layoutSweep.spec.ts`: the guide line keeps `/docs`, plus a second line with Get on board open on a
step that has a balloon. Sim (`tests/sim/guide.spec.ts`): offline, `/docs` opens, a section opens, and
every shot in `guideTargets.json` is served by the worker (fetched from the page) with its image
decoding.

## Out of scope

- A guided tour inside the app.
- Screenshots of the code-entry and new-password screens (both need a real account or reset token on
  staging; the steps use cards).
- Changing the menu link, How it works links, noindex or offline behaviour.

## Left to the builder

Locators for the new targets, chip colours within the dark theme, the swipe threshold's feel, icon
choice for cards, and the exact CSS of the ring and arrow.
