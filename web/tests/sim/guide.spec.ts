import { expect, test } from '@playwright/test';

// The family guide is precached: a phone that has opened the app once reads it with no signal.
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
