import { expect, test } from '@playwright/test';
import { clearRoutes, login, seedLockedCrawl, PB, superuserToken, seedDraftRoute } from './helpers';
import { copy } from '../../src/lib/labels';

const ADMIN = process.env.ADMIN_PASSWORD ?? 'admin-test-password';
const CREW = process.env.CREW_PASSWORD ?? 'crew-test-password';
const DATE = '2026-12-26';

async function openEditor(page: import('@playwright/test').Page, name: string, password: string) {
  await login(page, name, password);
  await clearRoutes();
  const seeded = await seedLockedCrawl({
    ownerName: name,
    eventDate: DATE,
    startTime: '12:00',
    departAt: '2026-12-26T20:34:00.000Z',
    arriveAt: '2026-12-26T20:49:00.000Z',
    extraVenueAtFirstStation: true
  });
  await page.goto(`/plan/${seeded.itineraryId}/edit`);
  return seeded;
}

async function stops(id: string): Promise<Array<{ name: string; order: number; dwell_min: number }>> {
  const filter = encodeURIComponent('itinerary="' + id + '"');
  const resp = await fetch(PB + '/api/collections/stops/records?sort=order,created&filter=' + filter, {
    headers: { Authorization: await superuserToken() }
  });
  expect(resp.ok).toBe(true);
  return (await resp.json()).items;
}
test('draft remove and append normalizes all orders', async ({ page }) => {
  const ownerName = 'Test Order';
  await login(page, ownerName, ADMIN);
  await clearRoutes();
  const { itineraryId: id } = await seedDraftRoute({
    ownerName,
    eventDate: DATE,
    startTime: '11:00',
    startStation: { id: 'AURORA', name: 'Aurora' },
    stops: ['NAPERVILLE', 'LAGRANGE', 'CUS'].map((station_id) => ({
      name: station_id + ' Pub',
      station_id,
      station_name: station_id,
      direction: 'out'
    }))
  });
  page.on('dialog', (d) => d.accept());
  await page.goto('/plan/' + id + '/edit');
  await page.getByTestId('remove-0').click();
  await expect.poll(async () => (await stops(id)).map((s) => s.order)).toEqual([2, 3]);
  await page.getByTestId('station-dot-CUS').click();
  await page.getByTestId('manual-name').fill('Final Venue');
  await page.getByTestId('manual-add').click();
  await expect.poll(async () => (await stops(id)).map((s) => s.order)).toEqual([1, 2, 3]);
});
test('a stale title-only save from another tab cannot restore the old train', async ({ page, context }) => {
  const { itineraryId: id } = await openEditor(page, 'Test Train', ADMIN);
  const b = await context.newPage();
  await b.goto('/plan/' + id + '/edit');
  await expect(b.getByTestId('dwell-1')).toHaveValue('135');
  await page.getByTestId('dwell-1').selectOption('15');
  const save = async (tab: typeof page) => {
    await expect(tab.getByTestId('save-plan')).toBeEnabled();
    await tab.getByTestId('save-plan').click();
    await tab.getByTestId('bulletin-skip').click();
    await expect(tab).toHaveURL(new RegExp('/plan/' + id + '$'));
  };
  const dwell = async () => (await stops(id)).slice(0, 2).reduce((a, s) => a + s.dwell_min, 0);
  await save(page);
  expect(await dwell()).toBe(15);
  await b.getByTestId('route-title').fill('A Different Title');
  await b.getByTestId('route-title').press('Enter');
  await b.getByTestId('save-plan').click();
  await b.getByTestId('bulletin-skip').click();
  await expect(b.getByText(copy.routeMovedOn)).toBeVisible();
  expect(await dwell()).toBe(15);
});
test('failed save leaves all stops intact', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  const { itineraryId: id } = await openEditor(page, 'Test Walk', ADMIN);
  await page.route('**/api/places/search**', (r) =>
    r.fulfill({
      json: { venues: [{ source: 'google', id: 'far', name: 'Far Tap', kind: 'bar', lat: 41.976, lon: -87.6389 }] }
    })
  );
  await page.getByTestId('remove-1').click();
  await expect(page.getByText('The Second Round')).toBeHidden();
  await page.getByTestId('station-dot-CUS').click();
  await page.getByTestId('search-input').fill('Far Tap');
  await page.getByTestId('search-button').click();
  await page.getByTestId('venue-far').click();
  await page.getByTestId('sheet-add').click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.getByText('Far Tap')).toBeVisible();
  await expect(page.getByTestId('save-plan')).toBeEnabled();
  expect((await stops(id)).length).toBe(3);
  const pending = page.waitForResponse('**/api/plan/commit');
  await page.getByTestId('save-plan').click();
  await page.getByTestId('bulletin-skip').click();
  const res = await pending;
  expect(res.request().postDataJSON().stops.at(-1).walk_min).toBeGreaterThan(120);
  expect(res.status()).toBe(400);
  expect((await stops(id)).map((s) => s.name)).toEqual([
    'The Whistle Stop',
    'The Second Round',
    'Berwyn Beer Hall'
  ]);
});
test('failed Metra next call shows an interruption', async ({ page }) => {
  await login(page, 'Test Board', ADMIN);
  await clearRoutes();
  await seedLockedCrawl({
    ownerName: 'Test Board',
    eventDate: DATE,
    startTime: '12:00',
    departAt: '2026-12-26T20:34:00.000Z',
    arriveAt: '2026-12-26T20:49:00.000Z'
  });
  await page.clock.install({ time: new Date('2026-12-26T19:00:00.000Z') });
  await page.route('**/api/metra/next**', (r) => r.fulfill({ status: 503, json: {} }));
  const done = page.waitForResponse('**/api/metra/next**');
  await page.goto('/live');
  await done;
  await expect(page.getByTestId('departure-board')).toContainText(copy.trainsUnavailable);
});
test('late station A results cannot display under B', async ({ page }) => {
  const { itineraryId: id } = await openEditor(page, 'Test Venue', ADMIN);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/places/nearby**', async (route) => {
    const station = new URL(route.request().url()).searchParams.get('station');
    if (station === 'CUS') await gate;
    await route.fulfill({
      json: {
        venues: [{ source: 'google', name: station + ' Tap', id: station, kind: 'bar', lat: 41.87, lon: -87.638 }]
      }
    });
  });
  await page.goto('/plan/' + id + '/add');
  await page.getByTestId('station-select').selectOption('CUS');
  await page.getByRole('button', { name: copy.changeStation }).click();
  await page.getByTestId('station-select').selectOption('LAGRANGE');
  await expect(page.getByTestId('venue-LAGRANGE')).toBeVisible();
  const late = page.waitForResponse(/nearby.*CUS/);
  release();
  await late;
  await expect(page.getByTestId('venue-CUS')).toBeHidden();
  await expect(page.locator('p.meta strong')).toHaveText('La Grange Road');
});
test('a delayed session refresh in the other tab cannot restore the cookie after logout', async ({
  page,
  context
}) => {
  await clearRoutes();
  await login(page, 'Test Rider', CREW);
  await page.goto('/');
  await expect(page.getByTestId('name')).toHaveText('Test Rider');
  const b = await context.newPage();
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  await b.route('**/api/crawl/me', async (r) => {
    const answer = await r.fetch();
    await gate;
    await r.fulfill({ response: answer });
  });
  const called = b.waitForRequest('**/api/crawl/me');
  await b.goto('/');
  await called;
  await page.getByTestId('menu').click();
  await page.getByTestId('logout').click();
  await expect(page).toHaveURL(/\/login$/);
  const present = async () => (await context.cookies()).some((c) => c.name === 'pb_auth');
  expect(await present()).toBe(false);
  release();
  await expect(b).toHaveURL(/\/login$/);
  expect(await present()).toBe(false);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
});

test('a late Bulletin collision rolls back the rename, stop deletion and leg changes', async ({ page }) => {
  const { itineraryId: id } = await openEditor(page, 'Test Rollback', ADMIN);
  const headers = { Authorization: await superuserToken(), 'content-type': 'application/json' };
  const route = async () => (await fetch(PB + '/api/collections/itineraries/records/' + id, { headers })).json();
  const before = await route();
  const original = await stops(id);
  const readLegs = async () => {
    const filter = encodeURIComponent(`itinerary="${id}"`);
    const res = await fetch(`${PB}/api/collections/legs/records?filter=${filter}&sort=id`, { headers });
    expect(res.ok).toBe(true);
    return (await res.json()).items;
  };
  const bulletin = await fetch(PB + '/api/collections/broadcasts/records', {
    method: 'POST',
    headers,
    body: JSON.stringify({ itinerary: id, kind: 'message', body: 'Already posted', created_by: before.created_by })
  });
  expect(bulletin.ok).toBe(true);
  const existing = await bulletin.json();
  await page.route('**/api/plan/commit', async (r) => {
    const payload = r.request().postDataJSON();
    payload.bulletin.id = existing.id;
    await r.continue({ postData: JSON.stringify(payload) });
  });
  page.on('dialog', (d) => d.accept());
  await page.getByTestId('route-title').fill('Rollback Test');
  await page.getByTestId('route-title').press('Enter');
  await page.getByTestId('remove-1').click();
  await page.getByTestId('save-plan').click();
  await expect(page.getByTestId('bulletin-send')).toBeVisible();
  const originalLegs = await readLegs();
  expect(originalLegs.length).toBeGreaterThan(0);
  const response = page.waitForResponse('**/api/plan/commit');
  await page.getByTestId('bulletin-send').click();
  expect((await response).ok()).toBe(false);
  expect(await route()).toMatchObject({ title: before.title, plan_revision: before.plan_revision });
  expect(await stops(id)).toEqual(original);
  expect(await readLegs()).toEqual(originalLegs);
});

test('an old refresh cannot restore a previous user after a shared cookie switch', async ({ page, context }) => {
  await clearRoutes();
  await login(page, 'First Session', CREW);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/crawl/me', async route => {
    const answer = await route.fetch();
    await gate;
    await route.fulfill({ response: answer });
  }, { times: 1 });
  const called = page.waitForRequest('**/api/crawl/me');
  await page.goto('/');
  await called;
  const other = await context.newPage();
  await login(other, 'Next Session', CREW);
  release();
  await expect(page.getByTestId('name')).toHaveText('Next Session');
  await other.goto('/');
  await expect(other.getByTestId('name')).toHaveText('Next Session');
});

test('a pending addition keeps a newer rename and holds Save until applied', async ({ page }) => {
  await openEditor(page, 'Pending Addition', ADMIN);
  await page.getByTestId('station-dot-CUS').click();
  await page.getByTestId('manual-name').fill('Delayed Stop');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/metra/stations**', async route => {
    await gate;
    await route.continue();
  });
  const pending = page.waitForRequest('**/api/metra/stations**');
  await page.getByTestId('manual-add').click();
  await pending;
  const title = page.getByTestId('route-title');
  const checked = page.waitForResponse('**/api/plan/title-check?**');
  await title.fill('Changed While Adding');
  await title.press('Enter');
  expect((await checked).ok()).toBe(true);
  await expect(page.getByTestId('save-plan')).toBeDisabled();
  release();
  await expect(page.getByText('Delayed Stop', { exact: true })).toBeVisible();
  await expect(title).toHaveValue('Changed While Adding');
  await expect(page.getByTestId('save-plan')).toBeEnabled();
  await page.getByTestId('save-plan').click();
  const commit = page.waitForResponse('**/api/plan/commit');
  await page.getByTestId('bulletin-send').click();
  const result = await commit;
  expect(result.request().postDataJSON().title).toBe('Changed While Adding');
  expect(result.ok()).toBe(true);
});
