import { expect, test } from '@playwright/test';
import { guide } from '../../src/lib/guide';
import { clearRoutes, inviteLink, login, openHome, seedLockedCrawl } from './helpers';

const ADMIN = process.env.ADMIN_PASSWORD ?? 'admin-test-password';
const CREW = process.env.CREW_PASSWORD ?? 'crew-test-password';
// The Bulletin composer pins at once only on the event day (bulletins.spec.ts).
const EVENT_DAY = new Date('2026-12-26T19:00:00Z');

// The family guide at /docs (spec: docs/superpowers/specs/2026-12-05-family-guide-design.md).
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
test('the Conductor can post a Bulletin from the guide', async ({ page }) => {
  await login(page, 'Guide Conductor', ADMIN);
  await clearRoutes();
  await seedLockedCrawl({ ownerName: 'Guide Conductor', eventDate: '2026-12-26', startTime: '12:00',
    departAt: '2026-12-26T20:34:00.000Z', arriveAt: '2026-12-26T20:49:00.000Z' });
  await page.clock.install({ time: EVENT_DAY });
  await page.goto('/docs');
  await page.getByTestId('menu').click();
  await page.getByTestId('menu-bulletin').click();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId('bulletin-sheet')).toBeVisible();
  await page.getByTestId('bulletin-body').fill('Guide bulletin test');
  await page.getByTestId('bulletin-send').click();
  await expect(page.getByTestId('pinned-bulletin')).toContainText('Guide bulletin test');
});
test('the Conductor reaches Sign out in the menu on a short phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 548 }); // iPhone SE's Safari with its bars showing
  await login(page, 'Guide Short Conductor', ADMIN); await openHome(page, 'Guide Short Conductor');
  await page.getByTestId('menu').click();
  await page.getByTestId('logout').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('logout')).toBeInViewport({ ratio: 1 });
});
