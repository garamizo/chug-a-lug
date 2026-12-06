import { expect, test, type Page } from '@playwright/test';
import { PB, clearRoutes, login, seedLockedCrawl, superuserToken, openTab, stubLiveStatus } from './helpers';
import { copy, labels, seeYou, thatWas } from '../../src/lib/labels';
import { fmtDate } from '../../src/lib/time';

const ADMIN = process.env.ADMIN_PASSWORD ?? 'admin-test-password';
const CREW = process.env.CREW_PASSWORD ?? 'crew-test-password';
// Off the event day Live idles, while chat, the Tab's screens and Bulletins carry on, scoped to today.
// The fixture timetable covers 2026-10-26..12-31; the route is dated the 26th, a week after BEFORE.
const BEFORE = new Date('2026-12-19T19:00:00Z');
const EVENT_DAY = new Date('2026-12-26T19:00:00Z');

/** The mirrored route's id, or null if nothing is stored — read straight from IndexedDB so a
 *  stale mirror after a delete cannot be missed (see `$lib/offline.ts`: DB `chugalug`, store
 *  `mirror`, key `route`). */
async function mirroredRouteId(page: Page): Promise<string | null> {
  return page.evaluate(() => new Promise<string | null>((resolve, reject) => {
    const request = indexedDB.open('chugalug', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('mirror')) { db.close(); resolve(null); return; }
      const tx = db.transaction('mirror', 'readonly');
      const read = tx.objectStore('mirror').get('route');
      tx.oncomplete = () => { db.close(); resolve((read.result as { itinerary?: { id: string } } | undefined)?.itinerary?.id ?? null); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }));
}

async function offDay(page: Page, name: string) {
  await page.route('**/api/metra/alerts', (r) => r.fulfill({ json: { mode: 'schedule_only', fetchedAt: null, alerts: [] } }));
  await login(page, name, ADMIN);
  await clearRoutes();
  const ids = await seedLockedCrawl({ ownerName: name, eventDate: '2026-12-26', startTime: '12:00', departAt: '2026-12-26T20:34:00Z', arriveAt: '2026-12-26T20:49:00Z' });
  await page.clock.install({ time: BEFORE });
  return ids;
}

test('off the event day Live says see you and its chat shows only today’s activity', async ({ page }) => {
  const ids = await offDay(page, 'E2E Off Day Board');
  // Yesterday's activity is not on today's Live. A superuser backdates a chat line to yesterday:
  // the server stamps real time, so it is written directly.
  const token = await superuserToken();
  const user = (await (await fetch(`${PB}/api/collections/users/records?filter=${encodeURIComponent('name_key="e2e off day board"')}`, { headers: { Authorization: token } })).json()).items[0];
  const post = (body: string, at?: string) => fetch(`${PB}/api/collections/chat_messages/records`, {
    method: 'POST', headers: { Authorization: token, 'content-type': 'application/json' },
    body: JSON.stringify({ itinerary: ids.itineraryId, user: user.id, body, ...(at ? { at } : {}) })
  });
  expect((await post('From yesterday', new Date(Date.now() - 86_400_000).toISOString())).ok).toBe(true);
  expect((await post('From today')).ok).toBe(true);
  await page.goto('/');
  await expect(page.getByTestId('nav-live')).toBeVisible();
  await expect(page).toHaveURL(/\/$/);                       // no event-day auto-landing
  await page.getByTestId('nav-live').click();
  await expect(page.getByTestId('see-you')).toContainText(seeYou(fmtDate('2026-12-26'), 7));
  await expect(page.getByTestId('departure-board')).toHaveCount(0);
  await expect(page.getByText('From today')).toBeVisible();   // the feed has loaded
  await expect(page.getByText('From yesterday')).toHaveCount(0);
  // Live carries the tab bar so the Tab can be opened; with no stop to file a drink under, it takes none.
  await expect(page.getByTestId('tab-bar')).toBeVisible();
  await openTab(page);
  await expect(page.getByTestId('drink-beer')).toBeDisabled();
  await expect(page.getByText(copy.tabClosed)).toBeVisible();
  // The planner carries no tab bar.
  await page.goto('/plan');
  await expect(page.getByTestId('tab-bar')).toHaveCount(0);
});

test('off the event day a Bulletin pins on Live but not on the planner', async ({ page }) => {
  await offDay(page, 'E2E Off Day Bulletin');
  await page.goto('/notifications');
  await page.getByTestId('action-bulletin').click();
  await page.getByTestId('bulletin-body').fill('Off day: meet at the clock.');
  await page.getByTestId('bulletin-send').click();
  await page.getByRole('link', { name: copy.backToLive }).click();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId('pinned-bulletin')).toBeVisible();
  // In-app navigation keeps the loaded live day, so the Bulletin and the banner would show at once.
  await page.getByTestId('menu').click();
  await page.getByTestId('menu-phase').click();
  await expect(page).toHaveURL(/\/plan$/);
  await expect(page.locator('h1').first()).toBeVisible();
  await expect(page.getByTestId('pinned-bulletin')).toHaveCount(0);
  await expect(page.getByTestId('banner')).toHaveCount(0);
  // Nothing is hidden for good: the day's Bulletins are still listed.
  await page.goto('/notifications');
  await expect(page.getByTestId('bulletin-list')).toContainText('Off day: meet at the clock.');
});

test('off the day the menu has Notifications, Route Planner, Your ticket and Log out; the Conductor also sees Manifest in red', async ({ page }) => {
  await offDay(page, 'E2E Off Day Menu');
  await page.goto('/');
  await page.getByTestId('menu').click();
  for (const id of ['menu-notifications', 'menu-phase', 'menu-account', 'logout', 'menu-manifest']) await expect(page.getByTestId(id)).toBeVisible();
  await expect(page.getByTestId('menu-phase')).toHaveText(labels.planningPhase);
  for (const id of ['menu-crew', 'menu-route', 'menu-bulletin']) await expect(page.getByTestId(id)).toHaveCount(0);
  // Shakedown Run is staging-only: it follows the simulation clock being enabled.
  await expect(page.getByTestId('menu-manifest')).toHaveClass(/conductor/);
  await expect(page.getByTestId('menu-manifest')).toHaveCSS('color', 'rgb(255, 138, 128)');
  await expect(page.getByTestId('menu-notifications')).not.toHaveClass(/conductor/);
});

for (const [name, time, label, href] of [
  ['on the event day', EVENT_DAY, labels.livePhase, '/live'],
  ['the day after', new Date('2026-12-27T19:00:00Z'), labels.wrapUpPhase, '/live/closing']
] as const) {
  test(`the menu's phase item ${name} reads ${label}`, async ({ page }) => {
    await page.route('**/api/metra/**', (r) => r.fulfill({ json: { mode: 'schedule_only', fetchedAt: null, trips: [], alerts: [] } }));
    await login(page, `E2E Menu Phase ${label}`, ADMIN);
    await clearRoutes();
    await seedLockedCrawl({ ownerName: `E2E Menu Phase ${label}`, eventDate: '2026-12-26', startTime: '12:00', departAt: '2026-12-26T20:34:00Z', arriveAt: '2026-12-26T20:49:00Z' });
    await page.clock.install({ time });
    // The phase reads the server's day, so the server's answer is the faked time too.
    await page.route('**/api/day', (r) => r.fulfill({ json: { today: time.toISOString().slice(0, 10), now: time.toISOString() } }));
    await page.goto('/live');
    await page.getByTestId('menu').click();
    await expect(page.getByTestId('menu-phase')).toHaveText(label);
    await page.getByTestId('menu-phase').click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
  });
}

test('the Conductor makes a route current and another phone’s Live follows it', async ({ page, browser }) => {
  const first = await offDay(page, 'E2E Make Current');
  // Locked later, so it is the newest-locked fallback until the Conductor chooses.
  const second = await seedLockedCrawl({ ownerName: 'E2E Make Current', eventDate: '2026-12-12', startTime: '12:00', departAt: '2026-12-12T20:34:00Z', arriveAt: '2026-12-12T20:49:00Z', firstStopName: 'The Switchyard' });
  const crew = await (await browser.newContext()).newPage();
  await crew.route('**/api/metra/alerts', (r) => r.fulfill({ json: { mode: 'schedule_only', fetchedAt: null, alerts: [] } }));
  await login(crew, 'E2E Make Current Crew', CREW);
  // The crew phone is on the first route's day: the second route is behind it.
  await crew.clock.install({ time: EVENT_DAY });
  await crew.goto('/live');
  await expect(crew.getByTestId('see-you')).toContainText(second.title);
  await expect(crew.getByTestId('see-you')).toContainText(thatWas(fmtDate('2026-12-12')));

  await page.goto(`/plan/${first.itineraryId}`);
  await page.getByTestId('make-current').click();
  await expect(page.getByTestId('current-route')).toBeVisible();

  await expect(crew.getByTestId('departure-board')).toBeVisible();
  await expect(crew.getByText('The Whistle Stop').first()).toBeVisible();
  await expect(crew.getByTestId('see-you')).toHaveCount(0);
  await crew.context().close();
});

test('a watcher falls back after the Conductor deletes the current route', async ({ page, browser }) => {
  const ids = await offDay(page, 'E2E Delete Current');
  const crew = await (await browser.newContext()).newPage();
  await crew.route('**/api/metra/alerts', (r) => r.fulfill({ json: { mode: 'schedule_only', fetchedAt: null, alerts: [] } }));
  await login(crew, 'E2E Delete Current Crew', CREW);
  await crew.clock.install({ time: EVENT_DAY });
  await crew.goto('/live');
  await expect(crew.getByTestId('departure-board')).toBeVisible();
  // The offline mirror is saved once the route has loaded, so it can be checked after the delete.
  await expect.poll(() => mirroredRouteId(crew)).toBe(ids.itineraryId);

  await page.goto('/plan');
  page.once('dialog', (d) => d.accept());
  await page.getByTestId(`delete-route-${ids.itineraryId}`).click();
  await expect(page.getByTestId(`route-link-${ids.itineraryId}`)).toHaveCount(0);

  // The crew phone's own `itineraries`/`crawl_settings` subscriptions pick up the delete without
  // a reload — no locked route is left, so Live falls back to "no active route", not the deleted
  // route's title.
  await expect(crew.getByTestId('no-active-route')).toBeVisible({ timeout: 10_000 });
  await expect(crew.getByText('The Whistle Stop')).toHaveCount(0);

  // The mirror must not resurrect the deleted route on a later offline reload: `clearMirror` drops
  // it once the authoritative read comes back empty. This harness has no service worker in dev
  // mode, so a real `setOffline` reload cannot load the app shell; read the mirror directly instead.
  await expect.poll(() => mirroredRouteId(crew)).toBeNull();
  await crew.close();
});

test('off the event day the crew gets the tab bar on The Route and the Crew Board, and The Route stays read-only', async ({ page, browser }) => {
  await offDay(page, 'E2E Off Day Crew Nav');
  const crew = await browser.newPage();
  try {
    await crew.route('**/api/metra/alerts', (r) => r.fulfill({ json: { mode: 'schedule_only', fetchedAt: null, alerts: [] } }));
    await crew.clock.install({ time: BEFORE });
    await login(crew, 'E2E Off Day Crew Rider', CREW);
    await crew.goto('/live');
    await expect(crew.getByTestId('tab-bar')).toBeVisible();
    await crew.getByTestId('tab-route').click();
    await expect(crew).toHaveURL(/\/route$/);
    await expect(crew.getByTestId('tab-bar')).toBeVisible();
    await expect(crew.getByTestId('tab-route')).toHaveAttribute('aria-current', 'page');
    await expect(crew.getByTestId('locked-on')).toBeVisible();
    for (const id of ['edit-route', 'set-here-0', 'remove-0', 'dwell-0', 'up-1', 'add-stop', 'start-time']) await expect(crew.getByTestId(id)).toHaveCount(0);
    await crew.getByTestId('tab-crew').click();
    await expect(crew).toHaveURL(/\/crew$/);
    await expect(crew.getByTestId('tab-bar')).toBeVisible();
    // The planner carries no tab bar.
    await crew.goto('/plan');
    await expect(crew.getByTestId('tab-bar')).toHaveCount(0);
  } finally { await crew.close(); }
});

test('the Metra credit sits above the tab bar at the bottom of Live', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubLiveStatus(page);
  await offDay(page, 'E2E Off Day Credit');
  await page.goto('/live');
  await expect(page.getByTestId('tab-bar')).toBeVisible();
  const credit = page.getByTestId('metra-credit');
  await expect(credit).toContainText('Nov 14, 2026');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(async () => {
    const c = await credit.boundingBox();
    const bar = await page.getByTestId('tab-bar').boundingBox();
    return c && bar ? bar.y - (c.y + c.height) : -1;
  }).toBeGreaterThanOrEqual(0);
  await expect(credit).toBeInViewport({ ratio: 1 });
});
