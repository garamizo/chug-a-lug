import { expect, test, type Locator, type Page } from '@playwright/test';
import { clearRoutes, expectRaisedClose, login, openSheetFromScrolledPage, seedLockedCrawl, openTab, swipe, tapDrink } from './helpers';
import { copy } from '../../src/lib/labels';

const ADMIN = process.env.ADMIN_PASSWORD ?? 'admin-test-password';
const CREW = process.env.CREW_PASSWORD ?? 'crew-test-password';
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

async function longPress(page: Page, target: Locator) {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + 12, box.y + 8);
  await page.mouse.down();
  await page.clock.runFor(500);   // past HOLD_MS (450) on the page's own clock
  await page.mouse.up();
}

async function liveDay(page: Page, name: string) {
  await page.route('**/api/metra/**', (r) => r.fulfill({ json: { mode: 'schedule_only', fetchedAt: null, trips: [], alerts: [] } }));
  await login(page, name, ADMIN);
  await clearRoutes();
  const ids = await seedLockedCrawl({ ownerName: name, eventDate: '2026-12-26', startTime: '12:00', departAt: '2026-12-26T20:34:00Z', arriveAt: '2026-12-26T20:49:00Z' });
  await page.clock.install({ time: new Date('2026-12-26T19:00:00Z') });
  await page.goto('/live');
  await expect(page.getByTestId('departure-board')).toBeVisible();
  return ids;
}

test('the route strip shows where the crew is; a stop, tapped or shared, opens its sheet over Live and back closes it', async ({ page }) => {
  const ids = await liveDay(page, 'E2E Stop Sheet');
  // The route strip shows where the crew is. The seeded crawl rides a train to its second bar: track,
  // not a walking line, and a beer for a bar.
  await expect(page.getByTestId('strip-stop-0')).toHaveAttribute('aria-current', 'step');
  await expect(page.getByTestId('strip-stop-1')).not.toHaveAttribute('aria-current', 'step');
  await expect(page.getByTestId('strip-station-1')).toHaveAttribute('data-arrive', 'train');
  await expect(page.getByTestId('strip-station-0')).toHaveAttribute('data-leave', 'train');
  await expect(page.getByTestId('strip-station-1').locator('.dot')).toHaveText('🍺');
  await page.getByTestId('route-strip').locator('[aria-current="step"]').click();
  await expect(page).toHaveURL(new RegExp(`/live\\?stop=${ids.firstStopId}$`));
  await expect(page.getByTestId('sheet-name')).toHaveText('The Whistle Stop');
  await expect(page.getByTestId('sheet-walk')).toHaveAttribute('href', /travelmode=walking/);
  await expect(page.getByTestId('sheet-call')).toHaveCount(0);
  // The sheet scrolls on its own; Live underneath must not move with it.
  await expect(page.getByTestId('stop-sheet-body')).toHaveCSS('overscroll-behavior-y', 'contain');
  await expect(page.locator('html')).toHaveCSS('overflow-y', 'hidden');
  // A swipe that starts inside the sheet's scroller still pages to the next stop.
  const body = (await page.getByTestId('stop-sheet-body').boundingBox())!;
  const mid = { y: body.y + body.height / 2 };
  await swipe(page, { x: body.x + body.width - 40, y: mid.y }, { x: body.x + 40, y: mid.y });
  await expect(page.getByTestId('sheet-name')).toHaveText('Berwyn Beer Hall');
  await page.getByTestId('sheet-prev').click();
  await expect(page.getByTestId('sheet-name')).toHaveText('The Whistle Stop');
  await page.getByTestId('sheet-next').click();
  await expect(page.getByTestId('sheet-name')).toHaveText('Berwyn Beer Hall');
  // The X straddles the sheet's top edge, at the right, and stays there however far the sheet scrolls.
  await expectRaisedClose(page, 'stop-sheet', 'sheet-close', 'stop-sheet-body');
  await page.goBack();
  await expect(page.locator('html')).not.toHaveCSS('overflow-y', 'hidden');
  await expect(page.getByTestId('stop-sheet')).toBeHidden();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId('departure-board')).toBeVisible();

  // The strip opens any stop, even from a scrolled Live, and a shared stop link opens the sheet; closing it stays on Live.
  await openSheetFromScrolledPage(page, page.getByTestId('strip-stop-1'), 'stop-sheet');
  await expect(page.getByTestId('sheet-name')).toHaveText('Berwyn Beer Hall');
  // A tap inside the sheet keeps it; a tap on the dimmed screen behind closes it.
  await page.getByTestId('sheet-name').click();
  await expect(page.getByTestId('stop-sheet')).toBeVisible();
  await page.mouse.click(20, 20);
  await expect(page.getByTestId('stop-sheet')).toBeHidden();
  await expect(page).toHaveURL(/\/live$/);
  await page.goto(`/live?stop=${ids.secondStopId}`);
  await expect(page.getByTestId('sheet-name')).toHaveText('Berwyn Beer Hall');
  await page.getByTestId('sheet-close').click();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId('stop-sheet')).toBeHidden();
});

test('an open viewer renews Download Original without reloading the displayed photo', async ({ page }) => {
  await liveDay(page, 'E2E Viewer Renewal');
  await page.getByTestId('freight-input').setInputFiles({ name: 'bar.gif', mimeType: 'image/gif', buffer: GIF });
  const item = page.getByTestId('freight-open-0');
  await item.click();
  const viewer = page.getByTestId('lightbox');
  const download = viewer.locator('a').first();
  const image = viewer.locator('img').first();
  await expect(download).toBeVisible();
  await expect.poll(async () => !!(await download.getAttribute('href'))?.includes('token=')).toBe(true);
  const original = await download.getAttribute('href');
  const displayed = await image.getAttribute('src');
  const token = (url: string | null) => new URL(url!).searchParams.get('token');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const renewed = async () => token(await item.locator('img').getAttribute('src'));
  await expect.poll(async () => await renewed() !== token(original)).toBe(true);
  expect(token(await download.getAttribute('href')) === await renewed()).toBe(true);
  expect(await image.getAttribute('src') === displayed).toBe(true);
});

test('a photo opened from the sheet sits above it, and back steps out one layer at a time', async ({ page }) => {
  await liveDay(page, 'E2E Sheet Photo');
  await page.getByTestId('freight-input').setInputFiles({ name: 'bar.gif', mimeType: 'image/gif', buffer: GIF });
  await expect(page.getByTestId('freight-open-0')).toBeVisible();
  await page.getByTestId('route-strip').locator('[aria-current="step"]').click();
  await expect(page.getByTestId('sheet-close')).toBeVisible();
  const x = (await page.getByTestId('sheet-close').boundingBox())!;
  await page.getByTestId('stop-sheet').locator('.gallery button').first().click();
  await expect(page.getByTestId('lightbox')).toBeVisible();
  // The photo covers the sheet's raised X too: it is not left poking out above the viewer.
  expect(await page.evaluate(({ cx, cy }) => !!document.elementFromPoint(cx, cy)?.closest('[data-testid="sheet-close"]'),
    { cx: x.x + x.width / 2, cy: x.y + x.height / 2 })).toBe(false);
  await page.getByTestId('lightbox-close').click();          // the viewer's own control must be clickable
  await expect(page.getByTestId('lightbox')).toBeHidden();
  await expect(page.getByTestId('stop-sheet')).toBeVisible();
  await page.getByTestId('stop-sheet').locator('.gallery button').first().click();
  await page.goBack();
  await expect(page.getByTestId('lightbox')).toBeHidden();
  await expect(page.getByTestId('stop-sheet')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('stop-sheet')).toBeHidden();
  await expect(page).toHaveURL(/\/live$/);
});

test('on the event day The Route opens stops in the sheet, and the Conductor reaches the locked-route editor from there', async ({ page }) => {
  const ids = await liveDay(page, 'E2E Route Sheet');
  await page.getByTestId('tab-route').click();
  await page.getByTestId('stop-link-1').click();
  await expect(page.getByTestId('sheet-name')).toHaveText('Berwyn Beer Hall');
  await expect(page).toHaveURL(/\/route\?stop=/);
  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('stop-sheet')).toBeHidden();
  // Not a direct link to the planner: the locked-route editor, with its warning.
  await page.getByTestId('edit-route').click();
  await expect(page).toHaveURL(new RegExp(`/plan/${ids.itineraryId}/edit$`));
  await expect(page.getByTestId('live-route-warning')).toBeVisible();
});

test('the crew can talk and Cheers each other across phones', async ({ page, browser }) => {
  await liveDay(page, 'E2E Chat Host');
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    await other.clock.install({ time: new Date('2026-12-26T19:00:00Z') });
    await login(other, 'E2E Chat Guest', CREW);
    await other.goto('/live');
    await other.getByTestId('chat-input').fill('Grabbing a table in the back');
    await other.getByTestId('chat-send').click();
    await expect(other.getByTestId('chat-input')).toHaveValue('');
    const message = page.getByTestId('crew-chat').locator('article', { hasText: 'Grabbing a table in the back' });
    await expect(message).toContainText('E2E Chat Guest');
    const cheersButton = message.getByRole('button', { name: /Cheers/ });
    const otherMessage = other.getByTestId('crew-chat').locator('article', { hasText: 'Grabbing a table' });
    await expect(message.getByTestId('chat-avatar')).toHaveText('EG');
    await expect(otherMessage.getByTestId('chat-avatar')).toHaveCount(0);
    await expect(otherMessage).toHaveClass(/mine/);
    // Actions hide until the bubble is pressed and held.
    await expect(cheersButton).toHaveCount(0);
    await longPress(page, message);
    await cheersButton.click();
    await expect(message.getByTestId('chat-cheers')).toHaveClass(/on/);
    await expect(otherMessage.getByTestId('chat-cheers')).toContainText('1');
    await longPress(page, message);
    await expect(cheersButton).toHaveAttribute('aria-pressed', 'true');
    await expect(message.getByTestId('chat-menu').getByRole('button')).toHaveCount(7);
    await message.getByRole('button', { name: 'Heart' }).click();
    await expect(otherMessage.getByTestId('chat-cheers')).toContainText('❤️');
    await longPress(page, message);
    await message.getByRole('button', { name: 'Heart' }).click();
    await expect(otherMessage.getByTestId('chat-cheers')).toHaveCount(0);
    await longPress(page, message);
    await cheersButton.click();
    await expect(otherMessage.getByTestId('chat-cheers')).toContainText('🍻');
    await longPress(page, message);
    await cheersButton.click();
    await expect(message.getByTestId('chat-cheers')).toHaveCount(0);
    await expect(otherMessage.getByTestId('chat-cheers')).toHaveCount(0);
    // Only the author is offered Delete, and it removes the message for everyone.
    await longPress(page, message);
    await expect(message.getByRole('button', { name: copy.deleteMessage })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await longPress(other, otherMessage);
    await otherMessage.getByRole('button', { name: copy.deleteMessage }).click();
    await expect(message).toHaveCount(0);
  } finally { await context.close(); }
});

test('a Freight photo is labelled in chat, back closes its viewer, and a fast double tap on close never pops past Live', async ({ page }) => {
  await liveDay(page, 'E2E Double Close');
  await page.getByTestId('freight-input').setInputFiles({ name: 'bar.gif', mimeType: 'image/gif', buffer: GIF });
  await expect(page.getByTestId('crew-chat').getByRole('button', { name: copy.openFreightPhoto })).toBeVisible();
  await page.getByTestId('freight-open-0').click();
  await expect(page.getByTestId('lightbox')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('lightbox')).toBeHidden();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId('departure-board')).toBeVisible();

  await page.getByTestId('freight-open-0').click();
  await expect(page.getByTestId('lightbox')).toBeVisible();
  await page.getByTestId('lightbox-close').dblclick();
  await expect(page.getByTestId('lightbox')).toBeHidden();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId('departure-board')).toBeVisible();

  await page.getByTestId('route-strip').locator('[aria-current="step"]').click();
  await expect(page.getByTestId('stop-sheet')).toBeVisible();
  await page.getByTestId('sheet-close').dblclick();
  await expect(page.getByTestId('stop-sheet')).toBeHidden();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId('departure-board')).toBeVisible();
});

test('the first beer is celebrated in chat, and Live leaves the Crew Board to the tab bar', async ({ page }) => {
  await liveDay(page, 'E2E Podium');
  await openTab(page);
  await tapDrink(page, 'beer');
  await expect(page.getByTestId('crew-chat').locator('article.spike').filter({ hasText: 'Pathfinder' })).toContainText('Pathfinder · E2E Podium — first 🍺 Beer');
  await page.getByTestId('tab-close').click();
  await expect(page.getByTestId('leaderboard')).toHaveCount(0);
  await page.getByTestId('tab-crew').click();
  await expect(page).toHaveURL(/\/crew$/);
});
