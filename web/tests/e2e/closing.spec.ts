import { expect, test, type Page } from '@playwright/test';
import { clearRoutes, closingLegOf, login, sealSnapshot, seedLockedCrawl } from './helpers';
import { copy, labels } from '../../src/lib/labels';

const ADMIN = process.env.ADMIN_PASSWORD ?? 'admin-test-password';
// Mid-crawl on the event day: the train home has not arrived, so there is no Closing Time yet.
// The night itself plays in the simulation suite (tests/sim/closing.spec.ts), which moves the server's clock;
// here the server's watcher is off, so a later day's snapshot is written by the test as the server would.
const EVENT_DAY = new Date('2026-12-26T19:00:00Z');
const DAY_AFTER = new Date('2026-12-27T19:00:00Z');
const MESSAGE = 'Sealed and delivered';

test('before Closing Time the reel says when it starts, links back to Live, and nothing from the app sits over it', async ({ page }) => {
  await page.route('**/api/metra/**', (r) => r.fulfill({ json: { mode: 'schedule_only', fetchedAt: null, trips: [], alerts: [] } }));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await login(page, 'E2E Closing Early', ADMIN);
  await clearRoutes();
  await seedLockedCrawl({ ownerName: 'E2E Closing Early', eventDate: '2026-12-26', startTime: '12:00',
    departAt: '2026-12-26T20:34:00Z', arriveAt: '2026-12-26T20:49:00Z' });
  await page.clock.install({ time: EVENT_DAY });

  // A Bulletin to pin, posted from Notifications, and the event day's chrome on another screen.
  await page.goto('/notifications');
  await page.getByTestId('action-bulletin').click();
  await page.getByTestId('bulletin-body').fill('Meet at the clock.');
  await page.getByTestId('bulletin-send').click();
  await expect(page.getByTestId('pinned-bulletin')).toBeVisible();
  await page.goto('/route');
  await expect(page.getByTestId('banner')).toBeVisible();
  await expect(page.getByTestId('tab-bar')).toBeVisible();
  await expect(page.getByTestId('pinned-bulletin')).toBeVisible();

  // Direct entry: a full-screen dialog of its own, with no banner, Bulletin or tab bar.
  await page.goto('/live/closing');
  const reel = page.getByTestId('closing-reel');
  await expect(reel).toBeVisible();
  await expect(reel).toHaveAttribute('aria-modal', 'true');
  await expect(reel).toContainText(copy.closingNotYet);
  await expect(page.getByTestId('banner')).toHaveCount(0);
  await expect(page.getByTestId('tab-bar')).toHaveCount(0);
  await expect(page.getByTestId('pinned-bulletin')).toHaveCount(0);
  await expect(page.getByTestId('reel-loading')).toHaveCount(0);

  // Back to Live leaves the way ✕ does: the reel's entry becomes Live, so Back goes on to the screen before.
  await reel.getByRole('link', { name: copy.backToLive }).click();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId('departure-board')).toBeVisible();
  await expect(page.getByTestId('tab-bar')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/route$/);

  await page.goForward();
  await expect(page).toHaveURL(/\/live$/);
  // ✕ on a reel entered directly has no Live behind it: it replaces itself with Live.
  await page.goto('/live/closing');
  await page.getByTestId('reel-close').click();
  await expect(page).toHaveURL(/\/live$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId('closing-reel')).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** An in-app link to `href`, clicked inside `within`: stands in for Live's Play and for any link out of the reel. */
async function follow(page: Page, within: string, href: string) {
  await page.evaluate(([sel, to]) => {
    const a = document.createElement('a');
    a.href = to; a.textContent = 'follow'; a.dataset.testid = 'follow';
    document.querySelector(sel)!.append(a);
  }, [within, href]);
  await page.getByTestId('follow').click();
}

test('✕ goes back only when Live is behind the reel, and always leaves', async ({ page }) => {
  await page.route('**/api/metra/**', (r) => r.fulfill({ json: { mode: 'schedule_only', fetchedAt: null, trips: [], alerts: [] } }));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await login(page, 'E2E Closing Leave', ADMIN);
  await clearRoutes();
  await seedLockedCrawl({ ownerName: 'E2E Closing Leave', eventDate: '2026-12-26', startTime: '12:00',
    departAt: '2026-12-26T20:34:00Z', arriveAt: '2026-12-26T20:49:00Z' });
  await page.clock.install({ time: EVENT_DAY });

  // Opened from Live: ✕ is Back, so Live's own history is untouched.
  await page.goto('/route');
  await page.goto('/live');
  await expect(page.getByTestId('departure-board')).toBeVisible();
  await follow(page, 'main', '/live/closing');
  await expect(page.getByTestId('closing-reel')).toBeVisible();
  await page.getByTestId('reel-close').dblclick();
  await expect(page).toHaveURL(/\/live$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/route$/);

  // Entered directly, left for Live by a link, then Back into the reel: Live is ahead of it, not behind,
  // so ✕ must not go back (to /route) but replace itself with Live.
  await page.goto('/live/closing');
  await expect(page.getByTestId('closing-reel')).toBeVisible();
  await follow(page, '[data-testid="closing-reel"]', '/live');
  await expect(page.getByTestId('departure-board')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('closing-reel')).toBeVisible();
  await page.getByTestId('reel-close').click();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId('departure-board')).toBeVisible();
  await expect(page.getByTestId('closing-reel')).toHaveCount(0);
  expect(errors).toEqual([]);
});

/**
 * A route that boards at La Grange, so the planner writes its run home, and its night sealed: a title,
 * the first stop with its venue photo, a Cheered photo, a message and the finale. The phone's clock and
 * the server's day are the day after.
 */
async function sealedNightAfter(page: Page, name: string) {
  await page.route('**/api/metra/**', (r) => r.fulfill({ json: { mode: 'schedule_only', fetchedAt: null, trips: [], alerts: [] } }));
  await login(page, name, ADMIN);
  await clearRoutes();
  const ids = await seedLockedCrawl({ ownerName: name, eventDate: '2026-12-26', startTime: '12:00',
    departAt: '2026-12-26T20:34:00Z', arriveAt: '2026-12-26T20:49:00Z', startStation: { id: 'LAGRANGE', name: 'La Grange Road' } });
  const home = await closingLegOf(ids.itineraryId);
  const place = `place_${ids.firstStopId}.jpg`, photo = 'media_aaaaaaaaaaaaaaa.jpg';
  await sealSnapshot({ itinerary: ids.itineraryId, eventDate: '2026-12-26', closedAt: home.arrive_at, images: [place, photo], slides: [
    { kind: 'title', title: 'Sealed Night', date: '2026-12-26' },
    { kind: 'stop', stopId: ids.firstStopId, name: 'The Whistle Stop', station: 'La Grange Road', at: '2026-12-26T18:05:00.000Z', image: place },
    { kind: 'photo', image: photo, cheers: 2, author: 'Ana', caption: 'Ana at the bar' },
    { kind: 'message', messageId: 'm1', body: MESSAGE, author: 'Ana', cheers: 1 },
    { kind: 'finale', holders: [], caboose: [], total: 3 }
  ] });
  await page.clock.install({ time: DAY_AFTER });
  // The menu's phase reads the server's day: the faked day after too.
  await page.route('**/api/day', (r) => r.fulfill({ json: { today: '2026-12-27', now: DAY_AFTER.toISOString() } }));
  return ids;
}

/** Whether the slide's picture is on screen, loaded with a file token. */
async function pictureLoaded(page: Page, slide: string) {
  const img = page.getByTestId(`reel-slide-${slide}`).locator('img');
  await expect(img).toHaveAttribute('src', /token=/);
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
}

test('the day after, Live says See you and never opens the reel; the menu\'s Closing Time plays the sealed night', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await sealedNightAfter(page, 'E2E Closing After');

  await page.goto('/live');
  await expect(page.getByTestId('see-you')).toBeVisible();
  await page.waitForTimeout(2000);
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId('closing-card')).toHaveCount(0);

  await page.getByTestId('menu').click();
  await expect(page.getByTestId('menu-phase')).toHaveText(labels.wrapUpPhase);
  await page.getByTestId('menu-phase').click();
  await expect(page).toHaveURL(/\/live\/closing$/);
  const reel = page.getByTestId('closing-reel');
  await expect(reel.getByTestId('reel-slide-title')).toContainText('Sealed Night');
  // Step on and pause at each slide (Next plays): its words and its snapshot picture are on screen.
  const next = async () => {
    await reel.getByTestId('reel-next').click();
    await reel.getByRole('button', { name: copy.closingPause, exact: true }).click();
    await expect(reel).toHaveClass(/\bpaused\b/);
  };
  await next();
  await expect(reel.getByTestId('reel-slide-stop')).toContainText('The Whistle Stop');
  await pictureLoaded(page, 'stop');
  await next();
  await expect(reel.getByTestId('reel-slide-photo')).toContainText(`2 ${copy.closingCheers}`);
  await pictureLoaded(page, 'photo');
  await next();
  await expect(reel.getByTestId('reel-slide-message')).toContainText(MESSAGE);
  // Playing again, it runs on to the finale by itself.
  await reel.getByRole('button', { name: copy.closingResume, exact: true }).click();
  await expect(reel.getByTestId('reel-slide-finale')).toContainText(copy.closingFinale, { timeout: 10_000 });
  await reel.getByTestId('reel-done').click();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId('see-you')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the day after, a failed ask shows Try again, and Try again plays the night', async ({ page }) => {
  await sealedNightAfter(page, 'E2E Closing Retry');
  await page.route('**/api/closing/seal', (r) => r.abort());
  await page.goto('/live/closing');
  const reel = page.getByTestId('closing-reel');
  await expect(reel.getByRole('alert')).toHaveText(copy.noSignal);
  await page.unroute('**/api/closing/seal');
  await reel.getByTestId('reel-retry').click();
  await expect(reel.getByTestId('reel-slide-title')).toContainText('Sealed Night');
});
