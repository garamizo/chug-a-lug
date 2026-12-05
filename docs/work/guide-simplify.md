# Handoff: make the /docs family guide simple enough for non-tech family

Status 2026-12-05: **built** on `feat/guide-simple` per
`docs/superpowers/plans/2026-12-05-guide-simplify.md` (spec
`docs/superpowers/specs/2026-12-05-guide-simplify-design.md`, both Codex-reviewed and approved by the
user). Screenshots re-shot from staging with the user's OK (clock restored). Gate green apart from known
flakes (password.spec:54, planning.spec:373, tab.spec:160, layoutSweep:184 — each passes on rerun) and
sim `offline.spec.ts:3`, which already fails on `main`.

Left: final reviews; the user checks /docs on a real older phone; `main` moved (menu-phases merged,
8707b9d) so rebase onto it before the fast-forward; staging deploy (ask first); merge, push and
production are the user's call.

## What the user wants (their words)

"it's still to complex for non-tech people. Too much text. First, let's add collapsable sections, so
users don't see how to recover password, add app to phone, etc. These are not mandatory. But for
simplicity, keep all collapsed and mark optional, and first-time, steps on the header. How else can we
simplify this? A gif for the screenshot steps? Putting the enumerations on the image itself? For
example, "3. type your email address" could be a callout on the image below. And it should show one
step at a time as a balloon. Propose ideas."

Decided by the user: every section collapsed by default; headers marked optional / first time; the
numbered step as a callout on the screenshot, one step at a time, as a balloon.

## The proposal (shown to the user; my calls, not yet in a spec)

1. **Collapsed sections, tagged on the header**: FIRST TIME / ON THE DAY / OPTIONAL. Opening one closes
   the others. The headers replace the contents box. Print expands everything. Order:
   Get on board (FIRST TIME) · On the day: Live (ON THE DAY) · Log a drink (ON THE DAY) ·
   Plan a route (OPTIONAL) · Add the app to your phone (OPTIONAL) · Forgot your password? (OPTIONAL) ·
   Something's not working? (no tag).
2. **Step-through balloon, not a GIF.** One screenshot per section with a single numbered balloon
   pointing at the field; Back / Next buttons plus swipe; "3 of 7". The balloon is HTML over the image,
   placed from coordinates that `web/scripts/guide-shots.mjs` writes (it already locates elements for
   the Live badges: `badgeAt`, around line 178). Text stays real text in `guide.ts` (sharp, read aloud
   by the phone, editable without re-shooting). Steps with nothing to point at ("Open your email…") get
   a plain card with an icon. GIF rejected: can't pause on a step, heavy, re-record on every screen
   change.
3. **Shorter text**: one line per step, about 8 words or fewer; no intro paragraphs; tips become one
   small "Trouble?" line per section.
4. **Fewer sections**: Home merges into On the day; the Tab + Broadcast become "Log a drink"; Bad
   signal, Quick help and Sign in later go into "Something's not working?".

Walkthroughs on: Get on board, Forgot password, Plan a route, On the day, Log a drink. Add to phone
stays two short lists (iPhone / Android): we can't screenshot Safari's or Chrome's own menus.
Dropped: a guided tour inside the app (biggest help, much bigger work; the page comes first).
Offered and unanswered: a clickable mockup in the visual companion (Tailscale IP, see global
CLAUDE.md). Offer it again when the spec reaches the walkthrough's look.

## Where things are today

- Prose: `web/src/lib/guide.ts` (~1,650 words, 9 sections, types `GuideSection`/`GuideImage`); the
  one exception to the labels.ts rule (CLAUDE.md "Conventions"); names still come from `./labels`.
- Page: `web/src/routes/docs/+page.svelte` (contents nav `guide-contents`, sections
  `guide-section-<id>`, `rich` snippet for `**bold**` / `[[button]]`, print CSS).
- Screenshots: `web/static/docs/*.webp` (11), made by `node web/scripts/guide-shots.mjs` against
  staging, pure helpers in `guide-shots-lib.mjs` (sanitize names, scrub dates, `withRestore`,
  `clockBack`, `badgeFits`). Spoiler rule: no prizes, no Closing Time; no real names, no dates.
- Tests to update: `web/tests/unit/guide.test.ts`, `guideShots.test.ts`, `web/tests/e2e/guide.spec.ts`
  (it counts 9 contents links and clicks into `live`), the layoutSweep line, `web/tests/sim/guide.spec.ts`.
- Unchanged requirements from the first guide: public, noindex, no date shown, opens in a new tab from
  the menu in a browser and in the same window in the installed app, works offline.

## Live state to know before touching anything

- **Staging runs `feat/guide` (77b56b3) deployed from `.worktrees/guide`**; its PocketBase bind-mounts
  hooks from that folder. Do not remove `.worktrees/guide` (nor `git branch -d feat/guide`, which
  needs the worktree gone) until staging is redeployed from elsewhere. Production is untouched (its
  /docs is 404 until the next `just up`).
- Re-shooting screenshots moves staging's clock for ~2 min: **ask the user first** every time (they
  rehearse on staging with Railroad Time on Dec 26). The script saves and restores the clock.
- Ports: never point a test at 8090, 3000, 8190 or 3100.
