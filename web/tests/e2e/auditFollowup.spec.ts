import { expect, test } from '@playwright/test';
import { clearRoutes, login, PB, seedLockedCrawl, superuserToken } from './helpers';
import { copy } from '../../src/lib/labels';

const ADMIN = process.env.ADMIN_PASSWORD ?? 'admin-test-password';
const CREW = process.env.CREW_PASSWORD ?? 'crew-test-password';

async function openEditor(page: import('@playwright/test').Page, name: string) {
  await login(page, name, ADMIN);
  await clearRoutes();
  const seeded = await seedLockedCrawl({
    ownerName: name, eventDate: '2026-12-26', startTime: '12:00',
    departAt: '2026-12-26T20:34:00.000Z', arriveAt: '2026-12-26T20:49:00.000Z', extraVenueAtFirstStation: true
  });
  await page.goto(`/plan/${seeded.itineraryId}/edit`);
  return seeded;
}

test('a failed station lookup holds the new stop for a retry instead of appending it', async ({ page }) => {
  await openEditor(page, 'Failed Addition');
  await page.getByTestId('station-dot-CUS').click();
  await page.getByTestId('manual-name').fill('Held Stop');
  await page.route('**/api/metra/stations**', route => route.fulfill({ status: 503, body: '{}' }));
  await page.getByTestId('manual-add').click();
  await expect(page.getByTestId('add-failed')).toBeVisible();
  await expect(page.getByText('Held Stop', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('save-plan')).toBeDisabled();
  await page.unroute('**/api/metra/stations**');
  await page.getByTestId('add-retry').click();
  await expect(page.getByText('Held Stop', { exact: true })).toBeVisible();
  await expect(page.getByTestId('add-failed')).toHaveCount(0);
  await expect(page.getByTestId('save-plan')).toBeEnabled();
});

test('an account switch in another tab replaces the open account form', async ({ page, context }) => {
  await clearRoutes();
  await login(page, 'Form Owner', CREW);
  await page.goto('/account');
  await page.getByTestId('account-name').fill('Typed For The Owner');
  const other = await context.newPage();
  await login(other, 'Form Switcher', CREW);
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByTestId('account-name')).toHaveValue('Form Switcher');
});

test('a late search answer does not appear under a different query', async ({ page }) => {
  const { itineraryId: id } = await openEditor(page, 'Search Race');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/places/nearby**', route => route.fulfill({ json: { venues: [] } }));
  await page.route('**/api/places/search**', async route => {
    const q = new URL(route.request().url()).searchParams.get('q');
    await gate;
    await route.fulfill({ json: { venues: [{ source: 'google', name: q + ' Tap', id: 'found', kind: 'bar', lat: 41.87, lon: -87.638 }] } });
  });
  await page.goto('/plan/' + id + '/add');
  await page.getByTestId('station-select').selectOption('CUS');
  await page.getByTestId('search-input').fill('first');
  const answered = page.waitForResponse('**/api/places/search**');
  await page.getByTestId('search-button').click();
  await page.getByTestId('search-input').fill('second');
  release();
  await answered;
  await expect(page.getByText('first Tap')).toHaveCount(0);
  await expect(page.getByTestId('search-button')).toBeEnabled();
});

test('results already shown disappear when the query changes', async ({ page }) => {
  const { itineraryId: id } = await openEditor(page, 'Search Shown');
  await page.route('**/api/places/nearby**', route => route.fulfill({ json: { venues: [] } }));
  await page.route('**/api/places/search**', route => route.fulfill({ json: { venues: [{ source: 'google', name: 'First Tap', id: 'found', kind: 'bar', lat: 41.87, lon: -87.638 }] } }));
  await page.goto('/plan/' + id + '/add');
  await page.getByTestId('station-select').selectOption('CUS');
  await page.getByTestId('search-input').fill('first');
  await page.getByTestId('search-button').click();
  await expect(page.getByText('First Tap')).toBeVisible();
  await page.getByTestId('search-input').fill('second');
  await expect(page.getByText('First Tap')).toHaveCount(0);
});

test('the editor recovers when a pending route becomes ready over realtime', async ({ page }) => {
  const pending = '**/api/collections/itineraries/records/*';
  await page.route(pending, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), legs_pending: true } });
  });
  const { itineraryId } = await openEditor(page, 'Pending Route');
  await expect(page.getByText(copy.loadError, { exact: true })).toBeVisible();
  await expect(page.getByTestId('dwell-1')).toHaveCount(0);
  await page.unroute(pending);
  const update = await fetch(`${PB}/api/collections/itineraries/records/${itineraryId}`, {
    method: 'PATCH', headers: { Authorization: await superuserToken(), 'content-type': 'application/json' },
    body: JSON.stringify({ start_time: '12:05' })
  });
  expect(update.ok).toBe(true);
  await expect(page.getByTestId('dwell-1')).toBeVisible();
  await expect(page.getByText(copy.loadError, { exact: true })).toHaveCount(0);
});

test('a retry with an edited Bulletin says the first wording went out', async ({ page }) => {
  const seeded = await openEditor(page, 'Edited Retry');
  // Include a real stop write. Neither the batch nor the recompute it triggers may replace
  // the Save revision used to recognize the retry.
  await page.getByTestId('dwell-1').selectOption('15');
  await page.route('**/api/plan/commit', async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    await route.abort('failed');
  }, { times: 1 });
  await page.getByTestId('save-plan').click();
  await page.getByTestId('bulletin-body').fill('Meet at 5:15.');
  await page.getByTestId('bulletin-send').click();
  await expect(page.locator('.savebar').getByRole('alert')).toBeVisible();
  await page.getByTestId('bulletin-body').fill('Meet at 5:45.');
  await page.getByTestId('bulletin-send').click();
  await expect(page.locator('.savebar').getByRole('alert')).toHaveText(copy.savedEarlier);
  await expect(page).toHaveURL(new RegExp(`/plan/${seeded.itineraryId}/edit$`));
});
