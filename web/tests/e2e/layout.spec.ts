import { login, clearRoutes, seedLockedCrawl, openHome } from './helpers';
import { test, expect } from '@playwright/test';

const CREW = process.env.CREW_PASSWORD ?? 'crew-test-password';

test('the header carries no date on the phone; desktop gets a wider, capped column and the header stays pinned while scrolling', async ({ page }) => {
  await login(page, 'E2E Desk', CREW);
  await openHome(page, 'E2E Desk');
  // No date in the header: the phone already shows one.
  await expect(page.getByRole('banner').getByTestId('menu')).toBeVisible();
  await expect(page.getByRole('banner')).not.toContainText(/Sat|Sun|Mon|Dec/);

  await page.setViewportSize({ width: 1280, height: 800 });
  const box = await page.locator('main').boundingBox();
  expect(box?.width).toBeGreaterThan(600);
  expect(box?.width).toBeLessThan(1000);

  const header = page.getByRole('banner');
  await expect(header.locator('img')).toBeVisible();
  await expect(header.getByText('Chug-a-Lug Choo-Choo')).toBeVisible();
  await expect(header.getByTestId('menu')).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 300 });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  expect((await header.boundingBox())?.y).toBe(0);
  await expect(header.getByTestId('menu')).toBeInViewport();
});

test('the menu holds logout and no longer offers the Drink scoreboard or the Crew Board', async ({ page }) => {
  await login(page, 'E2E Desk', CREW);
  await openHome(page, 'E2E Desk');
  await page.getByTestId('menu').click();
  await expect(page.getByTestId('logout')).toBeVisible();
  await expect(page.getByRole('button', { name: /Drink scoreboard/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Crew Board', exact: true })).toHaveCount(0);
  await page.goto('/crew');
  await expect(page.getByRole('heading', { name: 'Crew Board', exact: true })).toBeVisible();
  await expect(page.getByTestId('crew-row').filter({ hasText: 'E2E Desk' })).toBeVisible();
});

test('the guest menu offers only sign in and a ticket on public screens', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('banner').getByText('Chug-a-Lug Choo-Choo')).toBeVisible();
  for (const path of ['/login', '/docs', '/ideas']) {
    await page.goto(path);
    await page.getByTestId('menu').click();
    const panel = page.getByTestId('app-menu');
    await expect(panel.getByRole('button')).toHaveCount(2);
    await expect(panel.getByRole('link')).toHaveCount(0);
    await expect(panel.getByTestId('menu-login')).toHaveText('Sign in');
    await panel.getByTestId('menu-account').click();
    await expect(page.getByLabel('Display name')).toBeVisible();
    if (path === '/docs') {
      await page.getByLabel('Display name').fill('Pat Green');
      await page.getByRole('button', { name: 'Use this name' }).click();
    } else {
      if (path === '/ideas') await expect(page.getByLabel('Display name')).toHaveValue('Pat Green');
      await page.keyboard.press('Escape');
    }
  }
});

test('normal mode hides simulation status and Conductor navigation', async ({ page }) => {
  await login(page, 'E2E Normal Conductor', process.env.ADMIN_PASSWORD!);
  await openHome(page, 'E2E Normal Conductor');
  await expect(page.getByTestId('simulation-status')).toHaveCount(0);
  await page.getByTestId('menu').click();
  await expect(page.getByRole('button', { name: 'Shakedown Run' })).toHaveCount(0);
});

test('on the event day the app lands on Live and navigates by the tab bar', async ({ page }) => {
  await page.route('**/api/metra/**', (r) => r.fulfill({ json: { mode: 'schedule_only', fetchedAt: null, trips: [], alerts: [] } }));
  await login(page, 'E2E Tab Bar', process.env.ADMIN_PASSWORD ?? 'admin-test-password');
  await clearRoutes();
  await seedLockedCrawl({ ownerName: 'E2E Tab Bar', eventDate: '2026-12-26', startTime: '12:00', departAt: '2026-12-26T20:34:00Z', arriveAt: '2026-12-26T20:49:00Z' });
  await page.clock.install({ time: new Date('2026-12-26T19:00:00Z') });
  await page.goto('/');
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId('tab-live')).toHaveAttribute('aria-current', 'page');
  await page.getByTestId('tab-crew').click();
  await expect(page).toHaveURL(/\/crew$/);
  await expect(page.getByRole('link', { name: /Back to Live/ })).toHaveCount(0);
  // Home is still reachable from inside the app: only opening the app lands on Live.
  await page.getByRole('banner').getByRole('link').first().click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('name')).toBeVisible();
});

test('off the event day there is no tab bar and home stays home', async ({ page }) => {
  await login(page, 'E2E No Tab Bar', process.env.ADMIN_PASSWORD ?? 'admin-test-password');
  await clearRoutes();
  await seedLockedCrawl({ ownerName: 'E2E No Tab Bar', eventDate: '2026-12-26', startTime: '12:00', departAt: '2026-12-26T20:34:00Z', arriveAt: '2026-12-26T20:49:00Z' });
  await page.clock.install({ time: new Date('2026-12-20T19:00:00Z') });
  await page.goto('/');
  await expect(page.getByTestId('name')).toBeVisible();
  await expect(page.getByTestId('tab-bar')).toHaveCount(0);

  await expect(page.getByTestId('role')).toHaveCount(0);
  await expect(page.getByText('Conductor', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('nav-plan')).toBeVisible();
  await expect(page.getByTestId('nav-route')).toBeVisible();
  // A locked route exists, so the ticket opens it and Live is reachable from the board.
  await expect(page.getByTestId('nav-plan')).toHaveAttribute('href', '/plan');
  await expect(page.getByTestId('nav-route')).toHaveAttribute('href', '/route');
  await expect(page.getByTestId('nav-live')).toHaveAttribute('href', '/live');
});

test('every page carries the security headers', async ({ request }) => {
  const res = await request.get('/login');
  expect(res.headers()['x-content-type-options']).toBe('nosniff');
  expect(res.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(res.headers()['content-security-policy']).toBe("frame-ancestors 'none'");
});
