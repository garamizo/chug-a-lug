# Family Guide at /docs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A public, phone-first guide page at `/docs` with real screenshots, reachable from the ☰ menu and the sign-in/join pages, readable offline, printable, and hidden from search engines.

**Architecture:** A client-rendered SvelteKit page outside `(app)` that renders a typed content module (`$lib/guide.ts`) with a tiny inline markup (`**bold**`, `[[Button]]`). Screenshots are WebP files in `web/static/docs/`, produced by a committed Playwright script against staging. A site-wide `noindex` meta goes in `app.html`.

**Tech Stack:** SvelteKit 2 / Svelte 5 runes, @vite-pwa/sveltekit (Workbox), Playwright, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-05-family-guide-design.md`

## Global Constraints

- Address `/docs`, public (no sign-in redirect), `<meta name="robots" content="noindex, nofollow">` in `web/src/app.html`; no `robots.txt`; no prerendering.
- No date anywhere: no month or weekday names in the guide's text; no date, day countdown or "Sat, Dec 26" chip legible in any screenshot.
- No spoilers: never mention or show Closing Time, the highlight reel, Golden Spikes, awards, laurels or rankings. The Crew Board is "shows everyone's Tab".
- Step 4 heading is exactly **"Add the app to your phone"**, with "It's just an icon. You can remove it any time, like any other app." Never "install", "PWA" or "home screen" as a heading.
- Screenshot names: staging draft "Test" → **"Naperville Noodles & Tacos"**, author "Test" → **"Sam"**, "Example Route" → **"Downtown Classic"**, the Conductor "Gui" → **"Bob"**. The real route keeps its name and stops.
- "Guide" in the ☰ menu: `target="_blank"` in a browser tab, same window in the installed app.
- "How it works" on `/login` and `/join`: always a new tab.
- Screenshots: WebP under `web/static/docs/`, each ≤ ~150 KB, 390 × 844 viewport at device scale 2, dark scheme.
- The screenshot script never creates or revokes a real join link, never writes to staging (except moving the clock and always returning it to `follow`), and refuses production hosts and ports (8090, 3000, `chugalug.app` without `staging.`).
- Guide prose lives only in `web/src/lib/guide.ts` (the one exception to the `labels.ts` rule); app names inside it come from `labels`/`copy`; new short strings go in `labels.ts` with README UI-glossary rows.
- Fixed test ports (CLAUDE.md): never run two suites at once, across worktrees.

## Review Focus

- **A guide opened offline in a fresh tab** must render with its images, not a browser error. Pinned by Task 4's test.
- **A half-typed join form** must survive tapping How it works. Pinned in Task 3 (the link opens a new tab; the test checks the original page's fields).
- **The Conductor using the ☰ menu on `/docs`** must reach a working Bulletin composer, not a no-op. Pinned in Task 3.
- **A guide opened from the installed app** must stay in the app (same window). Pinned in Task 3 by emulating `navigator.standalone`.
- **A future edit that adds a date or a spoiler word** to the guide must fail a test. Pinned by Task 2's content test; screenshots are covered by the by-eye check in Task 1.

## File Structure

- `web/scripts/guide-shots.mjs`: captures the screenshots from staging (new).
- `web/static/docs/*.webp`: the eleven screenshots (new).
- `web/src/lib/guideText.ts`: `parseRich` for the guide's inline markup (new).
- `web/src/lib/guide.ts`: the guide's sections (new).
- `web/src/routes/docs/+page.svelte`: the page and its print styles (new).
- `web/src/lib/standalone.ts`: `isStandalone()` (new).
- `web/src/app.html`: the noindex meta.
- `web/src/lib/components/AppMenu.svelte`: the Guide item, and Post Bulletin from outside the app.
- `web/src/routes/login/+page.svelte`, `web/src/routes/join/+page.svelte`: How it works links.
- `web/src/lib/labels.ts`, `README.md` (UI glossary), `CLAUDE.md` (Conventions).
- Tests: `web/tests/unit/guide.test.ts`, `web/tests/e2e/guide.spec.ts`, one line in `web/tests/e2e/layoutSweep.spec.ts`, `web/tests/sim/guide.spec.ts` plus the testMatch in `web/tests/browser-config.ts`.

---

### Task 1: Screenshot script and images

Tooling, not product code: no TDD cycle. Its check is running it and looking at every image.

**Files:**
- Create: `web/scripts/guide-shots.mjs`
- Create: `web/static/docs/{join,sign-in,forgot,home,planner,editor,add-stop,venue,departure,live,tab}.webp`

**Interfaces:**
- Produces: the eleven files above (Task 2 references them by these names). `live.webp` carries red numbered badges 1–5 on, in order: the departure board, the route strip, the crew chat heading, the tab bar's Tab item, the tab bar's Live item.

- [ ] **Step 1: Write `web/scripts/guide-shots.mjs`**

Run as `node web/scripts/guide-shots.mjs` from `web/`. A working prototype of this flow exists at `/tmp/claude-1000/s/212787663992/scratchpad/shots.mjs` (if still present); it is a starting point, not a spec. Decisions it must follow:
- Targets `https://staging.chugalug.app` (web) and `http://127.0.0.1:8190` (PocketBase). Exits non-zero before doing anything if either is a production host or port.
- Reads `PB_ADMIN_EMAIL`, `STAGING_PB_ADMIN_PASSWORD` from the repo-root `.env`. Superuser token → `POST /api/collections/users/impersonate/{id}` (duration 3600) for staging's users "Test" (crew) and "Gui" (Conductor, clock only); sign in by setting the `pb_auth` cookie `{token, record}` on the web origin.
- Browser: Chromium, viewport 390 × 844, deviceScaleFactor 2, `isMobile`, `hasTouch`, `colorScheme: 'dark'`, `timezoneId: 'America/Chicago'`, `serviceWorkers: 'block'`.
- An init stylesheet hides `[data-testid=rehearsal-badge]`, every date and day countdown (the home ticket's date line and day count, the "Sat, Dec 26" chip on route headers), and any Golden Spike, milestone or laurel element. Find the selectors in `Ticket.svelte`, `ItineraryView.svelte`, `CrewChat.svelte` and the Crew Board page.
- `page.route` on PocketBase record reads rewrites JSON field values (recursively): `title` "Test" → "Naperville Noodles & Tacos", "Example Route" → "Downtown Classic"; `name` "Test" → "Sam", "Gui" → "Bob". Exact-value matches only, never substring replace.
- Join shot: intercept the request that `checkJoinLink` (`$lib/pb`) makes and fulfil it with a valid response, and open `/join#<32 letters/digits>` (`tokenFromHash` in `$lib/signup` takes exactly 32 alphanumerics), so the form shows. No call to `/api/crawl/invite`.
- No real people's content in any shot: intercept record reads for `chat_messages`, `media`, `drink_entries`, `reactions`, `broadcasts`, `comments` and `stop_photos`-style user uploads and fulfil them with empty lists, and hide Freight strips and pinned Bulletins by CSS. Live keeps the Crew chat heading and chat box (the badge targets them) with its empty-state line.
- Live shots: as the Conductor, `POST /api/sim/clock` `{action:'seek', at:'2026-12-26T16:40:00Z'}` then `{action:'pause'}` (each with the current `expectedRevision` from `GET /api/sim/clock`); capture; in `finally`, restore with `restoreClock()`: read a fresh revision, `POST {action:'follow'}`, retry up to 5 times 1 s apart on 409 (stale revision or `simClockBusy`), then `GET` and require `rate === 1` and `eventNow` within 60 s of the wall clock. On failure exit non-zero and print: "Staging's clock is not following real time. Sign in to staging as the Conductor, open Railroad Time and press Follow real time." Log the confirmed `eventNow`.
- Images: Playwright PNG buffers → crop, badges and WebP (quality ~0.82) by drawing onto a `<canvas>` in a blank page and `toDataURL('image/webp', q)`, so no new dependency. Badge positions come from element bounding boxes, not hard-coded pixels.
- Shots and crops: `join` (form, trimmed below the card), `sign-in`, `forgot` (via the Forgot password? link), `home` (gold ticket through the Live row; Closing Time row and greeting cropped out), `planner` (`/plan` list), `editor` (`/plan/<Test draft id>/edit`), `add-stop` (tap "Add a stop at Naperville"), `venue` (tap the first venue card's details sheet, cropped to the sheet), `departure` (cropped to the second stop card with its Departure select), `live` (`/live`, badges), `tab` (Tab sheet open, cropped to the sheet).

- [ ] **Step 2: Run it**

Run: `cd web && node scripts/guide-shots.mjs`
Expected: eleven "wrote web/static/docs/<name>.webp" lines and "clock: following real time <today's date>".

- [ ] **Step 3: Check every image by eye**

Open each WebP (the Read tool shows images). Fail and fix the script if any image shows: a legible date or day count; "Closing Time", a spike, laurel or award; the names "Gui", "Test", "Lauren" or any real person's name; the Staging badge; a blank or half-loaded screen. Check sizes: `ls -l web/static/docs` shows each ≤ ~150 KB.

- [ ] **Step 4: Confirm staging is back to real time**

Run: `curl -s -H "Authorization: <conductor token>" https://staging.chugalug.app/api/sim/clock` (or read the script's last log line).
Expected: `rate` 1 and `eventNow` within a minute of now.

- [ ] **Step 5: Commit**

```bash
git add web/scripts/guide-shots.mjs web/static/docs/*.webp
git commit -m "feat(guide): staging screenshot script and phone screenshots"
```

---

### Task 2: Guide content, page and noindex

**Files:**
- Create: `web/src/lib/guideText.ts`, `web/src/lib/guide.ts`, `web/src/routes/docs/+page.svelte`
- Modify: `web/src/app.html`, `CLAUDE.md` (Conventions), `web/tests/e2e/layoutSweep.spec.ts`
- Test: `web/tests/unit/guide.test.ts`, `web/tests/e2e/guide.spec.ts`

**Interfaces:**
- Consumes: the image names from Task 1.
- Produces:
  - `type Rich = { kind: 'text' | 'bold' | 'button'; text: string }` and `parseRich(s: string): Rich[]` in `$lib/guideText`. `**x**` → bold, `[[x]]` → button, everything else text; unmatched markers stay literal text.
  - `datesIn(text: string): string[]` in `$lib/guideText`: every date-like match. Prohibited forms: weekday and month names in any case (full names; three-letter abbreviations only when capitalised, so "sun" and "dec" inside words pass), except "may", which counts only as "May" followed by a number or after "in"; ISO dates `\d{4}-\d{1,2}-\d{1,2}`; slash dates `\d{1,2}/\d{1,2}`; ordinals `\d{1,2}(st|nd|rd|th)`. The examples in Step 1 are the contract.
  - In `$lib/guide`: `type GuideImage = { src: string; alt: string; wide?: boolean }`, `type GuideSection = { id: string; title: string; intro?: string[]; steps?: string[]; bullets?: string[]; tips?: string[]; legend?: string[]; images?: GuideImage[]; subsections?: GuideSection[] }` and `export const guide: GuideSection[]`. `src` is a path like `/docs/live.webp`. `legend` items render as a numbered list matching the badges.
  - Section ids, in order: `join`, `sign-in`, `password`, `phone`, `home`, `plan`, `live`, `tab`, `help`.
  - Page test ids: `guide-contents` (the contents `<nav>`), `guide-section-<id>` (each `<section>`).

- [ ] **Step 1: Write the failing unit tests** in `web/tests/unit/guide.test.ts`

```ts
import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { datesIn, parseRich } from '../../src/lib/guideText';
import { guide } from '../../src/lib/guide';
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

it('parseRich splits bold and buttons', () => {
  expect(parseRich('Tap [[Continue]] then **wait**.')).toEqual([
    { kind: 'text', text: 'Tap ' }, { kind: 'button', text: 'Continue' },
    { kind: 'text', text: ' then ' }, { kind: 'bold', text: 'wait' }, { kind: 'text', text: '.' }]);
});
it('parseRich leaves an unmatched marker as text', () => {
  expect(parseRich('a ** b')).toEqual([{ kind: 'text', text: 'a ** b' }]);
});
it('sections are the agreed ones, in order', () => {
  expect(guide.map((s) => s.id)).toEqual(['join', 'sign-in', 'password', 'phone', 'home', 'plan', 'live', 'tab', 'help']);
});
it.each(['Saturday', 'saturday', 'December 26', 'december', 'Sat, Dec 26', 'Dec 26', '2026-12-26', '12/26', '26/12', 'the 26th', 'in May', 'May 3'])
  ('datesIn finds %s', (t) => { expect(datesIn(`see you ${t}!`)).not.toEqual([]); });
it.each(['you may need help', 'Decide later', 'the sun is out', 'Tap Sat-nav', '8 to 64 letters', '6-digit code', '30 minutes'])
  ('datesIn ignores %s', (t) => { expect(datesIn(t)).toEqual([]); });
it('says no date', () => { expect(datesIn(JSON.stringify(guide))).toEqual([]); });
it('spoils nothing', () => {
  expect(JSON.stringify(guide)).not.toMatch(/closing time|highlight reel|golden spike|spike|award|laurel|hall of fame|scoreboard|prize|ranking/i);
});
it('step 4 keeps the agreed wording', () => {
  const phone = guide.find((s) => s.id === 'phone')!;
  expect(phone.title).toBe('Add the app to your phone');
  expect(JSON.stringify(phone)).toContain("It's just an icon. You can remove it any time, like any other app.");
  expect(JSON.stringify(guide)).not.toMatch(/\binstall(ed)? the app\b|\bPWA\b/i);
});
it('every image exists', () => {
  for (const img of guide.flatMap((s) => [s, ...(s.subsections ?? [])]).flatMap((s) => s.images ?? []))
    expect(existsSync(new URL(`../../static${img.src}`, import.meta.url)), img.src).toBe(true);
});
it('app.html tells search engines to stay away', () => {
  expect(read('../../src/app.html')).toContain('<meta name="robots" content="noindex, nofollow"');
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd web && npx vitest run tests/unit/guide.test.ts`
Expected: FAIL (cannot resolve `$lib/guideText` / `$lib/guide`).

- [ ] **Step 3: Implement `parseRich` in `$lib/guideText.ts` and the content in `$lib/guide.ts`; add the meta to `app.html`**

The wording follows the reviewed PDF at `~/Documents/chugalug-family-guide/guide.html` (sections 1–7 and Quick help), with these changes:
- No date: "on the day of the crawl", never the date; the cover's date pill is gone.
- Step 4: the heading above, the reassurance line, iPhone (Safari → Share → **Add to Home Screen**) and Android (Chrome → ⋮ → **Add to Home screen** or **Install app**) steps, then: "The app keeps working where signal is spotty, once you've opened it with signal. On iPhone the icon keeps its own copy, so open it once from the icon, with signal, before the day."
- Section 1 adds: "Tap How it works on the join page to open this guide without losing what you typed."
- App names (Route Planner, Live, The Route, Crew Board, Tab, Bulletin, Got it, Highball, Cheers, Pass, Last Call, All Aboard, Layover, Board at) are interpolated from `labels`/`copy`, not typed.
- `live` carries `legend` (five items, in badge order) and the image `/docs/live.webp`. `plan` uses `subsections` for "Add stops" and "How long to stay".

- [ ] **Step 4: Run the unit tests**

Run: `cd web && npx vitest run tests/unit/guide.test.ts`
Expected: PASS (all, including the `datesIn` examples).

- [ ] **Step 5: Write the failing e2e tests** in `web/tests/e2e/guide.spec.ts`

```ts
test('the guide opens signed out', async ({ page }) => {
  await page.goto('/docs');
  await expect(page).toHaveURL(/\/docs$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByTestId('guide-contents').getByRole('link')).toHaveCount(9);
});
test('a contents link jumps to its section', async ({ page }) => {
  await page.goto('/docs');
  await page.getByTestId('guide-contents').getByRole('link', { name: guide.find((s) => s.id === 'live')!.title }).click();
  await expect(page).toHaveURL(/#live$/);
  await expect(page.getByTestId('guide-section-live').getByRole('heading').first()).toBeInViewport();
});
test('the guide served before any script says noindex', async ({ request }) => {
  expect(await (await request.get('/docs')).text()).toContain('<meta name="robots" content="noindex, nofollow"');
});
```
And in `layoutSweep.spec.ts`, one signed-out state for `/docs` whose `ready` is `page.getByTestId('guide-contents')`.

- [ ] **Step 6: Run them to see them fail**

Run: `cd web && npx playwright test tests/e2e/guide.spec.ts tests/e2e/layoutSweep.spec.ts -g "guide|docs"`
Expected: FAIL (`/docs` redirects or 404s).

- [ ] **Step 7: Implement `web/src/routes/docs/+page.svelte`**

Renders `guide` with `parseRich` (bold → `<strong>`, button → a span styled like the app's yellow button). `<svelte:head><title>` "How Chug-a-Lug works". Title and one-line intro, the `guide-contents` nav, each section as `<section id={id} data-testid="guide-section-{id}">` with an `<h2>`, steps as `<ol>`, bullets as `<ul>`, tips as boxes, images (max-width 320 px, centred, `loading="lazy"`, the given alt) below the text on a phone and beside it from ~720 px, a "Back to contents" link. Body text ≥ 17 px. An `@media print` block: dark text on white, hide the site header, footer and back links, `break-inside: avoid` on each section's figure. Add a sentence to `CLAUDE.md`'s Conventions: the guide's prose lives in `web/src/lib/guide.ts`, the one exception to the `labels.ts` rule.

- [ ] **Step 8: Run the tests**

Run: `cd web && npx vitest run tests/unit/guide.test.ts && npx playwright test tests/e2e/guide.spec.ts tests/e2e/layoutSweep.spec.ts && npm run check`
Expected: all pass, `svelte-check` 0 errors 0 warnings.

- [ ] **Step 9: Check the page and its printout by eye**

Screenshot `/docs` at 390 px and at 1024 px, and `page.pdf()` of it (Playwright, Letter). Look at each: readable on a phone, images beside the text on the wide screen, the print version dark text on white with no header, no date, no spoiler.

- [ ] **Step 10: Commit**

```bash
git add web/src/lib/guideText.ts web/src/lib/guide.ts web/src/routes/docs/+page.svelte web/src/app.html CLAUDE.md web/tests/unit/guide.test.ts web/tests/e2e/guide.spec.ts web/tests/e2e/layoutSweep.spec.ts
git commit -m "feat(guide): the family guide at /docs, hidden from search engines"
```

---

### Task 3: Entry points

**Files:**
- Create: `web/src/lib/standalone.ts`
- Modify: `web/src/lib/components/AppMenu.svelte`, `web/src/routes/login/+page.svelte`, `web/src/routes/join/+page.svelte`, `web/src/lib/labels.ts`, `README.md`
- Test: `web/tests/e2e/guide.spec.ts`

**Interfaces:**
- Consumes: `/docs` from Task 2.
- Produces: `isStandalone(): boolean` in `$lib/standalone` (`matchMedia('(display-mode: standalone)').matches || navigator.standalone === true`; `false` when `window` is undefined). Labels: `copy.guide = 'Guide'`, `copy.howItWorks = 'How it works'`. Test ids: `menu-guide`, `how-it-works`.

- [ ] **Step 1: Write the failing e2e tests** (append to `guide.spec.ts`; use the helpers `login`, `inviteLink`, `openHome`)

```ts
test('Guide in the menu opens a new tab in a browser', async ({ page }) => {
  await login(page, 'Guide Reader', CREW); await openHome(page, 'Guide Reader');
  await page.getByTestId('menu').click();
  await expect(page.getByTestId('menu-guide')).toHaveAttribute('href', '/docs');
  await expect(page.getByTestId('menu-guide')).toHaveAttribute('target', '_blank');
});
test('Guide in the installed app stays in the app', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await login(page, 'Guide Reader', CREW); await openHome(page, 'Guide Reader');
  await page.getByTestId('menu').click();
  await expect(page.getByTestId('menu-guide')).not.toHaveAttribute('target', /.+/);
});
test('How it works on sign in opens a new tab', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByTestId('how-it-works')).toHaveAttribute('target', '_blank');
});
test('a half-filled join form survives How it works', async ({ page, context }) => {
  await page.goto(await inviteLink());
  await page.locator('#name').fill('Aunt May'); // the join form's name input
  const [guideTab] = await Promise.all([context.waitForEvent('page'), page.getByTestId('how-it-works').click()]);
  await expect(guideTab).toHaveURL(/\/docs/);
  await expect(page.locator('#name')).toHaveValue('Aunt May');
});
test('the Conductor can post a Bulletin from the guide', async ({ page }) => {
  await login(page, 'Guide Conductor', ADMIN);           // creates the Conductor first:
  await seedLockedCrawl(/* owner: that Conductor, as bulletins.spec.ts does */); // seedLockedCrawl needs an owner
  await page.goto('/docs');
  await page.getByTestId('menu').click(); await page.getByTestId('menu-bulletin').click();
  await expect(page).toHaveURL(/\/live/);
  const sheet = page.getByTestId('bulletin-sheet');
  await expect(sheet).toBeVisible();
  // fill and send as bulletins.spec.ts does, then:
  await expect(page.getByText('Guide bulletin test')).toBeVisible(); // the posted Bulletin is pinned
});
```
Match `inviteLink`, `seedLockedCrawl` and the join form's fields to their real signatures in `tests/e2e/helpers.ts` and `join.spec.ts`; if the Bulletin composer is only offered on the event day, pin the browser clock as `bulletins.spec.ts` does.

- [ ] **Step 2: Run them to see them fail**

Run: `cd web && npx playwright test tests/e2e/guide.spec.ts`
Expected: the new five FAIL (no `menu-guide`, no `how-it-works`, Bulletin stays on `/docs`).

- [ ] **Step 3: Implement**

- `AppMenu.svelte`: a "Guide" item as an `<a class="item" href="/docs" data-testid="menu-guide">`, `target="_blank" rel="noopener"` unless `isStandalone()`; clicking it closes the menu. Post Bulletin: inside `(app)` (`page.route.id` starts with `/(app)`) keep `onclose(); oncompose();`. Outside it, `onclose()`, then `await goto('/live')`, and only after it resolves call `oncompose()`: `(app)/+layout.svelte` sets `liveDay.composing = false` in `afterNavigate`, so opening first would be undone by the navigation. If `goto` throws, leave `composing` false.
- `/login` and `/join`: below the form, `<a href="/docs" target="_blank" rel="noopener" data-testid="how-it-works">{copy.howItWorks}</a>`, quiet styling like the "Need a seat?" line. On `/join`, in every step (form and code).
- `labels.ts`: `guide`, `howItWorks`. README UI glossary: rows for **Guide** (`/docs`; the menu item; same window inside the installed app) and **How it works** (the link on Sign in and Sign up, new tab).

- [ ] **Step 4: Run the tests**

Run: `cd web && npx playwright test tests/e2e/guide.spec.ts tests/e2e/login.spec.ts tests/e2e/join.spec.ts tests/e2e/bulletins.spec.ts && npm test && npm run check`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/standalone.ts web/src/lib/components/AppMenu.svelte web/src/routes/login/+page.svelte web/src/routes/join/+page.svelte web/src/lib/labels.ts README.md web/tests/e2e/guide.spec.ts
git commit -m "feat(guide): Guide in the menu, How it works on sign in and join"
```

---

### Task 4: The guide works offline

**Files:**
- Create: `web/tests/sim/guide.spec.ts`
- Modify: `web/tests/browser-config.ts` (production `testMatch` gains `guide`)

**Interfaces:**
- Consumes: `/docs`, `guide-contents`, `guide-section-live` from Task 2; images from Task 1.

- [ ] **Step 1: Write the test**

```ts
test('a phone that opened the app reads the guide with no signal', async ({ page, context }) => {
  await page.goto('/login'); // any app page installs the worker; the guide itself was never opened
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  const fresh = await context.newPage();
  const res = await fresh.goto('/docs');
  expect(res?.fromServiceWorker()).toBe(true);
  await fresh.getByTestId('guide-contents').getByRole('link').nth(6).click(); // Live
  await expect(fresh.getByTestId('guide-section-live').getByRole('heading').first()).toBeInViewport();
  const imgs = fresh.locator('main img');
  const count = await imgs.count();
  expect(count).toBe(11); // every screenshot from Task 1, subsections included
  for (let i = 0; i < count; i++) {
    const img = imgs.nth(i);
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { message: await img.getAttribute('src') ?? '' }).toBe(true);
  }
  await context.setOffline(false);
});
```

- [ ] **Step 2: Run it**

Run: `cd web && npm run test:sim:offline`
Expected: `guide.spec.ts` passes. If it fails because an image or script is not precached, fix the cause (WebP is in `globPatterns`; check the generated `build/client/sw.js` manifest lists `docs/*.webp`), not the test. `offline.spec.ts:6` fails on `main` too ("Synchronized" vs a time); report it, do not fix it here.

- [ ] **Step 3: Commit**

```bash
git add web/tests/sim/guide.spec.ts web/tests/browser-config.ts
git commit -m "test(guide): the guide opens offline from the worker"
```

---

### Task 5: Full gate and hand-back

- [ ] **Step 1: Run the full gate once on the final head**

Run, one at a time: `cd web && npm test && npm run check && npm run test:e2e && npm run test:clock && npm run test:sim:offline`, then from the root `bash scripts/test-hooks.sh`, `python3 -m unittest discover -s scripts -p 'test_*.py'`, `bash scripts/check-compose.sh`.
Expected: all green except the known `offline.spec.ts:6`.

- [ ] **Step 2: Reviews**

Per the user's CLAUDE.md: the regular code review (`superpowers:requesting-code-review`) and a read-only Codex review (`codex:codex-rescue`) dispatched in the same message on `main..HEAD`, each told the head commit and the gate results and not to rerun suites. Fix valid findings in one pass.

---

## Review log

- Codex plan review (2026-12-05), all six findings applied: Bulletin handoff opens the composer after
  `goto('/live')` resolves (the app layout clears it in `afterNavigate`); the Bulletin test logs in
  before seeding, uses `bulletin-sheet` and sends one; screenshots empty chat, media, Tab, Bulletins and
  comments; `restoreClock()` retries and confirms follow mode; `datesIn()` with a pinned example list;
  the offline test opens `/docs` for the first time offline and decodes all eleven images.
