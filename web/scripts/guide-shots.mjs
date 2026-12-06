// Screenshots for the family guide (/docs), from staging. Run from web/: `node scripts/guide-shots.mjs`,
// or `--only=signed-out` (no clock change: join, code, sign-in, forgot, reset, the code email),
// `--only=crew` (the planner, off the event day) or `--only=live`, comma-separated; the shots not
// taken keep their files and targets.
// Spec: docs/superpowers/specs/2026-12-05-family-guide-design.md, "Screenshots"; the step targets it
// records into src/lib/guideTargets.json: docs/superpowers/specs/2026-12-05-guide-simplify-design.md.
//
// Changes nothing on staging on purpose except its clock (moved to the event day for Live, then set to
// follow real time, whatever it was doing before); browsing as two impersonated users may still touch
// their last-seen times. Never creates or revokes a join link: the join page's link check is answered in the browser.
// Real people's names and posts never reach a shot: records are renamed or emptied in the browser.
import { chromium } from 'playwright';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { aliasesFor, clockBack, rectInside, sanitize, SCRUB_SOURCE, toImageRect, unionRect, withRestore } from './guide-shots-lib.mjs';

const WEB = 'https://staging.chugalug.app';
const PB = 'http://127.0.0.1:8190';
const OUT = fileURLToPath(new URL('../static/docs/', import.meta.url));
// Where each step's balloon points, per shot, in image pixels (read by the guide page).
const TARGETS = fileURLToPath(new URL('../src/lib/guideTargets.json', import.meta.url));
const EVENT_MORNING = '2026-12-26T16:40:00Z'; // 10:40 Chicago, the crew at its first stop
const PHASES = ['signed-out', 'crew', 'live'];
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',') ?? PHASES;
if (!only.length || only.some((p) => !PHASES.includes(p))) { console.error(`--only takes ${PHASES.join(', ')}`); process.exit(2); }
const doing = (phase) => only.includes(phase);
const needsClock = doing('crew') || doing('live');
// The boarding-code email, built by the same hook that sends it (a made-up code).
const { codeMail } = createRequire(import.meta.url)('../../pocketbase/pb_hooks/ticketMail.js');

for (const url of [WEB, PB]) {
  const u = new URL(url);
  if (['8090', '3000'].includes(u.port) || (u.hostname.endsWith('chugalug.app') && !u.hostname.startsWith('staging.'))) {
    console.error(`Refusing to run against production: ${url}`); process.exit(2);
  }
}

const env = Object.fromEntries(readFileSync(new URL('../../.env', import.meta.url), 'utf8').split('\n')
  .map((l) => /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(l.trim())).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]));

const json = async (res) => { const t = await res.text(); if (!res.ok) throw new Error(`${res.status} ${t}`); return t ? JSON.parse(t) : {}; };
const su = (await json(await fetch(`${PB}/api/collections/_superusers/auth-with-password`, { method: 'POST',
  headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identity: env.PB_ADMIN_EMAIL, password: env.STAGING_PB_ADMIN_PASSWORD }) }))).token;
const one = async (collection, filter) => {
  const q = new URLSearchParams({ filter, perPage: '1' });
  const row = (await json(await fetch(`${PB}/api/collections/${collection}/records?${q}`, { headers: { Authorization: su } }))).items[0];
  if (!row) throw new Error(`No ${collection} matching ${filter} on staging`);
  return row;
};
const session = async (id) => json(await fetch(`${PB}/api/collections/users/impersonate/${id}`, { method: 'POST',
  headers: { Authorization: su, 'content-type': 'application/json' }, body: JSON.stringify({ duration: 3600 }) }));

const crewUser = await one('users', 'name="Test"');
const conductorUser = await one('users', 'is_admin=true');
const draft = await one('itineraries', 'title="Test" && status="draft"');
const conductor = await session(conductorUser.id);
// Every staging user gets an alias, not only the two the shots are known to show (Decision 5).
const everyone = (await json(await fetch(`${PB}/api/collections/users/records?perPage=500&fields=name`, { headers: { Authorization: su } }))).items;
const aliases = aliasesFor(everyone.map((u) => u.name).filter(Boolean));
const crew = sanitize(await session(crewUser.id), aliases);

// The collections whose rows are real people's posts.
const EMPTY = ['chat_messages', 'media', 'drink_entries', 'reactions', 'broadcasts', 'broadcast_acks', 'comments'];

// Hidden in every shot: the Staging badge, dates and day counts, the route chip with the date, anything
// that names the surprises, and people's posts.
const HIDE = `
  [data-testid=rehearsal-badge], .ticket .row, [data-testid^=station-label] small,
  [data-testid=freight-strip], [data-testid=freight-empty], [data-testid=pinned-bulletin],
  [class*=spike], [class*=laurel], [data-testid*=spike], [data-testid*=laurel] { visibility: hidden !important; }`;
// Weekday and month names left in text (venue hours, "no trains Sat") are blanked before each shot.
const scrub = (source) => {
  const re = new RegExp(source, 'g');
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) { const v = n.nodeValue.replace(re, ''); if (v !== n.nodeValue) n.nodeValue = v; }
  for (const el of document.querySelectorAll('.chip')) if (/\b(Dec|Jan|Nov)\b|\d{1,2}$/.test(el.textContent ?? '')) el.style.visibility = 'hidden';
};

async function clockCall(body) {
  const read = async () => json(await fetch(`${WEB}/api/sim/clock`, { headers: { Authorization: conductor.token } }));
  for (let attempt = 1; ; attempt++) {
    const { revision } = await read();
    const res = await fetch(`${WEB}/api/sim/clock`, { method: 'POST', headers: { Authorization: conductor.token, 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, expectedRevision: revision }) });
    if (res.ok) return res.json();
    if (res.status !== 409 || attempt >= 5) throw new Error(`clock ${body.action}: ${res.status} ${await res.text()}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}
const readClock = async () => json(await fetch(`${WEB}/api/sim/clock`, { headers: { Authorization: conductor.token } }));
// Someone may be rehearsing on staging: the clock goes back to what it was doing, not to real time.
async function putClockBack(before, readAt) {
  for (const cmd of clockBack(before, readAt, Date.now())) await clockCall(cmd);
  const want = clockBack(before, readAt, Date.now()).find((c) => c.action === 'seek')?.at ?? new Date().toISOString();
  const now = await readClock();
  if (Math.abs(Date.parse(now.eventNow) - Date.parse(want)) > 60_000) throw new Error(`clock not back: ${JSON.stringify(now)}, wanted ${want}`);
  console.log('clock: back to', now.eventNow, 'at rate', now.rate);
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  locale: 'en-US', timezoneId: 'America/Chicago', colorScheme: 'dark', serviceWorkers: 'block' });
await ctx.addInitScript((css) => addEventListener('DOMContentLoaded', () => {
  const s = document.createElement('style'); s.textContent = css; document.head.append(s);
}), HIDE);
// Every JSON answer from the server passes through `sanitize`; people's posts come back empty.
await ctx.route('**/api/**', (route) => intercept(route).catch(() => route.abort().catch(() => {})));
async function intercept(route) {
  const url = route.request().url();
  if (route.request().method() !== 'GET' && !url.includes('/auth-refresh')) return route.continue();
  if (url.includes('/api/files/')) return route.continue();
  // The live-update stream never ends and could carry a new post: the shots go without it.
  if (url.includes('/api/realtime')) return route.abort();
  const res = await route.fetch();
  if (!res.ok() || !(res.headers()['content-type'] ?? '').includes('json')) return route.fulfill({ response: res });
  const body = await res.json();
  const collection = /\/api\/collections\/([a-z_]+)\/records/.exec(url)?.[1];
  if (EMPTY.includes(collection) && Array.isArray(body.items)) return route.fulfill({ response: res, json: { ...body, items: [], totalItems: 0 } });
  return route.fulfill({ response: res, json: sanitize(body, aliases) });
}
await ctx.route('**/api/crawl/join/link', (route) => route.fulfill({ json: {} }));
// Continue on the join form is answered in the browser too: no sign-up, no email.
await ctx.route('**/api/crawl/join', (route) => route.fulfill({ json: { signup_id: 'guide', secret: 'guide' } }));

const page = await ctx.newPage();
const signIn = async (s) => { await ctx.clearCookies(); await ctx.addCookies([{ name: 'pb_auth', value: encodeURIComponent(JSON.stringify(s)), url: WEB }]); };
const open = async (path, ms = 5000) => { await page.goto(`${WEB}${path}`); await page.waitForTimeout(ms); };
const settle = async () => { await page.waitForTimeout(1200); await page.evaluate(scrub, SCRUB_SOURCE); };
// Forms focus their first field: a shot would show that gold outline beside the guide's own ring.
const unfocus = () => page.evaluate(() => (document.activeElement instanceof HTMLElement) && document.activeElement.blur());

// A blank page turns PNG + crop into WebP on a canvas: no image library needed.
const canvasPage = await (await browser.newContext()).newPage();
/** Every shot's size and step targets, written to TARGETS once the last shot is saved (over the
 * shots this run did not take). */
const shots = existsSync(TARGETS) ? JSON.parse(readFileSync(TARGETS, 'utf8')) : {};
async function save(name, png, { clip, targets = {} } = {}) {
  const size = clip ?? { width: (page.viewportSize()?.width ?? 0) * DPR, height: (page.viewportSize()?.height ?? 0) * DPR };
  const inImage = Object.fromEntries(Object.entries(targets).map(([key, box]) => [key, toImageRect(box, clip, DPR)]));
  for (const [key, r] of Object.entries(inImage)) if (!rectInside(r, size.width, size.height)) throw new Error(`target ${name}/${key} falls outside the shot: ${JSON.stringify(r)}`);
  const b64 = await canvasPage.evaluate(async ({ data, clip }) => {
    const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode();
    const c = clip ?? { x: 0, y: 0, width: img.width, height: img.height };
    const cv = document.createElement('canvas'); cv.width = c.width; cv.height = c.height;
    cv.getContext('2d').drawImage(img, c.x, c.y, c.width, c.height, 0, 0, c.width, c.height);
    return cv.toDataURL('image/webp', 0.82).split(',')[1];
  }, { data: png.toString('base64'), clip });
  const buf = Buffer.from(b64, 'base64'); writeFileSync(`${OUT}${name}.webp`, buf);
  shots[name] = { width: size.width, height: size.height, targets: inImage };
  console.log(`wrote web/static/docs/${name}.webp (${Math.round(buf.length / 1024)} KB), ${Object.keys(inImage).length} targets`);
}
const DPR = 2;
const box = async (locator) => { const b = await locator.boundingBox(); if (!b) throw new Error(`not visible: ${locator}`); return b; };
/** The first of `locator`'s matches that lies wholly in the viewport. */
async function firstInView(locator) {
  const { height } = page.viewportSize();
  for (const one of await locator.all()) { const b = await one.boundingBox(); if (b && b.y >= 0 && b.y + b.height <= height) return b; }
  throw new Error(`none in view: ${locator}`);
}
const px = (b, pad = 0) => ({ x: Math.max(0, Math.round((b.x - pad) * DPR)), y: Math.max(0, Math.round((b.y - pad) * DPR)),
  width: Math.round((b.width + pad * 2) * DPR), height: Math.round((b.height + pad * 2) * DPR) });
const shot = async () => page.screenshot();
// A sheet's close button sits above its top edge: keep 40 px above it.
const sheetBox = async (locator) => { const b = await box(locator); return { x: 0, y: b.y - 40, width: 390, height: b.height + 40 }; };

mkdirSync(OUT, { recursive: true });
let failed = false;
const clockBefore = needsClock ? await readClock() : null, clockReadAt = Date.now();
if (clockBefore) console.log('clock: found at', clockBefore.eventNow, 'rate', clockBefore.rate);
else console.log('clock: not touched');
const authCard = () => box(page.getByTestId('auth-card'));
async function signedOut() {
  await open(`/join#${'a'.repeat(32)}`);
  await settle(); await unfocus();
  await save('join', await shot(), { clip: px(await authCard(), 12), targets: {
    name: await box(page.getByTestId('name-input')), email: await box(page.getByTestId('email-input')),
    password: await box(page.locator('#join-password')), continue: await box(page.getByTestId('send-code')) } });
  await page.getByTestId('name-input').fill('Sam');
  await page.getByTestId('email-input').fill('sam@example.com');
  await page.locator('#join-password').fill('guide-password');
  await page.getByTestId('send-code').click();
  await page.getByTestId('code-input').waitFor(); await settle(); await unfocus();
  await save('join-code', await shot(), { clip: px(await authCard(), 12), targets: {
    code: unionRect(await box(page.getByTestId('code-input')), await box(page.getByTestId('verify'))) } });
  await open('/login'); await settle(); await unfocus();
  await save('sign-in', await shot(), { clip: px(await authCard(), 12), targets: { forgot: await box(page.getByTestId('forgot')) } });
  await page.getByText('Forgot password?').click(); await page.waitForTimeout(1500); await settle(); await unfocus();
  await save('forgot', await shot(), { clip: px(await authCard(), 12), targets: {
    email: await box(page.getByTestId('email-input')), send: await box(page.getByTestId('send-link')) } });
  // Any token shows the form; nothing is sent until Set password.
  await open('/reset-password#guide'); await settle(); await unfocus();
  await save('reset', await shot(), { clip: px(await authCard(), 12), targets: {
    password: unionRect(await box(page.getByTestId('password-input')), await box(page.getByTestId('set-password'))) } });
  await page.setContent(codeMail('sam@example.com', '482913').html); await page.waitForTimeout(500);
  const ticket = page.locator('table[bgcolor="#ffb400"]').first();
  await save('code-mail', await shot(), { clip: px(await box(ticket), 24), targets: { code: await box(page.locator('[data-code]')) } });
}
try {
  if (!needsClock) await signedOut();
  else
  // Off-day shots need an ordinary day (on the event day home opens Live), so the clock follows real
  // time until the Live shots, and goes back to what it was doing afterwards whatever happens.
  await withRestore(() => clockCall({ action: 'follow' }), async () => {
    if (doing('signed-out')) await signedOut();
    // Signed in as crew, off the event day.
    if (doing('crew')) {
    await signIn(crew);
    await open('/'); await settle();
    const ticket = await box(page.locator('.ticket').first());
    const liveRow = await box(page.getByText('Departure Board, Tab and crew chat'));
    await save('home', await shot(), { clip: px({ x: 0, y: ticket.y - 10, width: 390, height: liveRow.y + liveRow.height + 24 - (ticket.y - 10) }), targets: {
      planner: await box(page.getByTestId('nav-plan')), live: await box(page.getByTestId('nav-live')) } });
    await open('/plan'); await settle();
    const title = page.locator('#title');
    await save('planner', await shot(), { targets: { 'new-route': unionRect(await box(title),
      await box(page.locator('form').filter({ has: title }).locator('button[type=submit]'))) } });
    await open(`/plan/${draft.id}/edit`); await settle();
    await save('editor', await shot(), { targets: {
      start: unionRect(await box(page.locator('input[type=time]').first()), await box(page.getByTestId('board-at'))),
      add: await firstInView(page.getByRole('button', { name: /^Add a stop at / })) } });
    const card = page.locator('article.stop:has([data-testid^="dwell-"])').first();
    await card.scrollIntoViewIfNeeded(); await settle();
    await save('departure', await shot(), { clip: px(await box(card), 8), targets: { departure: await box(card.locator('[data-testid^="dwell-"]').first()) } });
    await page.getByRole('button', { name: 'Add a stop at Naperville' }).click(); await page.waitForTimeout(5000); await settle();
    const venue = page.locator('main button, main [role=button]').filter({ hasText: /★/ }).first();
    await save('add-stop', await shot(), { targets: { place: await box(venue) } });
    await venue.click(); await page.waitForTimeout(4000); await settle();
    await save('venue', await shot(), { clip: px(await sheetBox(page.getByTestId('venue-sheet'))), targets: { add: await box(page.getByTestId('sheet-add')) } });
    // A route: the votes under its name, then its comments at the bottom.
    await open(`/plan/${draft.id}`); await settle();
    await save('route', await shot(), { targets: { votes: unionRect(await box(page.getByTestId('vote-up')), await box(page.getByTestId('vote-down'))) } });
    const comments = page.getByTestId('comments');
    await comments.scrollIntoViewIfNeeded(); await page.evaluate(() => scrollBy(0, 200)); await settle();
    await save('route-comments', await shot(), { targets: { comments: await box(comments) } });
    }

    // Live on the event morning.
    if (doing('live')) {
    await clockCall({ action: 'seek', at: EVENT_MORNING });
    await clockCall({ action: 'pause' });
    await open('/live', 7000); await settle();
    await save('live', await shot(), { targets: {
      board: await box(page.getByTestId('departure-board')), stops: await box(page.getByTestId('route-strip')),
      chat: await box(page.getByTestId('crew-chat')), tab: await box(page.getByTestId('tab-drinks')), bar: await box(page.getByTestId('tab-bar')) } });
    await page.getByTestId('tab-drinks').click(); await page.waitForTimeout(1500); await settle();
    const drinks = await Promise.all((await page.getByTestId('tab-sheet').locator('button[data-testid^="drink-"]').all()).map(box));
    await save('tab', await shot(), { clip: px(await sheetBox(page.getByTestId('tab-sheet'))), targets: { buttons: unionRect(...drinks) } });
    }
  }, async () => {
    try { await putClockBack(clockBefore, clockReadAt); }
    catch (e) {
      console.error(e);
      console.error(`Staging's clock is not back as it was (${clockBefore.eventNow} at rate ${clockBefore.rate}). Sign in to staging as the Conductor and set Railroad Time by hand.`);
      failed = true;
    }
  });
  writeFileSync(TARGETS, `${JSON.stringify(shots, null, 2)}\n`);
  console.log(`wrote web/src/lib/guideTargets.json (${Object.keys(shots).length} shots)`);
} catch (e) {
  failed = true; console.error(e);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
