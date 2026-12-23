import { expect, test } from '@playwright/test';
import { login, PB, superuserToken } from '../e2e/helpers';

const TITLE = 'Browser rehearsal'; // seeded by tests/sim/setup.ts

// The worker answers every navigation with the precached `/` shell. A full load two segments deep
// (a refresh on a route page or the Manifest, a shared link) must still boot the app, online and offline.
test('a controlled page boots a route two segments deep from the worker', async ({ page, context }) => {
  const query = new URLSearchParams({ filter: `title=${JSON.stringify(TITLE)}` });
  const res = await fetch(`${PB}/api/collections/itineraries/records?${query}`, { headers: { Authorization: await superuserToken() } });
  const { id } = (await res.json()).items[0] as { id: string };
  await login(page, 'Offline Rehearsal Crew', process.env.CREW_PASSWORD!);
  await page.goto('/route');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  const online = await page.goto(`/plan/${id}`);
  expect(online?.fromServiceWorker()).toBe(true);
  await expect(page.getByText(TITLE, { exact: true }).first()).toBeVisible();
  const manifest = await page.goto('/crew/access');
  expect(manifest?.fromServiceWorker()).toBe(true);
  await expect(page.getByTestId('menu')).toBeVisible();

  await context.setOffline(true);
  const offline = await page.goto(`/plan/${id}/edit`);
  expect(offline?.fromServiceWorker()).toBe(true);
  await expect(page.getByTestId('menu')).toBeVisible();
  await context.setOffline(false);
});
