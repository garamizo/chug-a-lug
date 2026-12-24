import { test, expect } from '@playwright/test';
import { PB, clearRoutes, expectRaisedClose, login, openSheetFromScrolledPage, seedDraftRoute, seedLockedCrawl, openHome, superuserToken } from './helpers';
import { copy, departureMoved, labels, overCap, zeroedOne } from '../../src/lib/labels';
import { todayInTz } from '../../src/lib/time';

// Titles are unique: a Playwright retry must not collide with its own first attempt's draft.
const RUN = Math.random().toString(36).slice(2, 6);

const ADMIN = process.env.ADMIN_PASSWORD ?? 'admin-test-password';

// Both venues are about 100 m from their BNSF station (a 2-minute walk).
const venuesFor: Record<string, unknown[]> = {
  LAGRANGE: [{ source: 'google', id: 'p1', name: 'Test Tavern', kind: 'bar', lat: 41.8155, lon: -87.8694, distanceM: 118, address: '1 Burlington Ave', rating: 4.6, ratingCount: 312 }],
  NAPERVILLE: [{ source: 'osm', id: 'node/2', name: 'Naperville Wine Bar', kind: 'bar', lat: 41.7811, lon: -88.1467, distanceM: 91 }],
  // CUS stands in for the brief's AURORA example: this fixture's BNSF line only serves CUS,
  // LAGRANGE and NAPERVILLE, and the other two already have venue mocks above.
  CUS: [
    { source: 'google', id: 'r9', name: 'Union Diner', kind: 'restaurant', lat: 41.8789, lon: -87.6389, distanceM: 50, rating: 4.9, ratingCount: 900 },
    { source: 'google', id: 'b9', name: 'Union Taproom', kind: 'bar', lat: 41.8789, lon: -87.6389, distanceM: 80, rating: 4.1, ratingCount: 40 },
    { source: 'google', id: 'o9', name: 'Union Arcade', kind: 'other', lat: 41.8789, lon: -87.6389, distanceM: 90 }
  ]
};

test.beforeEach(async ({ page }) => {
  await page.route('**/api/places/nearby**', (route) => {
    const station = new URL(route.request().url()).searchParams.get('station') ?? '';
    return route.fulfill({ json: { station: { id: station, name: station, lat: 0, lon: 0 }, venues: venuesFor[station] ?? [], fetchedAt: '2026-09-19T00:00:00.000Z' } });
  });
  await page.route('**/api/places/attach', (route) => route.fulfill({ status: 503, json: { message: 'Google Places is not configured on the server.' } }));
  await page.route('**/api/places/search**', (route) => route.fulfill({ json: { venues: [] } }));
  await page.route('**/api/places/photos', (route) => route.fulfill({ json: { status: 'none', place: null } }));
});

test('draft with real train times, layover change, card edits, votes, comments, approval and lock', async ({ page }) => {
  await login(page, 'E2E Skipper', ADMIN);
  await openHome(page, 'E2E Skipper');
  await page.getByTestId('nav-plan').click();
  await page.getByTestId('draft-title').fill(`E2E Crawl ${RUN}`);
  await page.getByTestId('create-draft').click();
  // A new draft opens on its edit screen; the view screen is one level up.
  await expect(page).toHaveURL(/\/plan\/[a-z0-9]{15}\/edit$/);
  const editUrl = page.url();
  const draftUrl = editUrl.replace(/\/edit$/, '');

  // Tapping a station circle on the draft opens the picker with that station and direction chosen.
  await page.getByTestId('station-dot-NAPERVILLE').click();
  await expect(page).toHaveURL(/\/add\?station=NAPERVILLE&side=left$/);
  await expect(page.getByTestId('dir-out')).toHaveAttribute('aria-checked', 'true');
  // Tapping a venue opens its sheet; closing it stays on the picker, and Add stop adds it.
  // Opened from a scrolled list, the sheet still sits on the bottom of the screen.
  await openSheetFromScrolledPage(page, page.getByTestId('venue-node-2'), 'venue-sheet');
  await expect(page.getByTestId('venue-sheet')).toContainText('Naperville Wine Bar');
  await expectRaisedClose(page, 'venue-sheet', 'venue-sheet-close', 'venue-sheet-body');
  await page.getByTestId('venue-sheet-close').click();
  await expect(page.getByTestId('venue-sheet')).toBeHidden();
  await expect(page).toHaveURL(/\/add\?station=NAPERVILLE&side=left$/);
  // A tap inside the sheet keeps it; a tap on the dimmed screen behind closes it.
  await page.getByTestId('venue-node-2').click();
  await page.getByTestId('venue-sheet').getByRole('heading', { name: 'Naperville Wine Bar' }).click();
  await expect(page.getByTestId('venue-sheet')).toBeVisible();
  await page.mouse.click(20, 20);
  await expect(page.getByTestId('venue-sheet')).toBeHidden();
  await expect(page).toHaveURL(/\/add\?station=NAPERVILLE&side=left$/);
  await page.getByTestId('venue-node-2').click();
  await page.getByTestId('sheet-add').click();
  await expect(page).toHaveURL(editUrl);
  await expect(page.getByTestId('stop-row-0')).toContainText('Naperville Wine Bar');
  // Board at defaults to Aurora: BN2 leaves it at 11:42 and reaches Naperville 12:05, plus the 2 min walk.
  await expect(page.getByTestId('stop-row-0')).toContainText('12:07 PM');

  // The picker itself offers only the BNSF line, Aurora first and Union Station last.
  await page.goto(`${draftUrl}/add`);
  await expect(page.getByTestId('station-ELMHURST')).toHaveCount(0);
  await expect(page.getByTestId('station-select').locator('option')).toHaveText(['Pick a station', 'Aurora', 'Naperville', 'La Grange Road', 'Chicago Union Station']);
  await page.getByTestId('station-select').selectOption('LAGRANGE');
  await expect(page.getByTestId('venue-p1')).toContainText('★ 4.6 (312)');
  await page.getByTestId('venue-p1').click();
  await page.getByTestId('sheet-add').click();
  await expect(page.getByTestId('stop-row-1')).toContainText('Test Tavern');
  await expect(page.getByTestId('leg-0')).toContainText('BNSF');
  await expect(page.getByTestId('leg-0')).toContainText('2:05 PM');
  await expect(page.getByTestId('stop-row-1')).toContainText('2:32 PM');
  // Both are going stops, left of the line in their station's row.
  await expect(page.getByTestId('map-row-NAPERVILLE').getByTestId('stop-row-0')).toHaveAttribute('data-side', 'left');
  await expect(page.getByTestId('map-row-LAGRANGE').getByTestId('stop-row-1')).toHaveAttribute('data-side', 'left');

  // A circle tapped with the return side in focus makes a return stop, slotted after the going stops.
  await page.getByTestId('side-right').click();
  await page.getByTestId('station-dot-NAPERVILLE').click();
  await expect(page).toHaveURL(/side=right$/);
  await expect(page.getByTestId('dir-back')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('venue-node-2').click();
  await page.getByTestId('sheet-add').click();
  await expect(page.getByTestId('map-row-NAPERVILLE').getByTestId('stop-row-2')).toHaveAttribute('data-side', 'right');
  await expect(page.getByTestId('map-row-NAPERVILLE').locator('.cell.left').getByTestId('stop-row-2')).toHaveCount(0);
  await expect(page.getByTestId('stop-row-1')).toContainText('Test Tavern');
  // And a going stop added afterwards still lands among the going stops, before the return ones.
  await page.goto(`${draftUrl}/add?station=LAGRANGE&side=left`);
  await page.getByTestId('venue-p1').click();
  await page.getByTestId('sheet-add').click();
  await expect(page.getByTestId('map-row-LAGRANGE').getByTestId('stop-row-2')).toHaveAttribute('data-side', 'left');
  await expect(page.getByTestId('map-row-NAPERVILLE').getByTestId('stop-row-3')).toHaveAttribute('data-side', 'right');
  page.once('dialog', (d) => d.accept());
  await page.getByTestId('remove-2').click();
  await expect(page.getByTestId('stop-row-3')).toHaveCount(0);

  // The departure is chosen by train: arrive 12:07, 2 min walk, so the 2:05 PM train is a 1 h 56 min layover.
  // The planner snaps to it on its own: it is the only train toward La Grange after 12:09.
  await expect(page.getByTestId('dwell-0').locator('option')).toHaveText(['2:05 PM · 1 h 56 min layover']);
  await expect(page.getByTestId('dwell-0')).toHaveValue('116');
  await expect(page.getByTestId('leg-0')).toContainText('2:05 PM');
  await expect(page.getByTestId('stop-row-0')).toContainText('Leave 2:03 PM');

  // In the editor a stop opens in the sheet; closing it leaves you in the editor.
  await page.getByTestId('stop-link-1').click();
  await expect(page.getByTestId('stop-sheet')).toBeVisible();
  await expect(page.getByTestId('sheet-name')).toHaveText('Test Tavern');
  await page.getByTestId('sheet-close').click();
  await expect(page).toHaveURL(editUrl);
  await expect(page.getByTestId('dwell-0')).toBeVisible();
  await page.getByTestId('stop-link-1').click();
  await page.getByTestId('sheet-edit').click();
  await expect(page.getByTestId('stop-name')).toHaveText('Test Tavern');
  await expect(page.getByTestId('photos-status')).toContainText('No photos yet');
  await page.getByTestId('retry-photos').click();
  await expect(page.getByTestId('photos-status')).toContainText('not configured');
  await page.getByTestId('notes').fill('Ask for Gus');
  await page.getByTestId('confirmed-open').check();
  await page.getByTestId('confirm-phone').fill('630-555-0100');
  await page.getByTestId('save-stop').click();
  await expect(page.getByTestId('save-status')).toContainText('Saved');
  await page.reload();
  await expect(page.getByTestId('notes')).toHaveValue('Ask for Gus');
  await expect(page.getByTestId('confirmed-open')).toBeChecked();
  // The detail page opened from the editor goes back to the editor, even after a reload.
  await expect(page.getByTestId('stop-back')).toHaveAttribute('aria-label', copy.backToEditing);
  await page.getByTestId('stop-back').click();
  await expect(page).toHaveURL(editUrl);
  // Reached any other way, it goes back to the draft.
  const tavernUrl = await page.getByTestId('stop-link-1').getAttribute('href');
  await page.goto(tavernUrl!);
  await expect(page.getByTestId('stop-name')).toHaveText('Test Tavern');
  await expect(page.getByTestId('stop-back')).toHaveAttribute('aria-label', copy.backToDraft);
  await page.getByTestId('stop-back').click();
  await expect(page).toHaveURL(draftUrl);

  // The view screen: read-only route, cheers, comments and the Highball; no edit controls.
  await page.goto(editUrl);
  await page.getByTestId('done-editing').click();
  await expect(page).toHaveURL(draftUrl);
  await expect(page.getByTestId('delete-route')).toBeVisible();
  await expect(page.locator('header.it')).toContainText('by E2E Skipper');
  await expect(page.locator('header.it')).toContainText('stops');
  await expect(page.getByTestId('station-dot-LAGRANGE')).toHaveCount(0);
  await expect(page.getByTestId('dwell-0')).toHaveCount(0);
  await expect(page.getByTestId('stop-row-0')).toContainText('1 h 56 min layover');
  await page.getByTestId('vote-up').click();
  await expect(page.getByTestId('vote-up-count')).toHaveText('1');
  await page.getByTestId('comment-input').fill('Nice route');
  await page.getByTestId('comment-post').click();
  await expect(page.getByTestId('comments')).toContainText('Nice route');
  // Your own bubble sits on the right with no name over it, WhatsApp style.
  await expect(page.getByTestId('comments').locator('article.mine')).toContainText('Nice route');
  await expect(page.getByTestId('comments')).not.toContainText('E2E Skipper');
  const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  await page.getByTestId('comment-file').setInputFiles({ name: 'route.gif', mimeType: 'image/gif', buffer: GIF });
  await expect(page.getByTestId('comments').locator('[data-testid^="comment-photo-"]')).toHaveCount(1);
  // Delete is in the bubble's menu: right-click opens it.
  await expect(page.locator('[data-testid^="comment-delete-"]')).toHaveCount(0);
  await page.getByTestId('comments').getByText('Nice route').click({ button: 'right' });
  await page.locator('[data-testid^="comment-delete-"]').click();
  await expect(page.getByTestId('comments')).not.toContainText('Nice route');
  await expect(page.getByTestId('comments').locator('[data-testid^="comment-photo-"]')).toHaveCount(1);

  await page.getByTestId('open-vote').click();
  await page.getByTestId('vote-go').click();
  await expect(page.getByTestId('tally')).toContainText('E2E Skipper');
  // The Highball is a show of hands for the Conductor's reference: Go and No go, no row of non-voters.
  await expect(page.getByTestId('tally').locator('dt')).toHaveText([copy.go, copy.nogo]);
  await expect(page.locator('section.approval')).toContainText(copy.approvalIntro);
  page.once('dialog', (d) => d.accept());
  await page.getByTestId('lock-route').click();
  await expect(page).toHaveURL(/\/route$/);
  await expect(page.getByRole('heading', { name: `E2E Crawl ${RUN}` })).toBeVisible();
  await expect(page.getByTestId('stop-row-1')).toContainText('Test Tavern');
  await expect(page.getByTestId('leg-0')).toContainText('2:05 PM');
  await expect(page.getByTestId('locked-on')).toBeVisible();
  await expect(page.getByTestId('station-dot-LAGRANGE')).toHaveCount(0);
  await expect(page.getByTestId('remove-0')).toHaveCount(0);
  await expect(page.getByTestId('dwell-0')).toHaveCount(0);
});

test('only the last card at a station picks the train', async ({ page }) => {
  await login(page, 'E2E Skipper', ADMIN);
  // Two bars at La Grange (30 min each, 5 min walks), then Naperville; no Board at.
  const { itineraryId } = await seedDraftRoute({ ownerName: 'E2E Skipper', eventDate: '2026-12-26', startTime: '12:00', stops: [
    { name: 'Grange Tap', station_id: 'LAGRANGE', station_name: 'La Grange Road', direction: 'out' },
    { name: 'Grange Cellar', station_id: 'LAGRANGE', station_name: 'La Grange Road', direction: 'out' },
    { name: 'Naperville Wine Bar', station_id: 'NAPERVILLE', station_name: 'Naperville', direction: 'back' }
  ] });
  await page.goto(`/plan/${itineraryId}/edit`);
  const dwell = page.getByTestId('dwell-1');
  await expect(dwell).toBeVisible();
  await expect(page.getByTestId('dwell-0')).toHaveCount(0);
  // The station's 60 min plus its walks snaps to BN1 at 12:55 PM (40 min of bars); BN3 at 1:55 PM is the other train.
  await expect(dwell.locator('option')).toHaveText(['12:55 PM · 40 min layover', '1:55 PM · 1 h 40 min layover']);
  await expect(dwell).toHaveValue('40');
  await expect(page.getByTestId('stop-row-0')).toContainText('Arrive 12:00 PM');
  await expect(page.getByTestId('stop-row-2')).toContainText('Arrive 1:25 PM');
  await dwell.selectOption({ index: 1 });
  await expect(page.getByTestId('stop-row-2')).toContainText('Arrive 2:25 PM');
  await expect(dwell).toHaveValue('100');
});

// Two bars at La Grange, then Naperville on the way back; no Board at. Minutes and walks per bar.
async function twoAtLaGrange(page: import('@playwright/test').Page, first: number, second: number, startTime = '12:00') {
  await login(page, 'E2E Skipper', ADMIN);
  const seeded = await seedDraftRoute({ ownerName: 'E2E Skipper', eventDate: '2026-12-26', startTime, stops: [
    { name: 'Grange Tap', station_id: 'LAGRANGE', station_name: 'La Grange Road', direction: 'out', dwell_min: first },
    { name: 'Grange Cellar', station_id: 'LAGRANGE', station_name: 'La Grange Road', direction: 'out', dwell_min: second },
    { name: 'Naperville Wine Bar', station_id: 'NAPERVILLE', station_name: 'Naperville', direction: 'back' }
  ] });
  return seeded;
}

async function storedMinutes(itineraryId: string): Promise<number[]> {
  const token = await superuserToken();
  const res = await fetch(`${PB}/api/collections/stops/records?sort=order&filter=${encodeURIComponent(`itinerary="${itineraryId}"`)}`, { headers: { Authorization: token } });
  return ((await res.json()).items as { dwell_min: number }[]).map((s) => s.dwell_min);
}

test('a station shows Arrive on its first place and Leave on its last', async ({ page }) => {
  const { itineraryId } = await twoAtLaGrange(page, 30, 30);
  await page.goto(`/plan/${itineraryId}/edit`);
  const times = (i: number) => page.getByTestId(`stop-row-${i}`).locator('.times');
  await expect(times(0)).toContainText('Arrive 12:00 PM');
  await expect(times(0)).not.toContainText(copy.leave);
  await expect(times(1)).toContainText(/Leave \d/);
  await expect(times(1)).not.toContainText(copy.arrive);
  // Naperville is a station of its own: one place, both times.
  await expect(times(2)).toContainText('Arrive 1:25 PM');
  await expect(times(2)).toContainText(/Leave \d/);
});

test('inner places have a minutes box, the last has the departure', async ({ page }) => {
  const { itineraryId } = await twoAtLaGrange(page, 45, 30);
  await page.goto(`/plan/${itineraryId}/edit`);
  await expect(page.getByTestId('minutes-0')).toBeVisible();
  await expect(page.getByTestId('minutes-0')).toHaveValue('45');
  await expect(page.getByTestId('stop-row-0')).toContainText(copy.timeHere);
  await expect(page.getByTestId('dwell-0')).toHaveCount(0);
  await expect(page.getByTestId('dwell-1')).toBeVisible();
  await expect(page.getByTestId('minutes-1')).toHaveCount(0);
});

test('typing past the station\'s stay zeroes the last place and flashes', async ({ page }) => {
  const { itineraryId } = await twoAtLaGrange(page, 50, 50);
  await page.goto(`/plan/${itineraryId}/edit`);
  await page.getByTestId('minutes-0').fill('150');
  await page.getByTestId('minutes-0').press('Enter');
  await expect(page.getByTestId('flash')).toContainText(zeroedOne('Grange Cellar'));
  await expect(page.getByTestId('flash')).toHaveAttribute('role', 'status');
  // The station keeps its 100 minutes: the first bar takes all of them, the last none.
  await expect.poll(() => storedMinutes(itineraryId)).toEqual([100, 0, 30]);
  await expect(page.getByTestId('minutes-0')).toHaveValue('100');
  // Dismissed by hand, it goes.
  await page.getByTestId('flash').getByRole('button').click();
  await expect(page.getByTestId('flash')).toHaveCount(0);
});

test('an add that makes the kept train unreachable flashes the new departure', async ({ page }) => {
  // Far Tavern is a 7-minute walk from La Grange (500 m north).
  await page.route('**/api/places/nearby**', (route) => route.fulfill({ json: {
    station: { id: 'LAGRANGE', name: 'LAGRANGE', lat: 0, lon: 0 }, fetchedAt: '2026-09-19T00:00:00.000Z',
    venues: [{ source: 'google', id: 'far1', name: 'Far Tavern', kind: 'bar', lat: 41.8189444, lon: -87.8694444, distanceM: 500 }]
  } }));
  await login(page, 'E2E Skipper', ADMIN);
  // Start 12:40 at La Grange, 30 minutes at Grange Tap: the 12:55 PM train is nearest the 1:15 PM target.
  const { itineraryId } = await seedDraftRoute({ ownerName: 'E2E Skipper', eventDate: '2026-12-26', startTime: '12:40', stops: [
    { name: 'Grange Tap', station_id: 'LAGRANGE', station_name: 'La Grange Road', direction: 'out' },
    { name: 'Naperville Wine Bar', station_id: 'NAPERVILLE', station_name: 'Naperville', direction: 'back' }
  ] });
  await page.goto(`/plan/${itineraryId}/edit`);
  await expect(page.getByTestId('dwell-0').locator('option:checked')).toContainText('12:55 PM');
  // Walking to Far Tavern and back to the platform cannot make 12:55 (earliest 12:59): the next train goes.
  await page.getByTestId('station-dot-LAGRANGE').click();
  await page.getByTestId('venue-far1').click();
  await page.getByTestId('sheet-add').click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.getByTestId('stop-row-1')).toContainText('Far Tavern');
  await expect(page.getByTestId('flash')).toContainText(departureMoved('Far Tavern', '1:55 PM'));
  await expect(page.getByTestId('dwell-1').locator('option:checked')).toContainText('1:55 PM');
});

test('a picked train is watched again: an add that then makes it unreachable flashes', async ({ page }) => {
  // Far Tavern is a 7-minute walk from La Grange (500 m north).
  await page.route('**/api/places/nearby**', (route) => route.fulfill({ json: {
    station: { id: 'LAGRANGE', name: 'LAGRANGE', lat: 0, lon: 0 }, fetchedAt: '2026-09-19T00:00:00.000Z',
    venues: [{ source: 'google', id: 'far1', name: 'Far Tavern', kind: 'bar', lat: 41.8189444, lon: -87.8694444, distanceM: 500 }]
  } }));
  await login(page, 'E2E Skipper', ADMIN);
  // Start 12:40 at La Grange with 90 minutes at Grange Tap: the 1:55 PM train.
  const { itineraryId } = await seedDraftRoute({ ownerName: 'E2E Skipper', eventDate: '2026-12-26', startTime: '12:40', stops: [
    { name: 'Grange Tap', station_id: 'LAGRANGE', station_name: 'La Grange Road', direction: 'out', dwell_min: 90 },
    { name: 'Naperville Wine Bar', station_id: 'NAPERVILLE', station_name: 'Naperville', direction: 'back' }
  ] });
  await page.goto(`/plan/${itineraryId}/edit`);
  await expect(page.getByTestId('dwell-0').locator('option:checked')).toContainText('1:55 PM');
  // Picked back to the 12:55 PM: that move is on purpose, and nothing flashes.
  await page.getByTestId('dwell-0').selectOption({ index: 0 });
  await expect(page.getByTestId('stop-row-1')).toContainText('Arrive 1:25 PM');
  await expect(page.getByTestId('flash')).toHaveCount(0);
  // Far Tavern then cannot make the picked 12:55 PM: the next train goes, and that is named.
  await page.getByTestId('station-dot-LAGRANGE').click();
  await page.getByTestId('venue-far1').click();
  await page.getByTestId('sheet-add').click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.getByTestId('stop-row-1')).toContainText('Far Tavern');
  await expect(page.getByTestId('flash')).toContainText(departureMoved('Far Tavern', '1:55 PM'));
});

test('an add that leaves a place with no time names it', async ({ page }) => {
  // Far Tavern is a 7-minute walk from La Grange: 10 minutes at Grange Tap cannot pay for walking
  // there and back, so the station's stay is 0 and Grange Tap is cut to nothing.
  await page.route('**/api/places/nearby**', (route) => route.fulfill({ json: {
    station: { id: 'LAGRANGE', name: 'LAGRANGE', lat: 0, lon: 0 }, fetchedAt: '2026-09-19T00:00:00.000Z',
    venues: [{ source: 'google', id: 'far1', name: 'Far Tavern', kind: 'bar', lat: 41.8189444, lon: -87.8694444, distanceM: 500 }]
  } }));
  await login(page, 'E2E Skipper', ADMIN);
  const { itineraryId } = await seedDraftRoute({ ownerName: 'E2E Skipper', eventDate: '2026-12-26', startTime: '12:00', stops: [
    { name: 'Grange Tap', station_id: 'LAGRANGE', station_name: 'La Grange Road', direction: 'out', dwell_min: 10 },
    { name: 'Naperville Wine Bar', station_id: 'NAPERVILLE', station_name: 'Naperville', direction: 'back' }
  ] });
  await page.goto(`/plan/${itineraryId}/edit`);
  await expect(page.getByTestId('dwell-0').locator('option:checked')).toContainText('12:55 PM');
  await page.getByTestId('station-dot-LAGRANGE').click();
  await page.getByTestId('venue-far1').click();
  await page.getByTestId('sheet-add').click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.getByTestId('flash')).toContainText(zeroedOne('Grange Tap'));
  // The train is still within reach (earliest 12:19), so it stays.
  await expect(page.getByTestId('dwell-1').locator('option:checked')).toContainText('12:55 PM');
  await expect(page.getByTestId('flash')).not.toContainText('Not enough time');
  expect(await storedMinutes(itineraryId)).toEqual([0, 0, 30]);
});

test('a remove the last place cannot hold flashes the refusal and writes nothing', async ({ page }) => {
  const { itineraryId } = await twoAtLaGrange(page, 400, 400);
  await page.goto(`/plan/${itineraryId}/edit`);
  await expect(page.getByTestId('minutes-0')).toHaveValue('400');
  page.once('dialog', (d) => d.accept());
  await page.getByTestId('remove-0').click();
  await expect(page.getByTestId('flash')).toContainText(overCap('Grange Cellar'));
  // A refusal is the flash's to say, not the page's error.
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByTestId('stop-row-2')).toBeVisible();
  expect(await storedMinutes(itineraryId)).toEqual([400, 400, 30]);
});

test('a reload while typing does not overwrite the box', async ({ page }) => {
  const { itineraryId, stopIds } = await twoAtLaGrange(page, 50, 50);
  await page.goto(`/plan/${itineraryId}/edit`);
  const box = page.getByTestId('minutes-0');
  await expect(box).toHaveValue('50');
  await box.fill('77');
  // Someone else's edit to the same place lands while the box still has focus.
  const reloaded = page.waitForResponse((r) => r.url().includes('/api/collections/stops/records') && r.request().method() === 'GET');
  const token = await superuserToken();
  await fetch(`${PB}/api/collections/stops/records/${stopIds[0]}`, { method: 'PATCH', headers: { 'content-type': 'application/json', Authorization: token }, body: JSON.stringify({ dwell_min: 55 }) });
  await reloaded;
  await page.waitForTimeout(200);
  await expect(box).toHaveValue('77');
  await expect(box).toBeFocused();
  await box.press('Enter');
  await expect.poll(() => storedMinutes(itineraryId)).toEqual([77, 28, 30]);
});

test('bad input puts the stored value back', async ({ page }) => {
  const { itineraryId } = await twoAtLaGrange(page, 50, 50);
  await page.goto(`/plan/${itineraryId}/edit`);
  const box = page.getByTestId('minutes-0');
  await expect(box).toHaveValue('50');
  const writes: string[] = [];
  page.on('request', (r) => {
    if ((r.method() === 'PATCH' && r.url().includes('/api/collections/stops/')) || (r.method() === 'POST' && r.url().includes('/api/batch'))) writes.push(`${r.method()} ${r.url()}`);
  });
  for (const bad of ['', '4.5', '-3', '601']) {
    await box.fill(bad);
    await box.press('Enter');
    await expect(box).toHaveValue('50');
  }
  // Letters never reach a number box's value: it reads as empty, and empty is put back too.
  await box.fill('');
  await box.pressSequentially('abc');
  await box.press('Enter');
  await expect(box).toHaveValue('50');
  await box.blur();
  await page.waitForTimeout(300);
  expect(writes).toEqual([]);
  await expect(page.getByTestId('flash')).toHaveCount(0);
  expect(await storedMinutes(itineraryId)).toEqual([50, 50, 30]);
});

test('typing a time keeps the departure', async ({ page }) => {
  // 30 + 30 stored, but the planner snaps La Grange to the 12:55 PM train: 40 minutes of bars.
  const { itineraryId } = await twoAtLaGrange(page, 30, 30);
  await page.goto(`/plan/${itineraryId}/edit`);
  const checked = page.getByTestId('dwell-1').locator('option:checked');
  await expect(checked).toHaveText('12:55 PM · 40 min layover');
  await page.getByTestId('minutes-0').fill('20');
  await page.getByTestId('minutes-0').press('Enter');
  // The stored 60 stays the station's: the last bar takes the other 40.
  await expect.poll(() => storedMinutes(itineraryId)).toEqual([20, 40, 30]);
  await expect(page.getByTestId('minutes-0')).toHaveValue('20');
  await expect(checked).toHaveText('12:55 PM · 40 min layover');
  await expect(page.getByTestId('stop-row-2')).toContainText('Arrive 1:25 PM');
  await expect(page.getByTestId('flash')).toHaveCount(0);
});

test('a revisited station is two visits', async ({ page }) => {
  await login(page, 'E2E Skipper', ADMIN);
  const { itineraryId } = await seedDraftRoute({ ownerName: 'E2E Skipper', eventDate: '2026-12-26', startTime: '12:00', stops: [
    { name: 'Naper Out', station_id: 'NAPERVILLE', station_name: 'Naperville', direction: 'out' },
    { name: 'Grange Tap', station_id: 'LAGRANGE', station_name: 'La Grange Road', direction: 'out' },
    { name: 'Naper Back', station_id: 'NAPERVILLE', station_name: 'Naperville', direction: 'back' }
  ] });
  await page.goto(`/plan/${itineraryId}/edit`);
  for (const i of [0, 2]) {
    const times = page.getByTestId(`stop-row-${i}`).locator('.times');
    await expect(times).toContainText(/Arrive \d/);
    await expect(times).toContainText(/Leave \d/);
    await expect(page.getByTestId(`dwell-${i}`)).toBeVisible();
    await expect(page.getByTestId(`minutes-${i}`)).toHaveCount(0);
  }
});

test('read-only, an inner place shows its minutes', async ({ page }) => {
  const { itineraryId } = await twoAtLaGrange(page, 45, 30);
  await page.goto(`/plan/${itineraryId}`);
  await expect(page.getByTestId('stay-0')).toHaveText('45 min');
  await expect(page.getByTestId('minutes-0')).toHaveCount(0);
  await expect(page.getByTestId('stay-1')).toHaveCount(0);
});

test('the last card leaves when the run home is ready, not after its own stored layover', async ({ page }) => {
  await login(page, 'E2E Skipper', ADMIN);
  // Boards and runs home at La Grange, so every hop is a walk: arrive 12:05 PM, then two bars.
  const { itineraryId, stopIds } = await seedDraftRoute({ ownerName: 'E2E Skipper', eventDate: '2026-12-26', startTime: '12:00',
    startStation: { id: 'LAGRANGE', name: 'La Grange Road' }, stops: [
      { name: 'Grange Tap', station_id: 'LAGRANGE', station_name: 'La Grange Road', direction: 'out' },
      { name: 'Grange Cellar', station_id: 'LAGRANGE', station_name: 'La Grange Road', direction: 'out' }
    ] });
  const token = await superuserToken();
  await fetch(`${PB}/api/collections/stops/records/${stopIds[1]}`, { method: 'PATCH', headers: { 'content-type': 'application/json', Authorization: token }, body: JSON.stringify({ dwell_min: 90 }) });
  // Stored 30 + 90, shared 60/60: ready 12:05 + 120 + 10 walks = 2:15 PM. The stored 90 after
  // arriving at 1:15 PM would claim 2:45 PM.
  await expect.poll(async () => {
    const res = await fetch(`${PB}/api/collections/legs/records?filter=${encodeURIComponent(`itinerary="${itineraryId}" && to_stop=""`)}`, { headers: { Authorization: token } });
    return (await res.json()).items[0]?.ready_at;
  }).toBe('2026-12-26 20:15:00.000Z');
  await page.goto(`/plan/${itineraryId}/edit`);
  await expect(page.getByTestId('stop-row-1')).toContainText('Leave 2:15 PM');
});

test('a new route boards at Aurora and runs home to it', async ({ page }) => {
  await login(page, 'E2E Skipper', ADMIN);
  await openHome(page, 'E2E Skipper');
  await page.getByTestId('nav-plan').click();
  await page.getByTestId('draft-title').fill(`Run Home ${RUN}`);
  await page.getByTestId('create-draft').click();
  await expect(page).toHaveURL(/\/edit$/);
  // Board at starts as Aurora, and there is no way to leave it empty.
  await expect(page.getByTestId('board-at')).toHaveValue('AURORA');
  await expect(page.getByTestId('board-at').locator('option[value=""]')).toHaveCount(0);
  await page.getByTestId('station-dot-LAGRANGE').click();
  await page.getByTestId('venue-p1').click();
  await page.getByTestId('sheet-add').click();
  await expect(page.getByTestId('stop-row-0')).toBeVisible();
  await expect(page.getByTestId('closing-leg')).toContainText(`${copy.runHome} Aurora`);
  // A new place starts at 0 minutes: BN1 leaves La Grange at 12:55 PM and reaches Aurora at 1:42 PM;
  // Finish is that arrival.
  await expect(page.getByTestId('closing-leg')).toContainText('1:42 PM');
  await expect(page.locator('.stats > div').filter({ hasText: copy.statFinish })).toContainText('1:42 PM');
});

test('Board at counts the ride in to the first stop', async ({ page }) => {
  await login(page, 'E2E Skipper', ADMIN);
  await openHome(page, 'E2E Skipper');
  await page.getByTestId('nav-plan').click();
  await page.getByTestId('draft-title').fill(`Board At ${RUN}`);
  await page.getByTestId('create-draft').click();
  await expect(page).toHaveURL(/\/edit$/);
  await page.getByTestId('station-dot-LAGRANGE').click();
  await page.getByTestId('venue-p1').click();
  await page.getByTestId('sheet-add').click();
  await page.getByTestId('board-at').selectOption('NAPERVILLE');
  // BN2 leaves Naperville 12:05, reaches La Grange 12:30, plus the 2 min walk.
  await expect(page.getByTestId('opening-leg')).toContainText('12:05 PM');
  await expect(page.getByTestId('opening-leg')).toContainText(`${copy.boardAt} Naperville · 11:00 AM`);
  await expect(page.getByTestId('stop-row-0')).toContainText('Arrive 12:32 PM');
  // With Board at set, Start is the boarding time, not the time at stop 1.
  await expect(page.getByLabel(copy.startTimeBoard)).toHaveValue('11:00');
  await expect(page.getByTestId('closing-leg')).toContainText(`${copy.runHome} Naperville`);
});

test('Back from the editor after an add does not reopen the venue sheet', async ({ page }) => {
  await login(page, 'E2E Skipper', ADMIN);
  await openHome(page, 'E2E Skipper');
  await page.getByTestId('nav-plan').click();
  await page.getByTestId('draft-title').fill(`No Double Add ${RUN}`);
  await page.getByTestId('create-draft').click();
  await expect(page).toHaveURL(/\/edit$/);
  await page.getByTestId('station-dot-LAGRANGE').click();
  await page.getByTestId('venue-p1').click();
  await expect(page).toHaveURL(/venue=/);
  await page.getByTestId('sheet-add').click();
  await expect(page.getByTestId('stop-row-0')).toContainText('Test Tavern');
  await page.goBack();
  await expect(page).toHaveURL(/\/add\?station=LAGRANGE&side=left$/);
  await expect(page.getByTestId('venue-sheet')).toBeHidden();
});

test('a stored venue shows its photos in the sheet on Add Stop', async ({ page }) => {
  const stored = { ...(venuesFor.LAGRANGE[0] as object), placeRef: 'place0000000001' };
  await page.route('**/api/places/nearby**', (route) => route.fulfill({ json: { station: { id: 'LAGRANGE', name: 'LAGRANGE', lat: 0, lon: 0 }, venues: [stored], fetchedAt: '2026-09-19T00:00:00.000Z' } }));
  await page.route('**/api/places/photos', (route) => {
    expect(route.request().postDataJSON()).toEqual({ placeRef: 'place0000000001' });
    return route.fulfill({ json: { status: 'done', place: { id: 'place0000000001', collectionId: 'places', collectionName: 'places', photos: ['1.jpg'] } } });
  });
  await login(page, 'E2E Skipper', ADMIN);
  await openHome(page, 'E2E Skipper');
  await page.getByTestId('nav-plan').click();
  await page.getByTestId('draft-title').fill(`Photo Peek ${RUN}`);
  await page.getByTestId('create-draft').click();
  await expect(page).toHaveURL(/\/plan\/[a-z0-9]{15}\/edit$/);
  await page.goto(page.url().replace(/\/edit$/, '/add?station=LAGRANGE&side=left'));
  await page.getByTestId('venue-p1').click();
  await expect(page.getByTestId('venue-sheet')).toContainText('Test Tavern');
  await expect(page.getByTestId('venue-photo-0')).toBeVisible();
  await expect(page.getByTestId('sheet-add')).toBeEnabled();
});

test('a failed add shows its error inside the venue sheet', async ({ page }) => {
  // A draft add is one batch: the order shifts, the new stop and its station's minutes.
  await page.route('**/api/batch', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 400, json: { status: 400, message: 'Stop rejected for the test.', data: {} } })
    : route.fallback());
  await login(page, 'E2E Skipper', ADMIN);
  await openHome(page, 'E2E Skipper');
  await page.getByTestId('nav-plan').click();
  await page.getByTestId('draft-title').fill(`Add Fails ${RUN}`);
  await page.getByTestId('create-draft').click();
  await expect(page).toHaveURL(/\/plan\/[a-z0-9]{15}\/edit$/);
  await page.goto(page.url().replace(/\/edit$/, '/add?station=NAPERVILLE&side=left'));
  await page.getByTestId('venue-node-2').click();
  await page.getByTestId('sheet-add').click();
  await expect(page.getByTestId('venue-sheet').getByTestId('venue-sheet-error')).toContainText('Stop rejected for the test.');
  await expect(page.getByTestId('sheet-add')).toBeEnabled();
});

test('adding a venue to a station keeps its departure', async ({ page }) => {
  await login(page, 'E2E Skipper', ADMIN);
  // Two bars at La Grange (30 min each, 5 min walks) leave on BN1 at 12:55 PM; Naperville after.
  const { itineraryId } = await seedDraftRoute({ ownerName: 'E2E Skipper', eventDate: '2026-12-26', startTime: '12:00', stops: [
    { name: 'Grange Tap', station_id: 'LAGRANGE', station_name: 'La Grange Road', direction: 'out' },
    { name: 'Grange Cellar', station_id: 'LAGRANGE', station_name: 'La Grange Road', direction: 'out' },
    { name: 'Naperville Wine Bar', station_id: 'NAPERVILLE', station_name: 'Naperville', direction: 'back' }
  ] });
  await page.goto(`/plan/${itineraryId}/edit`);
  await expect(page.getByTestId('dwell-1').locator('option:checked')).toContainText('12:55 PM');
  await expect(page.getByTestId('stop-row-2')).toContainText('Arrive 1:25 PM');
  // Test Tavern is a 2-minute walk: it joins La Grange last, at 0 minutes, and the station still
  // makes the 12:55 PM train.
  await page.goto(`/plan/${itineraryId}/add?station=LAGRANGE&side=left`);
  await page.getByTestId('venue-p1').click();
  await page.getByTestId('sheet-add').click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.getByTestId('stop-row-2')).toContainText('Test Tavern');
  await expect(page.getByTestId('dwell-2').locator('option:checked')).toContainText('12:55 PM');
  await expect(page.getByTestId('stop-row-3')).toContainText('Arrive 1:25 PM');
  const token = await superuserToken();
  const stops = (await (await fetch(`${PB}/api/collections/stops/records?sort=order&filter=${encodeURIComponent(`itinerary="${itineraryId}"`)}`,
    { headers: { Authorization: token } })).json()).items as { name: string; dwell_min: number }[];
  // 60 + 2·10 − 5 before, 2·12 − 5 after: 56 minutes, the newcomer last at 0.
  expect(stops.map((s) => [s.name, s.dwell_min])).toEqual([['Grange Tap', 30], ['Grange Cellar', 26], ['Test Tavern', 0], ['Naperville Wine Bar', 30]]);
});

test('a repeated add with the same id does not add the venue twice', async ({ page }) => {
  await login(page, 'E2E Skipper', ADMIN);
  const { itineraryId } = await seedDraftRoute({ ownerName: 'E2E Skipper', eventDate: '2026-12-26', startTime: '12:00', stops: [
    { name: 'Naperville Wine Bar', station_id: 'NAPERVILLE', station_name: 'Naperville', direction: 'out' }
  ] });
  // The first add commits on the server, but its answer never arrives, and neither does the re-read
  // that would have found it: the outcome is unknown on screen.
  let batches = 0, lost = false;
  await page.route('**/api/batch', async (route) => {
    if (++batches > 1) return route.fallback();
    const response = await route.fetch();
    expect(response.ok(), await response.text()).toBe(true);
    lost = true;
    await route.abort('failed');
  });
  await page.route('**/api/collections/stops/records?**', (route) => {
    if (!lost || route.request().method() !== 'GET') return route.fallback();
    lost = false;
    return route.abort('failed');
  });
  await page.goto(`/plan/${itineraryId}/add?station=LAGRANGE&side=left`);
  await page.getByTestId('venue-p1').click();
  await page.getByTestId('sheet-add').click();
  await expect(page.getByTestId('venue-sheet').getByTestId('venue-sheet-error')).toBeVisible();
  // Tapped again, the add finds its own stop by the id it minted the first time.
  await page.getByTestId('sheet-add').click();
  await expect(page).toHaveURL(/\/edit$/);
  expect(batches).toBe(1);
  const token = await superuserToken();
  const stops = (await (await fetch(`${PB}/api/collections/stops/records?filter=${encodeURIComponent(`itinerary="${itineraryId}"`)}`,
    { headers: { Authorization: token } })).json()).items as { name: string }[];
  expect(stops.filter((s) => s.name === 'Test Tavern')).toHaveLength(1);
});

test('another crew member can read and cheer a draft but not change it, even by deep link', async ({ page, browser }) => {
  await login(page, 'E2E Builder', process.env.CREW_PASSWORD ?? 'crew-test-password');
  await openHome(page, 'E2E Builder');
  await page.getByTestId('nav-plan').click();
  await page.getByTestId('draft-title').fill(`Builder Only ${RUN}`);
  await page.getByTestId('create-draft').click();
  await expect(page).toHaveURL(/\/plan\/[a-z0-9]{15}\/edit$/);
  const draftUrl = page.url().replace(/\/edit$/, '');
  await page.goto(`${draftUrl}/add?station=NAPERVILLE&side=left`);
  await page.getByTestId('venue-node-2').click();
  await page.getByTestId('sheet-add').click();
  await expect(page.getByTestId('stop-row-0')).toContainText('Naperville Wine Bar');
  const stopUrl = await page.getByTestId('stop-link-0').getAttribute('href');
  expect(stopUrl).toMatch(/\/stops\/[a-z0-9]{15}$/);
  // The builder's own stop page offers the controls the onlooker must not get.
  await page.goto(stopUrl!);
  await expect(page.getByTestId('save-stop')).toBeVisible();
  await expect(page.getByTestId('notes')).toBeEnabled();

  const other = await browser.newPage();
  await login(other, 'E2E Onlooker', process.env.CREW_PASSWORD ?? 'crew-test-password');
  await other.goto(draftUrl);
  await expect(other.getByTestId('vote-up')).toBeVisible();
  // The cheers pills sit under the route's header, above the line map.
  await expect(other.getByTestId('line-viewport')).toBeVisible();
  const pills = await other.getByTestId('vote-up').boundingBox();
  const line = await other.getByTestId('line-viewport').boundingBox();
  expect(pills!.y).toBeLessThan(line!.y);
  await expect(other.getByTestId('edit-draft')).toHaveCount(0);
  await expect(other.getByTestId('delete-route')).toHaveCount(0);
  await other.goto(`${draftUrl}/edit`);
  await expect(other).toHaveURL(draftUrl);
  await other.goto(`${draftUrl}/add?station=NAPERVILLE&side=left`);
  await expect(other).toHaveURL(draftUrl);
  // The stop page reads fine but offers no edits: no save, no photo retry, notes locked.
  await other.goto(stopUrl!);
  await expect(other.getByTestId('stop-name')).toHaveText('Naperville Wine Bar');
  await expect(other.getByTestId('notes')).toBeDisabled();
  await expect(other.getByTestId('confirmed-open')).toBeDisabled();
  await expect(other.getByTestId('save-stop')).toHaveCount(0);
  await expect(other.getByTestId('retry-photos')).toHaveCount(0);
  await other.close();
});

test('a slow first comments load does not wipe a newer one', async ({ page }) => {
  await login(page, 'E2E Latecomer', process.env.CREW_PASSWORD ?? 'crew-test-password');
  await openHome(page, 'E2E Latecomer');
  await page.getByTestId('nav-plan').click();
  await page.getByTestId('draft-title').fill(`E2E Slow Chat ${RUN}`);
  await page.getByTestId('create-draft').click();
  await expect(page).toHaveURL(/\/plan\/[a-z0-9]{15}\/edit$/);
  const draftUrl = page.url().replace(/\/edit$/, '');
  // The view screen's first comments load answers (empty) at once but reaches the page late, after
  // the comment posted meanwhile has already been shown.
  let release!: () => void, captured!: () => void;
  const fresh = new Promise<void>((r) => (release = r));
  const staleCaptured = new Promise<void>((r) => (captured = r));
  let staleRequest: import('@playwright/test').Request | undefined;
  let first = true;
  await page.route(/\/api\/collections\/comments\/records\?.*itineraries/, async (route) => {
    if (!first) return route.continue();
    first = false;
    staleRequest = route.request();
    const response = await route.fetch();   // the empty snapshot, taken before the post below
    captured();
    await fresh;
    await route.fulfill({ response });       // no .catch: a failed delivery must fail the test
  });
  await page.goto(draftUrl);
  await staleCaptured;                       // capture-before-post: the stale answer predates the comment
  await page.getByTestId('comment-input').fill('Right on time');
  await page.getByTestId('comment-post').click();
  await expect(page.getByTestId('comments')).toContainText('Right on time');
  release();
  // Barrier: the stale response fully delivered, then a task for its handler and two frames for the
  // render it would cause, so the check below sees the page after the stale answer was applied.
  await (await staleRequest!.response())!.finished();
  await page.evaluate(() => new Promise<void>((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => r())), 0)));
  await expect(page.getByTestId('comments')).toContainText('Right on time');
});

test('the builder deletes their draft from the board with the trash icon', async ({ page }) => {
  await login(page, 'E2E Tidy', process.env.CREW_PASSWORD ?? 'crew-test-password');
  await openHome(page, 'E2E Tidy');
  await page.getByTestId('nav-plan').click();
  await page.getByTestId('draft-title').fill(`Short Lived ${RUN}`);
  await page.getByTestId('create-draft').click();
  await expect(page).toHaveURL(/\/edit$/);
  const id = page.url().match(/plan\/([a-z0-9]{15})/)![1];
  await page.goto('/plan');
  await expect(page.getByTestId(`route-link-${id}`)).toContainText(/short lived/i);
  await expect(page.getByTestId(`route-link-${id}`).locator('..')).toContainText('by E2E Tidy');
  page.once('dialog', (d) => d.accept());
  await page.getByTestId(`delete-route-${id}`).click();
  await expect(page.getByTestId(`route-link-${id}`)).toHaveCount(0);
});

test('the Conductor deletes a locked route for everyone from its view page', async ({ page }) => {
  await login(page, 'E2E Deleter', ADMIN);
  await clearRoutes();
  const seeded = await seedLockedCrawl({
    ownerName: 'E2E Deleter', eventDate: '2026-12-26', startTime: '12:00',
    departAt: '2026-12-26T20:34:00.000Z', arriveAt: '2026-12-26T20:49:00.000Z'
  });
  await page.goto(`/plan/${seeded.itineraryId}`);
  let dialogMessage = '';
  page.once('dialog', (d) => { dialogMessage = d.message(); void d.accept(); });
  await page.getByTestId('delete-route').click();
  await expect(page).toHaveURL(/\/plan$/);
  expect(dialogMessage).toContain(copy.deleteLockedConfirm.split('?')[0]);
  await expect(page.getByTestId(`route-link-${seeded.itineraryId}`)).toHaveCount(0);
});

test('the route board drops its load error once a later reload succeeds', async ({ page, browser }) => {
  await login(page, 'E2E Flaky', process.env.CREW_PASSWORD ?? 'crew-test-password');
  let failed = false;
  await page.route('**/api/collections/itineraries/records*', (route) => {
    // The board's own list (sorted by creation), not the live day's current-route read, which the
    // planner's layout waits on before the board mounts.
    if (!failed && route.request().method() === 'GET' && route.request().url().includes('sort=-created')) { failed = true; return route.fulfill({ status: 500, json: { message: 'boom' } }); }
    return route.continue();
  });
  await page.goto('/plan');
  await expect(page.getByRole('alert')).toHaveText(copy.loadError);

  // Someone else builds a draft; the realtime reload that follows succeeds and clears the error.
  const other = await browser.newPage();
  await login(other, 'E2E Fixer', process.env.CREW_PASSWORD ?? 'crew-test-password');
  await openHome(other, 'E2E Fixer');
  await other.getByTestId('nav-plan').click();
  await other.getByTestId('draft-title').fill(`Back Online ${RUN}`);
  await other.getByTestId('create-draft').click();
  await expect(other).toHaveURL(/\/edit$/);
  const id = other.url().match(/plan\/([a-z0-9]{15})/)![1];
  await other.close();
  await expect(page.getByTestId(`route-link-${id}`)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('the picker opens on bars; restaurants and places wait folded with counts', async ({ page }) => {
  await login(page, 'E2E Skipper', ADMIN);
  await openHome(page, 'E2E Skipper');
  await page.getByTestId('nav-plan').click();
  await page.getByTestId('draft-title').fill(`Grouped ${Date.now().toString(36)}`);
  await page.getByTestId('create-draft').click();
  await expect(page).toHaveURL(/\/plan\/[a-z0-9]{15}\/edit$/);
  await page.goto(page.url().replace(/\/edit$/, '/add?station=CUS&side=left'));
  await expect(page.getByTestId('venue-group-bar')).toHaveAttribute('open', '');
  await expect(page.getByTestId('venue-b9')).toBeVisible();
  await expect(page.getByTestId('venue-group-restaurant')).not.toHaveAttribute('open');
  await expect(page.getByTestId('venue-group-restaurant').locator('summary')).toHaveText(`${copy.venueGroup_restaurant} (1)`);
  await expect(page.getByTestId('venue-r9')).toBeHidden();
  await page.getByTestId('venue-group-restaurant').locator('summary').click();
  await page.getByTestId('venue-r9').click();
  await expect(page.getByTestId('venue-sheet')).toContainText('Union Diner');
});

const CREW = process.env.CREW_PASSWORD ?? 'crew-test-password';
const stopNames = async (itineraryId: string) => {
  const res = await fetch(`${PB}/api/collections/stops/records?perPage=50&filter=${encodeURIComponent(`itinerary="${itineraryId}"`)}`, { headers: { Authorization: await superuserToken() } });
  return ((await res.json()).items as { name: string }[]).map((s) => s.name);
};
/** A two-stop favorite dated Chicago's today: the real clock is then on the event day. */
const seedToday = (ownerName: string) => {
  const day = todayInTz();
  return seedLockedCrawl({ ownerName, eventDate: day, startTime: '12:00', departAt: `${day}T20:34:00.000Z`, arriveAt: `${day}T20:49:00.000Z` });
};

test('Add stop on The Favorite Route stages the venue even without the staged flag', async ({ page }) => {
  await login(page, 'E2E Staging Conductor', ADMIN);
  await clearRoutes();
  const { itineraryId } = await seedLockedCrawl({ ownerName: 'E2E Staging Conductor', eventDate: '2026-12-26', startTime: '12:00',
    departAt: '2026-12-26T20:34:00.000Z', arriveAt: '2026-12-26T20:49:00.000Z' });
  // An old bookmark: no `staged=1`.
  await page.goto(`/plan/${itineraryId}/add?station=CUS&side=left`);
  await page.getByTestId('manual-name').fill('Bookmark Tap');
  await page.getByTestId('manual-add').click();
  await expect(page).toHaveURL(new RegExp(`/plan/${itineraryId}/edit$`));
  await expect(page.getByText('Bookmark Tap')).toBeVisible();
  expect(await stopNames(itineraryId)).not.toContain('Bookmark Tap');
  await page.getByTestId('save-plan').click();
  await page.getByTestId('bulletin-skip').click();
  await expect(page).toHaveURL(new RegExp(`/plan/${itineraryId}$`));
  expect(await stopNames(itineraryId)).toContain('Bookmark Tap');
});

test('on the event day the planner sends everyone to The Route', async ({ page, browser }) => {
  await login(page, 'E2E Day Conductor', ADMIN);
  await clearRoutes();
  const { itineraryId } = await seedToday('E2E Day Conductor');
  const crew = await (await browser.newContext()).newPage();
  try {
    await login(crew, 'E2E Day Rider', CREW);
    for (const path of ['/plan', `/plan/${itineraryId}`, `/plan/${itineraryId}/edit`]) {
      await crew.goto(path);
      await expect(crew).toHaveURL(/\/route$/);
    }
    await crew.getByTestId('menu').click();
    await expect(crew.getByTestId('menu-notifications')).toBeVisible();
    await expect(crew.getByTestId('menu-phase')).toHaveText(labels.livePhase);
  } finally { await crew.close(); }

  await page.goto('/plan');
  await expect(page).toHaveURL(/\/route$/);
  await page.getByTestId('edit-route').click();
  await expect(page).toHaveURL(new RegExp(`/plan/${itineraryId}/edit$`));
  await expect(page.getByTestId('live-route-warning')).toBeVisible();
  await expect(page.getByTestId('clone-route')).toHaveCount(0);
  await expect(page.getByTestId('done-editing')).toHaveAttribute('href', '/route');
});

test('the planner closes when the favorite becomes today', async ({ page }) => {
  await login(page, 'E2E Rollover Rider', CREW);
  await clearRoutes();
  await page.goto('/plan');
  await expect(page.getByTestId('draft-title')).toBeVisible();
  const { itineraryId } = await seedToday('E2E Rollover Rider');
  const res = await fetch(`${PB}/api/collections/crawl_settings/records/crawlsettings`, {
    method: 'PATCH', headers: { 'content-type': 'application/json', Authorization: await superuserToken() },
    body: JSON.stringify({ current_itinerary: itineraryId })
  });
  expect(res.ok).toBe(true);
  await expect(page).toHaveURL(/\/route$/, { timeout: 10_000 });
});

test('planner feedback badges track independent route and stop discussions', async ({ page }) => {
  const ownerName = 'E2E Passenger';
  await login(page, ownerName, 'crew-test-password');
  const { itineraryId, stopIds } = await seedDraftRoute({ ownerName, eventDate: '2026-12-26', startTime: '12:00', stops: [
    { name: 'Grange Tap', station_id: 'LAGRANGE', station_name: 'La Grange Road', direction: 'out' }
  ] });
  await page.setViewportSize({ width: 320, height: 680 });
  for (const path of [`/plan/${itineraryId}`, `/plan/${itineraryId}/stops/${stopIds[0]}`]) {
    await page.goto(path);
    const jump = page.getByTestId('jump-comments');
    await expect(jump.locator('[data-count]')).toHaveText('0');
    await expect(page.getByTestId('vote-up')).toContainText('🍻');
    await page.getByTestId('vote-up').click();
    await expect(page.getByTestId('vote-up-count')).toHaveText('1');
    await jump.click();
    await expect(page.getByTestId('comment-input')).toBeFocused();
    await page.getByTestId('comment-input').fill('Count me in');
    await page.getByTestId('comment-post').click();
    await expect(jump.locator('[data-count]')).toHaveText('1');
    const message = page.getByTestId('comments').locator('article.mine').first();
    await message.click({ button: 'right' });
    await message.getByRole('button', { name: 'Thumbs up' }).click();
    await expect(message.getByTestId('chat-cheers')).toContainText('👍');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  }
  await page.goto('/plan');
  const stats = page.getByTestId(`route-feedback-${itineraryId}`);
  await expect(stats.locator('[data-count]')).toHaveText(['1', '1']);
});
