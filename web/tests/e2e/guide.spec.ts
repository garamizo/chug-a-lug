import { expect, test } from '@playwright/test';
import { guide } from '../../src/lib/guide';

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
