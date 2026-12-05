# Simpler Family Guide Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn `/docs` into seven collapsed, tagged sections. In each, the steps play one at a time as a balloon on a screenshot.

**Architecture:**
- The staging screenshot script records each target's rectangle into a JSON file beside the images.
- Pure helpers place the balloon and pan the picture.
- A `GuideWalkthrough` component shows one step at a time.
- The page is an accordion of `<details>`, with a script fallback, opening by URL hash, and print handling.

**Tech Stack:** SvelteKit 2 / Svelte 5 (runes), Vitest, Playwright, the existing Workbox precache.

**Spec:** `docs/superpowers/specs/2026-12-05-guide-simplify-design.md`. Where the spec says a `printing` flag suspends the step reset, the plan uses a click-only reset instead (Codex plan review: queued toggle events outlive any flag). Same behaviour, without the race. Handoff: `docs/work/guide-simplify.md`.

## Global Constraints

- **Public and safe.** The guide stays public and noindex. It names no date and spoils nothing. The `datesIn` check and the spoiler check in `tests/unit/guide.test.ts` stay.
- **Unchanged behaviour.**
  - The menu link opens a new tab in a browser and the same window in the installed app.
  - The How it works links stay.
  - The guide can be read offline.
- **Where the words live.** The guide's prose and its own controls live in `web/src/lib/guide.ts`. Names of things come from `labels.ts` (`labels`, `copy`, `authCopy`).
- **Length.** Each step has at most 12 words, with markup stripped. The whole guide has fewer than 600 words.
- **Order and tags.** The order is `join, live, tab, plan, phone, password, help`.
  - `join` is tagged first-time.
  - `live` and `tab` are on-the-day.
  - `plan`, `phone` and `password` are optional.
  - `help` has no tag.
- **Target data.** `guideTargets.json` is imported statically. Do not load it at runtime with `fetch`.
- **Screenshot size.**
  - A screenshot shows at the column width (max 360px) and is never shrunk to fit the screen's height.
  - Frame height = `max(240px, 100svh − top bar − header − controls − margins)`, capped at the image's own displayed height.
- **Ports and staging.** Never point a test at 8090, 3000, 8190 or 3100. Staging is read only through `guide-shots.mjs`.
- **Re-shoot approved.** The user approved re-shooting the screenshots on staging on 2026-12-05. The script moves staging's clock for about 2 minutes and then restores it.
- **Gate.**
  - `cd web && npm test && npm run check && npm run test:e2e && npm run test:clock`.
  - Then from the root: `bash scripts/test-hooks.sh`, `python3 -m unittest discover -s scripts -p 'test_*.py'` and `bash scripts/check-compose.sh`.
  - Also `npm run test:sim:offline`. It builds the production shell and runs `tests/sim/{offline,update,guide}.spec.ts`. `npm run test:sim` alone skips the guide test (`tests/browser-config.ts:45`). `offline.spec.ts:3` already fails on `main`.
- **Every task ends green.** Run the web gate before each task's commit: `cd web && npm test && npm run check && npm run test:e2e && npm run test:clock`. Add `npm run test:sim:offline` for Tasks 3–4. Tasks 1–4 do not touch the hooks, the Python scripts or the compose files, so those three checks run once, in Task 5.

## Review Focus

1. **The image loads slowly or fails.**
   - The layout must not jump, and the balloon must not move.
   - The wrapper takes its `aspect-ratio` from the JSON, so the frame never depends on the image loading.
   - Test (Task 4): measure the balloon while the `.webp` request is held, release the request, await `img.decode()` and measure again. Repeat with the request aborted. All three boxes must match.
2. **Rotation or resize while a section is open.**
   - The balloon is placed again. It stays inside the frame, or turns into the caption under it.
   - Test (Task 4): change the viewport 390×844 → 844×390 → 390×844.
3. **Short landscape phone (844×390).**
   - The frame shrinks to its 240px minimum.
   - Next is still reachable by scrolling and does not overlap the balloon.
   - Test: the Task 4 fit test.
4. **Swiping or tapping Next past either end.**
   - A swipe on the last step does not close the section; only the Done button does.
   - A rightward swipe on step 1 does nothing.
   - Test: Task 4.
5. **A hash naming no section.**
   - Examples: `/docs#nope`, or the old `#home` and `#sign-in`.
   - Nothing opens and nothing throws.
   - Test: Task 3.

---

### Task 1: Balloon placement and pan helpers

**Files:**
- Create: `web/src/lib/guideBalloon.ts`
- Test: `web/tests/unit/guideBalloon.test.ts`

**Interfaces:**
- Produces these types:
  - `Rect = { x: number; y: number; width: number; height: number }`
  - `Size = { width: number; height: number }`
  - `Placement = { mode: 'below' | 'above' | 'caption'; left: number; top: number; arrowX: number }`
- Produces `placeBalloon(target: Rect, frame: Size, balloon: Size, gap = 12, inset = 8): Placement`.
  - All values are CSS px in the frame, with the target already panned.
  - `left` and `top` are the balloon's top-left corner.
  - In caption mode, `top = frame.height + gap`.
  - `arrowX` is measured from the balloon's left edge and clamped to `[12, balloon.width − 12]`.
- Produces `panOffset(target: Rect, imageHeight: number, frameHeight: number): number`.
  - It returns how far to move the image up: at least 0, at most `imageHeight − frameHeight`.
  - The goal is the target's centre at the frame's centre.
  - It returns 0 when the image fits the frame.

- [ ] **Step 1: Write the failing tests.** Unless stated otherwise, frame = 300×500 and balloon = 240×80.

  | Case | Input | Expected |
  |---|---|---|
  | Room below | target `{x:20,y:40,width:100,height:40}` | `mode` `'below'`, `top` 92 |
  | Room only above | target `y:430` | `mode` `'above'`, `top` 338 |
  | No room either side | frame 300×200, target `y:60,height:80` | `mode` `'caption'`, `top` 212 |
  | Left edge | target `x:0,width:20` | `left` 8, `arrowX` 12 |
  | Right edge | target at the right edge | `left + 240 ≤ 292` |
  | Taller balloon | target `{x:20,y:300,width:100,height:40}`; with balloon height 80 → `'below'`, with 120 → `'above'` | `'below'`, then `'above'` |

  | `panOffset` input | Expected |
  |---|---|
  | target `{y:1500,height:60}`, image 1688, frame 500 | 1188 (the centre asks 1280; clamped) |
  | target `{y:700,height:60}`, image 1688, frame 500 | 480 |
  | image height 400, frame 500 | 0 |
- [ ] **Step 2: Run** `cd web && npx vitest run tests/unit/guideBalloon.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** both functions. They are pure: no DOM access.
- [ ] **Step 4: Run** the same command, then the web gate. Expected: PASS.
- [ ] **Step 5: Commit**
  - Files: `web/src/lib/guideBalloon.ts`, `web/tests/unit/guideBalloon.test.ts`
  - Message: `feat(guide): balloon placement and pan helpers`

### Task 2: The screenshot script records target rectangles; re-shoot staging

**Files:**
- Modify: `web/scripts/guide-shots-lib.mjs`. Add `toImageRect`, `unionRect` and `rectInside`; remove `badgeFits`.
- Modify: `web/scripts/guide-shots.mjs`. Record targets; drop the badges.
- Create (generated): `web/src/lib/guideTargets.json`
- Regenerate: `web/static/docs/*.webp`
- Test: `web/tests/unit/guideShots.test.ts`

**Interfaces:**
- Produces `toImageRect(box, clip, dpr): Rect`.
  - `box` is `{x, y, width, height}` in CSS px of the viewport.
  - `clip` is a `Rect` in image px, or `undefined` for a full-screen shot.
  - The result is in image px relative to the crop, rounded.
- Produces `unionRect(...rects: Rect[]): Rect`.
- Produces `rectInside(r: Rect, width: number, height: number): boolean`.
- Produces `web/src/lib/guideTargets.json`, shaped `Record<shot, { width, height, targets: Record<key, Rect> }>`. The shots and keys are exactly those in the spec's target table:

  | Shot | Keys |
  |---|---|
  | `join` | name, email, password, continue |
  | `sign-in` | forgot |
  | `forgot` | email, send |
  | `home` | planner, live |
  | `planner` | new-route |
  | `editor` | start, add |
  | `add-stop` | place |
  | `venue` | add |
  | `departure` | departure |
  | `live` | board, stops, chat, tab, bar |
  | `tab` | buttons |

- [ ] **Step 1: Write failing tests** that replace the `badgeFits` tests:
  - `toImageRect({x:10,y:20,width:30,height:40}, {x:4,y:8,width:100,height:100}, 2)` returns `{x:16,y:32,width:60,height:80}`.
  - With no clip, `x` is `box.x * dpr`.
  - `unionRect` returns the smallest rectangle around all its inputs.
  - `rectInside` is true when the rectangle touches the edges, and false when it is 1px over any edge.
- [ ] **Step 2: Run** `npx vitest run tests/unit/guideShots.test.ts`. Expected: FAIL (the exports are missing).
- [ ] **Step 3: Implement the helpers and wire them in.**
  - `save(name, png, { clip, targets })` takes targets in CSS px of the viewport.
  - It converts each target with `toImageRect`, and throws if a target is not `rectInside` the crop.
  - It collects `{ width, height, targets }` per shot. After the last shot, it writes them all as pretty-printed JSON to `../src/lib/guideTargets.json`.
  - Remove `badgeAt` and the code that draws the badges.
  - Locators, per the spec's table:

    | Shot | Target | Element |
    |---|---|---|
    | `join` | password | `#join-password` |
    | `planner` | new-route | `#title` plus the planner form's submit `IconButton` (union) |
    | `editor` | start | the editor's `input[type=time]` plus `board-at` (union) |
    | `home` | planner / live | `nav-plan` / `nav-live` |
    | `editor` | add | the ⊕ the script already clicks (`Add a stop at Naperville`) |
    | `add-stop` | place | the first `★` venue button |
    | `venue` | add | `sheet-add` |
    | `departure` | departure | the `dwell-*` select inside the card |
    | `live` | board / stops / chat / tab / bar | `departure-board` / `route-strip` / `crew-chat` / `tab-drinks` / `tab-bar` |
    | `tab` | buttons | the `drink-*` buttons (union) |

  - Read each target's rectangle before the click that changes the screen.
- [ ] **Step 4: Run** `npx vitest run tests/unit/guideShots.test.ts`, then the web gate. Expected: PASS and 0 errors. The old screenshots are still in place, so the guide's tests still pass.
- [ ] **Step 5: Re-shoot** with `cd web && node scripts/guide-shots.mjs`. The user approved this.
  - **Expected output:**
    - 11 `wrote …webp` lines;
    - `clock: back to …`;
    - exit code 0;
    - `guideTargets.json` lists 11 shots.
  - **Check every image by eye** (Read tool): no badges, no real names, no dates, no Staging badge.
  - **If the clock line is missing or the exit code is 1:** stop and tell the user. Staging's clock may need setting by hand.
- [ ] **Step 6: Commit**
  - Files: both scripts, the test, `web/src/lib/guideTargets.json`, `web/static/docs/*.webp`
  - Message: `feat(guide): screenshot script records target rectangles; re-shoot`

### Task 3: New guide content and the accordion page

**Files:**
- Rewrite the content of `web/src/lib/guide.ts`, keeping the rules in its header comment.
- Rewrite `web/src/routes/docs/+page.svelte` as the accordion. For now, each section's steps are a plain numbered list.
- Modify `web/tests/unit/guide.test.ts`.
- Modify `web/tests/e2e/guide.spec.ts`. Replace the two contents tests; keep the menu, How it works, Bulletin and short-phone tests.
- Modify `web/tests/e2e/layoutSweep.spec.ts` (the guide line).
- Modify `web/tests/sim/guide.spec.ts`.
- Modify `CLAUDE.md`, Conventions: "The one exception is the family guide's prose and its own controls at `/docs`…".

**Interfaces:**
- Consumes `guideTargets.json` (Task 2) and the existing `parseRich`.
- Produces, in `guide.ts`:
  - the types `GuideTag`, `GuideStep` and `GuideSection`, exactly as in the spec's Data model;
  - `guideTitle`;
  - `guideUi = { lead: string; tags: Record<GuideTag, string>; back: string; next: string; done: string; stepOf: (n: number, m: number) => string; trouble: string; shotAlt: Record<string, string> }`, where `stepOf(3, 7) === '3 of 7'`;
  - `guide: GuideSection[]`;
  - `wordsIn(s: string): number`, which counts the words after `parseRich`, split on whitespace.
- Produces, on the page, these test ids:
  - `guide-section-<id>` on the `<details>`;
  - `guide-summary-<id>`;
  - `guide-tag-<id>`;
  - `guide-steps-<id>`, the plain `<ol>` of step texts. Task 4 turns it into the print list.

- [ ] **Step 1: Write the failing tests.**
  - **Unit tests.** Keep the existing tests: `parseRich`, `datesIn`, says no date, spoils nothing, noindex. The helper that gathers everything the page renders must now include `guideUi`. Add:
    - The ids are `['join','live','tab','plan','phone','password','help']`.
    - The tags are `['first-time','on-the-day','on-the-day','optional','optional','optional',undefined]`.
    - Every step text has `wordsIn ≤ 12`.
    - The total `wordsIn` of the title, lead, every step, trouble line, bullet and list item is under 600.
    - No step has a `target` without a `shot`.
    - Every `shot` is in `guideTargets.json` and exists as `static/docs/<shot>.webp`.
    - Every `target` exists under its shot, and `rectInside` holds for it.
    - `phone` contains "It's just an icon. You can remove it any time, like any other app.", "then **Add**" and "from the new icon".
    - Nothing matches `/\binstall(ed)? the app\b|\bPWA\b/i`.
    - `help` does not match `/send when/i` and does match `/try again/i`.
    - `guideUi.shotAlt` covers every shot.
  - **E2E tests** (`guide.spec.ts`):
    - Signed out, `/docs` has 7 `details`, none of them `open`.
    - Each `guide-tag-<id>` shows its `guideUi.tags` word; `help` shows none.
    - Opening `live` closes `join`. This still holds after removing every `name` attribute with `page.evaluate`, which checks the script fallback.
    - `/docs#password` opens `password`.
    - `/docs#nope` and `/docs#home` leave every section closed, with no `pageerror`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/guide.test.ts` and `npx playwright test tests/e2e/guide.spec.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Write `guide.ts`** with the spec's Copy, verbatim.
  - Take every name through `labels`, `copy` or `authCopy`, for example `` `Tap [[${authCopy.continue}]].` ``.
  - Names to take this way: `L.firstWarning`, `L.leaveNow`, `L.lockedItinerary`, `L.userRoster`, `L.drinkLog`, `L.broadcast`, `copy.gotIt`, `copy.undoDrink`, `copy.addThisStop`, `copy.go`, `copy.nogo`, `copy.forgotPassword`, `copy.emailMeLink`, `copy.setPassword`, `copy.sendAgain`, `copy.confirmCode`, `copy.signIn`.
  - Card steps carry the spec's emoji in `icon`.
  - Update the CLAUDE.md sentence.
- [ ] **Step 4: Rewrite `+page.svelte`.**
  - The page shows the title and `guideUi.lead`.
  - Each section is a `<details name="guide" id={s.id}>`.
  - Its `<summary>` holds the title, the tag chip and a chevron.
  - Below the summary: `guide-steps-<id>`, the Trouble? line, the bullets and the lists.
  - A `toggle` listener is the fallback for phones that ignore `name`. It reads the element's **current** `open` property, not `event.newState`: if the element is open now, it closes every other section. It never touches step state. Toggle events are queued, so one can arrive after the DOM has moved on; reading the live state keeps a late event harmless.
  - On mount and on `hashchange`, open the section matching the hash, if there is one, and scroll to it.
  - Drop the `.contents`, `.num` and `.back` styles and markup. Keep the print colours.
- [ ] **Step 5: Update the other tests.**
  - `layoutSweep.spec.ts`: the guide line's `ready` becomes `guide-summary-join`.
  - `tests/sim/guide.spec.ts`:
    1. Keep the existing setup: install the worker from `/login`, go offline, open `/docs` in a fresh page.
    2. Open `live` through its summary.
    3. In the page, `fetch` every `/docs/<shot>.webp` named in `guideTargets.json`. Each must be `ok`, and `createImageBitmap(await r.blob())` must succeed.
- [ ] **Step 6: Run** the web gate and `npm run test:sim:offline`. Expected: PASS and 0 errors, apart from `offline.spec.ts:3`, which already fails on `main`.
- [ ] **Step 7: Commit**
  - Files: `web/src/lib/guide.ts`, `web/src/routes/docs/+page.svelte`, the four test files, `CLAUDE.md`
  - Message: `feat(guide): shorter, tagged guide in collapsed sections`

### Task 4: The one-step-at-a-time walkthrough, print and focus

**Files:**
- Create: `web/src/lib/components/GuideWalkthrough.svelte`
- Modify: `web/src/routes/docs/+page.svelte`. The walkthrough replaces the plain list; add step state, print handling and Done.
- Modify: `web/tests/e2e/guide.spec.ts` and `web/tests/e2e/layoutSweep.spec.ts`

**Interfaces:**
- Consumes:
  - `placeBalloon` and `panOffset` (Task 1);
  - `guideTargets.json` (Task 2);
  - `guide`, `guideUi` and `GuideSection` (Task 3), plus Task 3's test ids and its `toggle` and hash handling;
  - `parseRich`.
- Produces `GuideWalkthrough`, with props `{ section: GuideSection; step: number /* $bindable, 0-based */; ondone: () => void }`.
- Produces these test ids: `walk-frame`, `walk-image`, `walk-ring`, `walk-balloon`, `walk-card`, `walk-back`, `walk-next`, `walk-count`, and `walk-print`, the print-only `<ol>` that replaces `guide-steps-<id>`.

- [ ] **Step 1: Write the failing e2e tests.**
  - **Stepping through Get on board:**
    1. Open `join`: `walk-count` reads "1 of 7", and `walk-card` shows the first step's text.
    2. Next: "2 of 7", and `walk-balloon` and `walk-ring` are visible.
    3. Back: "1 of 7".
    4. Next six times: `walk-next` reads "Done".
    5. Press Done: `join` closes, and `guide-summary-join` has focus.
  - **Keyboard only:**
    1. Focus `guide-summary-join` and press Enter.
    2. Tab to `walk-next` and press Enter seven times.
    3. The section closes, with focus on its summary.
  - **Print:**
    1. Open `live` and press Next twice.
    2. Switch to print (`emulateMedia({ media: 'print' })`) and dispatch `beforeprint`. All 7 sections are open, and every `walk-print` is visible with its section's step texts. No `walk-image` and no `walk-next` is visible.
    3. Dispatch `afterprint` and switch back to `screen`. Wait two animation frames and a `setTimeout(0)`, so queued toggle events have run. Only `live` is open, and `walk-count` reads "3 of 5".
  - **Swipe:**
    - Dragging 80px leftward over `walk-frame` moves to the next step.
    - The same drag on the last step changes nothing, and the section stays open.
    - A rightward drag on step 1 changes nothing.
  - **Fit:**
    - At 375×548 and at 390×844, check `live` step 1 and step 5, after `walk-frame.scrollIntoViewIfNeeded()`.
    - `walk-ring`, `walk-balloon` and `walk-next` are all in the viewport.
    - `walk-image` is at least 300px wide.
    - At 844×390, `walk-next` is reachable after scrolling, and its box does not overlap `walk-balloon`.
  - **Slow image:**
    1. Route `**/docs/live.webp` to a handler that holds the request until the test releases it.
    2. Open `live`, go to step 3, wait for two animation frames, and record the `walk-balloon` box.
    3. Release the request (`route.continue()`) and `await walk-image.evaluate(img => img.decode())`. Record the box again.
    4. Reload with the route set to `route.abort()`, open `live`, go to step 3, and record a third box.
    5. All three boxes match within 1px. The image is created only when its section opens, so a held request never blocks the page's `load`.
  - **Resize:**
    1. Open `live` and go to step 5.
    2. Switch the viewport to 844×390, then back to 390×844.
    3. Each time, `walk-balloon` lies inside `walk-frame` or directly below it.
- [ ] **Step 2: Run** `npx playwright test tests/e2e/guide.spec.ts`. Expected: the new tests FAIL; Task 3's tests and the kept tests pass.
- [ ] **Step 3: Implement `GuideWalkthrough.svelte`.**
  - **Frame:**
    - The frame's width is the column, capped at 360px.
    - The image wrapper's `aspect-ratio` comes from `guideTargets[shot]`.
    - Scale = wrapper width ÷ the JSON width.
    - Frame height = `min(scaled image height, max(240, innerHeight − topBar − 56 − 72 − 24))`.
    - `topBar` is `--top-bar`, read from `main`, falling back to 64.
  - **Pan:** `translateY(-panOffset(…))`, using the scaled values, with a 200ms ease.
  - **Ring:** drawn on the scaled, panned target.
  - **Balloon:**
    1. Render it.
    2. Measure the balloon and the frame with `ResizeObserver`.
    3. Position it with `placeBalloon`.
  - **Card steps:** `walk-card` shows the icon and the text, about 200px tall.
  - **Controls:**
    - Back is disabled on the first step.
    - The count uses `guideUi.stepOf`.
    - Next becomes Done on the last step. Done calls `ondone`.
  - **Swipe:** pointer events, triggered by more than 40px of horizontal movement. It never wraps, and does nothing at the ends.
  - **Keys:** ArrowLeft and ArrowRight work while focus is inside the walkthrough.
  - **Screen reader:** the step text sits in an `aria-live="polite"` region.
  - **Print:** `walk-print` is the `<ol>` of every step, rendered through `parseRich`. It shows only in `@media print`; the frame, card and controls are hidden there.
- [ ] **Step 4: Update the page.**
  - Show `GuideWalkthrough` for every section that has steps.
  - Hold the state: `steps: Record<id, number>` and `remembered` (the section open before printing).
  - **Step 1 on open comes from the reader's own click, not from `toggle`.** A `click` handler on each `<summary>` (Enter and Space on a summary also fire `click`) sets `steps[id] = 0` when its section is closed at that moment. Opening a section from code (print, hash) fires no click, so it never resets. Svelte cannot tell a reader's toggle from one made by code, and the browser queues toggle events: a late one after print could otherwise reset Live from step 3 to step 1.
  - `ondone` closes the section and focuses its summary.
  - `beforeprint` and `afterprint` follow the spec's Print section:
    - **Before printing:** remember the open section; remove `name` from every section; open all. The steps stay untouched in `steps`.
    - **After printing:** close all; restore the names; reopen the remembered section. Late toggle events from printing find only that section open, so the Task 3 handler closes nothing it shouldn't.
- [ ] **Step 5: Layout sweep.** Add two lines: `guide, join step 2` (open join, press Next) and `guide, live step 5`.
- [ ] **Step 6: Run** the web gate and `npm run test:sim:offline`. Expected: PASS and 0 errors, apart from `offline.spec.ts:3`.
- [ ] **Step 7: Check the printout by eye.**
  1. Write a scratch Playwright script against the e2e server: open `/docs` and dispatch `beforeprint`.
  2. Save `page.pdf({ path: '<scratchpad>/guide.pdf' })`.
  3. Read the PDF. Expected: every section, numbered steps, no images, no buttons, black on white.
- [ ] **Step 8: Commit**
  - Files: `web/src/lib/components/GuideWalkthrough.svelte`, `web/src/routes/docs/+page.svelte`, `web/tests/e2e/guide.spec.ts`, `web/tests/e2e/layoutSweep.spec.ts`
  - Message: `feat(guide): one-step-at-a-time walkthroughs`

### Task 5: Full gate and handoff update

**Files:**
- Modify: `docs/work/guide-simplify.md` (status)

- [ ] **Step 1: Run the full gate** from Global Constraints. Expected: all green.
  - Failures already known on `main` are allowed: sim `offline.spec.ts:3`, and the `password.spec:54` flake.
  - Re-run a flaky test once. Name any failure in the report.
- [ ] **Step 2: Update the handoff status.**
  - Record that the work is built, and the gate result.
  - Still to do:
    - the user checks the guide on a real older phone;
    - staging deploy (ask first);
    - merge and production (the user's call).
- [ ] **Step 3: Commit.** Message: `docs(work): guide simplify built`
