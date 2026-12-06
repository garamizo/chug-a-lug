import { expect, test, type Locator, type Page } from '@playwright/test';
import { guide, guideUi } from '../../src/lib/guide';
import { parseRich } from '../../src/lib/guideText';
import { inviteLink, login, openHome } from './helpers';

const ADMIN = process.env.ADMIN_PASSWORD ?? 'admin-test-password';
const CREW = process.env.CREW_PASSWORD ?? 'crew-test-password';

// The family guide at /docs (specs: docs/superpowers/specs/2026-12-05-family-guide-design.md and
// 2026-12-05-guide-simplify-design.md).
const ids = guide.map((s) => s.id);
test('the guide opens signed out with every section closed and tagged', async ({ page }) => {
  await page.goto('/docs');
  await expect(page).toHaveURL(/\/docs$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('details')).toHaveCount(7);
  for (const s of guide) {
    await expect(page.getByTestId(`guide-section-${s.id}`)).not.toHaveAttribute('open', /.*/);
    if (s.tag) await expect(page.getByTestId(`guide-tag-${s.id}`)).toHaveText(guideUi.tags[s.tag]);
    else await expect(page.getByTestId(`guide-tag-${s.id}`)).toHaveCount(0);
  }
});
test('opening a section closes the one that was open', async ({ page }) => {
  await page.goto('/docs');
  await page.getByTestId('guide-summary-join').click();
  await expect(page.getByTestId('guide-section-join')).toHaveAttribute('open', '');
  // An open walkthrough holds the screen, so another topic opens from a link (or after closing this one).
  await page.evaluate(() => { location.hash = 'live'; });
  await expect(page.getByTestId('guide-section-live')).toHaveAttribute('open', '');
  await expect(page.getByTestId('guide-section-join')).not.toHaveAttribute('open', /.*/);
});
test('older phones without exclusive details still get one section at a time', async ({ page }) => {
  await page.goto('/docs');
  await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.removeAttribute('name'); });
  await page.getByTestId('guide-summary-join').click();
  await page.evaluate(() => { location.hash = 'live'; });
  await expect(page.getByTestId('guide-section-live')).toHaveAttribute('open', '');
  await expect(page.getByTestId('guide-section-join')).not.toHaveAttribute('open', /.*/);
});
test('a link to a section opens it with its header and walkthrough on screen', async ({ page }) => {
  for (const size of [{ width: 390, height: 844 }, { width: 430, height: 932 }]) { // near the page's end on a tall phone
    await page.setViewportSize(size);
    await page.goto('/docs#password');
    const sec = page.getByTestId('guide-section-password');
    await expect(sec).toHaveAttribute('open', '');
    await settle(page);
    for (const id of ['walk-ring', 'walk-balloon', 'walk-next']) await expect(sec.getByTestId(id), `${size.height} ${id}`).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('guide-summary-password')).toBeInViewport({ ratio: 1 });
  }
});
test('a link to no section opens nothing and breaks nothing', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const hash of ['#nope', '#home', '#sign-in', '#%']) {
    await page.goto(`/docs${hash}`);
    await expect(page.getByTestId('guide-summary-join')).toBeVisible();
    for (const id of ids) await expect(page.getByTestId(`guide-section-${id}`)).not.toHaveAttribute('open', /.*/);
  }
  expect(errors).toEqual([]);
  await page.evaluate(() => { location.hash = 'tab'; }); // links keep working after a bad one
  await expect(page.getByTestId('guide-section-tab')).toHaveAttribute('open', '');
});
// One step at a time: the walkthrough inside an open section.
const plain = (t: string) => parseRich(t).map((p) => p.text).join('');
const stepsOf = (id: string) => guide.find((s) => s.id === id)!.steps!;
async function openSection(page: Page, id: string): Promise<Locator> {
  await page.getByTestId(`guide-summary-${id}`).click();
  const sec = page.getByTestId(`guide-section-${id}`);
  await expect(sec).toHaveAttribute('open', '');
  return sec;
}
/** From step 1 of a freshly opened Live, to step `n`. */
async function goToStep(sec: Locator, n: number) {
  for (let i = 1; i < n; i++) await sec.getByTestId('walk-next').click();
  await expect(sec.getByTestId('walk-count')).toHaveText(guideUi.stepOf(n, stepsOf('live').length));
}
/** Lets queued toggle events and two frames of layout run. */
const settle = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));
async function swipe(page: Page, target: Locator, dx: number) {
  const b = (await target.boundingBox())!;
  const x = b.x + b.width / 2, y = b.y + Math.min(b.height / 2, 120);
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 4 }); await page.mouse.move(x + dx, y, { steps: 4 });
  await page.mouse.up();
}
const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('Get on board plays one step at a time and Done closes it', async ({ page }) => {
  await page.goto('/docs');
  const join = await openSection(page, 'join');
  const steps = stepsOf('join');
  await expect(join.getByTestId('walk-count')).toHaveText(guideUi.stepOf(1, 7));
  await expect(join.getByTestId('walk-card')).toContainText(plain(steps[0].text));
  await expect(join.getByTestId('walk-back')).toBeDisabled();
  await join.getByTestId('walk-next').click();
  await expect(join.getByTestId('walk-count')).toHaveText(guideUi.stepOf(2, 7));
  await expect(join.getByTestId('walk-balloon')).toContainText(plain(steps[1].text));
  await expect(join.getByTestId('walk-ring')).toBeVisible();
  await expect(join.getByTestId('walk-image')).toHaveAttribute('src', '/docs/join.webp');
  await join.getByTestId('walk-back').click();
  await expect(join.getByTestId('walk-count')).toHaveText(guideUi.stepOf(1, 7));
  for (let i = 0; i < 6; i++) await join.getByTestId('walk-next').click();
  await expect(join.getByTestId('walk-next')).toHaveText(guideUi.done);
  await join.getByTestId('walk-next').click();
  await expect(join).not.toHaveAttribute('open', /.*/);
  await expect(page.getByTestId('guide-summary-join')).toBeFocused();
});
test('a section opened again starts at step 1', async ({ page }) => {
  await page.goto('/docs');
  let live = await openSection(page, 'live');
  await live.getByTestId('walk-next').click();
  await page.getByTestId('guide-summary-live').click(); // close
  live = await openSection(page, 'live');
  await expect(live.getByTestId('walk-count')).toHaveText(guideUi.stepOf(1, 5));
});
test('the walkthrough works with the keyboard alone', async ({ page }) => {
  await page.goto('/docs');
  await page.getByTestId('guide-summary-join').focus();
  await page.keyboard.press('Enter');
  const join = page.getByTestId('guide-section-join');
  await expect(join).toHaveAttribute('open', '');
  await page.keyboard.press('Tab');
  await expect(join.getByTestId('walk-next')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(join.getByTestId('walk-count')).toHaveText(guideUi.stepOf(2, 7));
  await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 7; i++) await page.keyboard.press('Enter');
  await expect(join).not.toHaveAttribute('open', /.*/);
  await expect(page.getByTestId('guide-summary-join')).toBeFocused();
});
test('printing opens every section as text, then puts the reader back', async ({ page }) => {
  await page.goto('/docs');
  const live = await openSection(page, 'live');
  await live.getByTestId('walk-next').click(); await live.getByTestId('walk-next').click();
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => dispatchEvent(new Event('beforeprint')));
  await settle(page);
  for (const s of guide) await expect(page.getByTestId(`guide-section-${s.id}`)).toHaveAttribute('open', '');
  for (const s of guide.filter((x) => x.steps)) {
    const list = page.getByTestId(`guide-section-${s.id}`).getByTestId('walk-print');
    await expect(list).toBeVisible();
    for (const step of s.steps!) await expect(list).toContainText(plain(step.text));
  }
  await expect(page.getByTestId('walk-image').filter({ visible: true })).toHaveCount(0);
  await expect(page.getByTestId('walk-next').filter({ visible: true })).toHaveCount(0);
  await page.evaluate(() => dispatchEvent(new Event('afterprint')));
  await page.emulateMedia({ media: 'screen' });
  await settle(page);
  for (const s of guide) {
    if (s.id === 'live') await expect(page.getByTestId(`guide-section-${s.id}`)).toHaveAttribute('open', '');
    else await expect(page.getByTestId(`guide-section-${s.id}`)).not.toHaveAttribute('open', /.*/);
  }
  await expect(live.getByTestId('walk-count')).toHaveText(guideUi.stepOf(3, 5));
  await expect(live.getByTestId('walk-print')).toBeHidden();
});
test('swiping the picture moves one step, never past either end', async ({ page }) => {
  await page.goto('/docs');
  const live = await openSection(page, 'live');
  const frame = live.getByTestId('walk-frame');
  await swipe(page, frame, 80);
  await expect(live.getByTestId('walk-count')).toHaveText(guideUi.stepOf(1, 5));
  await swipe(page, frame, -80);
  await expect(live.getByTestId('walk-count')).toHaveText(guideUi.stepOf(2, 5));
  for (let i = 0; i < 3; i++) await live.getByTestId('walk-next').click();
  await expect(live.getByTestId('walk-count')).toHaveText(guideUi.stepOf(5, 5));
  await swipe(page, frame, -80);
  await expect(live.getByTestId('walk-count')).toHaveText(guideUi.stepOf(5, 5));
  await expect(live).toHaveAttribute('open', '');
});
for (const size of [{ width: 375, height: 548 }, { width: 390, height: 844 }]) {
  test(`picture, balloon and Next fit a ${size.width}×${size.height} phone`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/docs');
    const live = await openSection(page, 'live');
    for (const step of [1, 5]) {
      if (step === 5) for (let i = 0; i < 4; i++) await live.getByTestId('walk-next').click();
      await expect(live.getByTestId('walk-count')).toHaveText(guideUi.stepOf(step, 5));
      await settle(page); // no scrolling by hand: opening puts the header at the top
      await expect(live.getByTestId('walk-count')).toHaveCSS('white-space', 'nowrap');
      for (const id of ['walk-ring', 'walk-balloon', 'walk-next']) await expect(live.getByTestId(id), `step ${step} ${id}`).toBeInViewport({ ratio: 1 });
      expect((await live.getByTestId('walk-image').boundingBox())!.width).toBeGreaterThanOrEqual(300);
    }
  });
}
test('on a short landscape phone Next is reachable and clear of the balloon', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/docs');
  const live = await openSection(page, 'live');
  for (let step = 1; step <= 5; step++) {
    await live.getByTestId('walk-next').scrollIntoViewIfNeeded();
    await settle(page);
    await expect(live.getByTestId('walk-next')).toBeInViewport();
    expect(overlaps((await live.getByTestId('walk-next').boundingBox())!, (await live.getByTestId('walk-balloon').boundingBox())!), `step ${step}`).toBe(false);
    if (step < 5) await live.getByTestId('walk-next').click();
  }
});
test('the balloon does not move when the picture is slow or missing', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/docs/live.webp', async (route) => { await held; await route.continue(); });
  await page.goto('/docs');
  let live = await openSection(page, 'live');
  await goToStep(live, 3);
  await settle(page);
  const waiting = (await live.getByTestId('walk-balloon').boundingBox())!;
  release();
  await live.getByTestId('walk-image').evaluate((img: HTMLImageElement) => img.decode());
  await settle(page);
  const loaded = (await live.getByTestId('walk-balloon').boundingBox())!;
  await page.unrouteAll();
  await page.route('**/docs/live.webp', (route) => route.abort());
  await page.reload();
  live = await openSection(page, 'live');
  await goToStep(live, 3);
  await settle(page);
  const missing = (await live.getByTestId('walk-balloon').boundingBox())!;
  for (const b of [loaded, missing]) for (const k of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(b[k] - waiting[k])).toBeLessThanOrEqual(1);
});
test('turning the phone keeps the balloon on the picture or right under it', async ({ page }) => {
  await page.goto('/docs');
  const live = await openSection(page, 'live');
  await goToStep(live, 5);
  for (const size of [{ width: 844, height: 390 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await settle(page);
    const f = (await live.getByTestId('walk-frame').boundingBox())!;
    const b = (await live.getByTestId('walk-balloon').boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(f.x - 1);
    expect(b.x + b.width).toBeLessThanOrEqual(f.x + f.width + 1);
    expect(b.y).toBeGreaterThanOrEqual(f.y - 1);
    expect(b.y).toBeLessThanOrEqual(f.y + f.height + 24); // inside, or a caption just under it
  }
});

for (const size of [{ width: 375, height: 548 }, { width: 390, height: 844 }]) {
  test(`Next stays in one place through every step at ${size.width}×${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    for (const id of ['join', 'tab', 'plan', 'password']) {
      await page.goto('/docs');
      const sec = await openSection(page, id);
      const ys: number[] = [];
      for (let i = 0; i < stepsOf(id).length; i++) {
        await settle(page);
        ys.push(Math.round((await sec.getByTestId('walk-next').boundingBox())!.y + await page.evaluate(() => scrollY)));
        if (i < stepsOf(id).length - 1) await sec.getByTestId('walk-next').click();
      }
      expect(Math.max(...ys) - Math.min(...ys), `${id}: ${ys.join(' ')}`).toBeLessThanOrEqual(2);
    }
  });
}
test('Back on step 2 hands focus to Next when it turns itself off', async ({ page }) => {
  await page.goto('/docs');
  const join = await openSection(page, 'join');
  await join.getByTestId('walk-next').click();
  await join.getByTestId('walk-back').focus();
  await page.keyboard.press('Enter');
  await expect(join.getByTestId('walk-count')).toHaveText(guideUi.stepOf(1, 7));
  await expect(join.getByTestId('walk-next')).toBeFocused();
});
test('the ring stays whole on a target at the picture edge', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); // no slide: measure where the ring ends up
  await page.goto('/docs');
  const live = await openSection(page, 'live');
  await goToStep(live, 5); // the bottom bar: full width, bottom edge
  await settle(page);
  const f = (await live.getByTestId('walk-frame').boundingBox())!;
  const r = (await live.getByTestId('walk-ring').boundingBox())!;
  expect(r.x).toBeGreaterThanOrEqual(f.x - 0.5);
  expect(r.x + r.width).toBeLessThanOrEqual(f.x + f.width + 0.5);
  expect(r.y + r.height).toBeLessThanOrEqual(f.y + f.height + 0.5);
});

for (const size of [{ width: 375, height: 548 }, { width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test(`an open walkthrough fills the screen and holds it until closed at ${size.width}×${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/docs');
    const sec = await openSection(page, 'join');
    await settle(page);
    const top = await page.evaluate(() => document.querySelector('header.top')!.getBoundingClientRect().bottom);
    const box = async () => (await sec.boundingBox())!;
    expect(Math.abs((await box()).y - (top + 12)), 'top').toBeLessThanOrEqual(2);
    expect(Math.abs((await box()).y + (await box()).height - (size.height - 12)), 'bottom').toBeLessThanOrEqual(2);
    for (const id of ['walk-back', 'walk-next']) await expect(sec.getByTestId(id)).toBeInViewport({ ratio: 1 });
    // While open the page holds the topic in place …
    await page.mouse.move(size.width / 2, size.height / 2);
    await page.mouse.wheel(0, 300);
    await expect.poll(async () => Math.abs(Math.round((await box()).y - (top + 12)))).toBeLessThanOrEqual(1);
    // … closed, it lets go (whether there is anything to scroll depends on the screen).
    await sec.getByTestId('guide-summary-join').click();
    await expect(sec).not.toHaveAttribute('open', '');
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).scrollSnapType)).toBe('none');
    if (size.height < 600) {
      const before = await page.evaluate(() => scrollY);
      await page.mouse.wheel(0, 300);
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before);
    }
  });
}
test('the guide served before any script says noindex', async ({ request }) => {
  expect(await (await request.get('/docs')).text()).toContain('<meta name="robots" content="noindex, nofollow"');
});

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
  await expect(page.getByTestId('menu-guide')).toHaveAttribute('href', '/docs');
  await expect(page.getByTestId('menu-guide')).not.toHaveAttribute('target', /.+/);
});
test('How it works on sign in opens a new tab', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByTestId('how-it-works')).toHaveAttribute('href', '/docs');
  await expect(page.getByTestId('how-it-works')).toHaveAttribute('target', '_blank');
});
test('a half-filled join form survives How it works', async ({ page, context }) => {
  await page.goto('/login');
  await page.goto(await inviteLink());
  await page.getByTestId('name-input').fill('Aunt Jo');
  const [guideTab] = await Promise.all([context.waitForEvent('page'), page.getByTestId('how-it-works').click()]);
  await expect(guideTab).toHaveURL(/\/docs/);
  await expect(page.getByTestId('name-input')).toHaveValue('Aunt Jo');
});
test('the Conductor reaches Sign out in the menu on a short phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 548 }); // iPhone SE's Safari with its bars showing
  await login(page, 'Guide Short Conductor', ADMIN); await openHome(page, 'Guide Short Conductor');
  await page.getByTestId('menu').click();
  await page.getByTestId('logout').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('logout')).toBeInViewport({ ratio: 1 });
});
