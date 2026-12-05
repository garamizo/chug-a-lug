import { expect, test } from '@playwright/test';
import { guide, guideUi } from '../../src/lib/guide';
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
  await page.getByTestId('guide-summary-live').click();
  await expect(page.getByTestId('guide-section-live')).toHaveAttribute('open', '');
  await expect(page.getByTestId('guide-section-join')).not.toHaveAttribute('open', /.*/);
});
test('older phones without exclusive details still get one section at a time', async ({ page }) => {
  await page.goto('/docs');
  await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.removeAttribute('name'); });
  await page.getByTestId('guide-summary-join').click();
  await page.getByTestId('guide-summary-live').click();
  await expect(page.getByTestId('guide-section-live')).toHaveAttribute('open', '');
  await expect(page.getByTestId('guide-section-join')).not.toHaveAttribute('open', /.*/);
});
test('a link to a section opens it', async ({ page }) => {
  await page.goto('/docs#password');
  await expect(page.getByTestId('guide-section-password')).toHaveAttribute('open', '');
  await expect(page.getByTestId('guide-summary-password')).toBeInViewport();
});
test('a link to no section opens nothing and breaks nothing', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const hash of ['#nope', '#home', '#sign-in']) {
    await page.goto(`/docs${hash}`);
    await expect(page.getByTestId('guide-summary-join')).toBeVisible();
    for (const id of ids) await expect(page.getByTestId(`guide-section-${id}`)).not.toHaveAttribute('open', /.*/);
  }
  expect(errors).toEqual([]);
});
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
