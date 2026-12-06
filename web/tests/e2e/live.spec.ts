import { expect, test, type Page } from '@playwright/test';
import { clearRoutes, login, seedLockedCrawl } from './helpers';
import { seeYou, thatWas } from '../../src/lib/labels';
import { fmtDate } from '../../src/lib/time';

const ADMIN = process.env.ADMIN_PASSWORD ?? 'admin-test-password';
const CREW = process.env.CREW_PASSWORD ?? 'crew-test-password';

// A fixed crawl day, so every board state is deterministic. Chicago is UTC-6 in December, so
// 12:00 local is 18:00Z and the train leaves at 14:34 local.
const DATE = '2026-12-26';
const DEPART = '2026-12-26T20:34:00.000Z';
const ARRIVE = '2026-12-26T20:49:00.000Z';
// walk 5 + buffer 3 means the crawl has to leave at 20:26Z.
const TRIP = {
  tripId: '1244', routeId: 'BNSF', headsign: 'Chicago',
  schedDepart: '2026-12-26T20:31:00.000Z', schedArrive: '2026-12-26T20:46:00.000Z',
  liveDepart: DEPART, liveArrive: ARRIVE, delayMin: 3, status: 'live'
};

async function stubProxy(page: Page, alerts: unknown[] = []) {
  await page.route('**/api/metra/next**', (r) => r.fulfill({ json: { mode: 'live', fetchedAt: '2026-12-26T20:00:00.000Z', trips: [TRIP] } }));
  await page.route('**/api/metra/status', (r) => r.fulfill({ json: {
    staticPublishedAt: 'P', staticSource: 'file', rtFetchedAt: '2026-12-26T20:00:00.000Z', rtAgeSec: 10, mode: 'live',
    feeds: {
      positions: { fetchedAt: '2026-12-26T20:00:00.000Z', ageSec: 10, mode: 'live' },
      tripupdates: { fetchedAt: '2026-12-26T20:00:00.000Z', ageSec: 10, mode: 'live' },
      alerts: { fetchedAt: '2026-12-26T20:00:00.000Z', ageSec: 10, mode: 'live' }
    }
  } }));
  await page.route('**/api/metra/alerts', (r) => r.fulfill({ json: {
    mode: 'live', fetchedAt: '2026-12-26T20:00:00.000Z', alerts
  } }));
}

/** Logs in, seeds a locked crawl owned by that identity, and freezes the clock at `at`. */
async function arrive(page: Page, name: string, password: string, at: string, alerts: unknown[] = [], opts: { extraVenueAtFirstStation?: boolean } = {}) {
  await stubProxy(page, alerts);
  await login(page, name, password);
  await clearRoutes();
  await seedLockedCrawl({ ownerName: name, eventDate: DATE, startTime: '12:00', departAt: DEPART, arriveAt: ARRIVE, ...opts });
  await page.clock.install({ time: new Date(at) });
  await page.goto('/live');
}

test('the board counts down, warns at Last Call, then says All Aboard', async ({ page }) => {
  await arrive(page, 'E2E Live Skipper', ADMIN, '2026-12-26T19:00:00.000Z');
  await expect(page.getByText('Leave in')).toBeVisible();

  // setFixedTime moves Date but fires no timers, and the board re-reads the clock on a 15 s tick,
  // so each jump is followed by a runFor to let that tick actually happen.
  await page.clock.setFixedTime(new Date('2026-12-26T20:20:00.000Z'));
  await page.clock.runFor(16_000);
  await expect(page.getByText('Last Call')).toBeVisible();

  await page.clock.setFixedTime(new Date('2026-12-26T20:27:00.000Z'));
  await page.clock.runFor(16_000);
  await expect(page.getByText('All Aboard')).toBeVisible();
});

test('the ticket leads with the station, walks you back to it, and names the venue; its banner rides along on other screens', async ({ page }) => {
  await arrive(page, 'E2E Ticket Skipper', ADMIN, '2026-12-26T19:00:00.000Z');
  const board = page.getByTestId('departure-board');
  await expect(board.getByRole('heading')).toHaveText('La Grange Road');
  await expect(board).toContainText('min walk from The Whistle Stop');
  // The delay is carried by the times alone: no on-time or late chip.
  await expect(board).not.toContainText('late');
  await expect(board).not.toContainText('On time');
  // The station opens walking directions back to it.
  const link = board.getByTestId('station-walk');
  await expect(link).toHaveAttribute('href', /destination=.*Metra\+Station&travelmode=walking/);
  await expect(link).toHaveAttribute('target', '_blank');
  // Nobody can correct the position from the board any more.
  await expect(page.getByTestId('set-our-stop')).toHaveCount(0);

  await page.goto('/plan');
  await expect(page.getByTestId('board-compact')).toContainText('The Whistle Stop');
  await expect(page.getByTestId('board-compact')).toContainText('Leave in');
});

test('an alert bubble closes with its X and stays closed; another opens the notifications screen', async ({ page }) => {
  await arrive(page, 'E2E Alert Skipper', ADMIN, '2026-12-26T19:00:00.000Z', [{
    id: 'a1', effect: 'SIGNIFICANT_DELAYS', header: 'BNSF inbound delays',
    body: 'Signal problem at Cicero.', startsAt: null, endsAt: null, stationIds: []
  }, {
    id: 'a2', effect: 'SIGNIFICANT_DELAYS', header: 'BNSF outbound delays',
    body: 'Crowding at Union Station.', startsAt: null, endsAt: null, stationIds: []
  }]);
  await page.getByRole('button', { name: 'Close alert: BNSF outbound delays' }).click();
  await expect(page.getByText('BNSF outbound delays')).toHaveCount(0);
  await expect(page).toHaveURL(/\/live$/);
  await page.reload();
  await expect(page.getByTestId('departure-board')).toBeVisible();
  await expect(page.getByText('BNSF outbound delays')).toHaveCount(0);

  await page.getByText('BNSF inbound delays').click();
  await expect(page).toHaveURL(/\/notifications/);
  await expect(page.getByText('Signal problem at Cicero.')).toBeVisible();
});

test('a Conductor-saved position change refreshes the board train immediately, not on the next poll', async ({ page }) => {
  // The two bars in this seed share a station, so the from/to the timetable is asked for does not
  // change when the crew moves between them — the same physical train serves both. What has to
  // change promptly is which *response* is showing: the board must not keep displaying the trip it
  // fetched for the stop the crew just left. Each call to /api/metra/next here returns a distinct,
  // recognisable departure time so a stale board is caught by content, not just by request count.
  const NAME = 'E2E Reactive Skipper';
  await login(page, NAME, ADMIN);
  await clearRoutes();
  const seeded = await seedLockedCrawl({
    ownerName: NAME, eventDate: DATE, startTime: '12:00', departAt: DEPART, arriveAt: ARRIVE,
    extraVenueAtFirstStation: true
  });

  // Only the board's own query (feed.ts always asks with `limit=3`) is mocked here.
  let calls = 0;
  await page.route('**/api/metra/next?**limit=3', (r) => {
    calls += 1;
    const trip = calls === 1
      ? { ...TRIP, liveDepart: '2026-12-26T20:34:00.000Z', liveArrive: '2026-12-26T20:49:00.000Z' }
      : { ...TRIP, liveDepart: '2026-12-26T21:10:00.000Z', liveArrive: '2026-12-26T21:25:00.000Z' };
    r.fulfill({ json: { mode: 'live', fetchedAt: '2026-12-26T20:00:00.000Z', trips: [trip] } });
  });
  await page.route('**/api/metra/status', (r) => r.fulfill({ json: {
    staticPublishedAt: 'P', staticSource: 'file', rtFetchedAt: '2026-12-26T20:00:00.000Z', rtAgeSec: 10, mode: 'live',
    feeds: {
      positions: { fetchedAt: '2026-12-26T20:00:00.000Z', ageSec: 10, mode: 'live' },
      tripupdates: { fetchedAt: '2026-12-26T20:00:00.000Z', ageSec: 10, mode: 'live' },
      alerts: { fetchedAt: '2026-12-26T20:00:00.000Z', ageSec: 10, mode: 'live' }
    }
  } }));
  await page.route('**/api/metra/alerts', (r) => r.fulfill({ json: { mode: 'live', fetchedAt: '2026-12-26T20:00:00.000Z', alerts: [] } }));

  // The clock is frozen for the whole test and never advanced: fake timers (the 30 s poll among
  // them) simply do not run, so any update after this point can only come from the realtime
  // subscription chain, never from the poll racing ahead of the assertion.
  await page.clock.install({ time: new Date('2026-12-26T18:30:00.000Z') });
  await page.goto(`/plan/${seeded.itineraryId}/edit`);
  await expect(page.getByTestId('board-compact')).toContainText('2:34 PM');

  // Move the crawl the way the app does: the editor's own controls, then Save. Shortening La
  // Grange's layover (its two bars share one, picked on the second card: the 12:30 PM train, 15 min
  // of bars) pulls the clock-picked position to the second stop, deterministically, well before the
  // 30 s poll would have.
  await page.getByTestId('dwell-1').selectOption('15');
  await page.getByTestId('save-plan').click();
  await page.getByTestId('bulletin-skip').click();
  // Save's own goto() is a client-side navigation: the same liveDay instance (and its
  // subscriptions) carries on into this next screen, which is what actually being tested. On the
  // event day that screen is The Route: the planner is closed.
  await expect(page).toHaveURL(/\/route$/);

  await expect(page.getByTestId('board-compact')).toContainText('3:10 PM');
});

test('two venues at one station still show the onward train', async ({ page }) => {
  // The literal next stop is another bar at La Grange; the train goes to Union Station. Asking the
  // timetable for La Grange to La Grange returns nothing, which used to read as "no train left".
  await arrive(page, 'E2E Same Station', ADMIN, '2026-12-26T19:00:00.000Z', [], { extraVenueAtFirstStation: true });
  const board = page.getByTestId('departure-board');
  await expect(board.getByRole('heading')).toHaveText('La Grange Road');
  await expect(board).toContainText('Union Station');
  await expect(board).toContainText('Leave in');
  await expect(board).not.toContainText('No train left today');
});

test('before the crawl on a route that boards elsewhere, the board counts down to the boarding train', async ({ page }) => {
  // The real timetable, not the stub: the planner picks the boarding train from it, and the board
  // must ask for the same ride. The first Naperville train after an 11:00 start leaves at 12:05.
  await page.route('**/api/metra/alerts', (r) => r.fulfill({ json: { mode: 'schedule_only', fetchedAt: null, alerts: [] } }));
  await login(page, 'E2E Boarding Skipper', ADMIN);
  await clearRoutes();
  await seedLockedCrawl({ ownerName: 'E2E Boarding Skipper', eventDate: DATE, startTime: '11:00', departAt: DEPART, arriveAt: ARRIVE,
    startStation: { id: 'NAPERVILLE', name: 'Naperville' } });
  await page.clock.install({ time: new Date('2026-12-26T17:30:00.000Z') });   // 11:30 on the day
  await page.goto('/live');
  const board = page.getByTestId('departure-board');
  await expect(board.getByRole('heading')).toHaveText('Naperville');
  await expect(board).toContainText('La Grange Road');
  await expect(board).toContainText('12:05 PM');
  await expect(page.getByTestId('see-you')).toHaveCount(0);
});

test('off the event day Live says see you, and no screen shows a board or asks for trains', async ({ page }) => {
  await stubProxy(page);
  await login(page, 'E2E See You Skipper', ADMIN);
  await clearRoutes();
  const { title } = await seedLockedCrawl({ ownerName: 'E2E See You Skipper', eventDate: DATE, startTime: '12:00', departAt: DEPART, arriveAt: ARRIVE });
  const next: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/metra/next')) next.push(r.url()); });
  await page.clock.install({ time: new Date('2026-12-23T19:00:00.000Z') });   // three days before
  await page.goto('/live');
  const idle = page.getByTestId('see-you');
  await expect(idle.getByRole('heading')).toHaveText(title);
  await expect(idle).toContainText(seeYou(fmtDate(DATE), 3));
  await expect(page.getByTestId('departure-board')).toHaveCount(0);
  await page.goto('/route');
  await expect(page.getByTestId('tab-bar')).toBeVisible();
  await expect(page.getByTestId('banner')).toHaveCount(0);

  await page.clock.setFixedTime(new Date('2026-12-27T19:00:00.000Z'));       // the day after
  await page.goto('/live');
  await expect(idle).toContainText(thatWas(fmtDate(DATE)));
  await expect(page.getByTestId('departure-board')).toHaveCount(0);
  await page.goto('/route');
  await expect(page.getByTestId('tab-bar')).toBeVisible();
  await expect(page.getByTestId('banner')).toHaveCount(0);
  expect(next).toEqual([]);
});

test('the strip shows one slot with stacked names for a two-place station', async ({ page }) => {
  await arrive(page, 'E2E Strip Station', ADMIN, '2026-12-26T19:00:00.000Z', [], { extraVenueAtFirstStation: true });
  const slot = page.getByTestId('strip-station-0');
  await expect(page.locator('[data-testid^="strip-station-"]')).toHaveCount(2);
  await expect(slot.locator('[data-testid^="strip-stop-"]')).toHaveCount(2);
  await expect(slot.locator('.dot')).toHaveCount(2);
  await expect(page.getByTestId('strip-stop-0')).toHaveAttribute('aria-current', 'step');
  await expect(page.getByTestId('strip-stop-1')).toHaveText('The Second Round');
  await page.getByTestId('strip-stop-1').click();
  await expect(page.getByTestId('sheet-name')).toHaveText('The Second Round');
  // The in-link is the slot's left half and the out-link its right half; neither may spill over a neighbour.
  const box = async (l: import('@playwright/test').Locator) => (await l.boundingBox())!;
  const li = await box(slot);
  const out = await box(slot.locator('.link.out'));
  expect(Math.abs(out.x - (li.x + li.width / 2))).toBeLessThan(2);
  expect(Math.abs(out.x + out.width - (li.x + li.width))).toBeLessThan(2);
  const second = page.getByTestId('strip-station-1');
  const li2 = await box(second);
  const inn = await box(second.locator('.link.in'));
  expect(Math.abs(inn.x - li2.x)).toBeLessThan(2);
  expect(Math.abs(inn.x + inn.width - (li2.x + li2.width / 2))).toBeLessThan(2);
});
