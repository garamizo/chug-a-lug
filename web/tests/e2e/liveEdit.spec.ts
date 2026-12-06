import { expect, test } from '@playwright/test';
import { clearRoutes, deleteStopDirect, latestAnchor, login, seedLockedCrawl } from './helpers';
import { copy, zeroedOne } from '../../src/lib/labels';

const ADMIN = process.env.ADMIN_PASSWORD ?? 'admin-test-password';
const CREW = process.env.CREW_PASSWORD ?? 'crew-test-password';
const DATE = '2026-12-26';

async function openEditor(page: import('@playwright/test').Page, name: string, password: string) {
  await login(page, name, password);
  await clearRoutes();
  const seeded = await seedLockedCrawl({
    ownerName: name, eventDate: DATE, startTime: '12:00',
    departAt: '2026-12-26T20:34:00.000Z', arriveAt: '2026-12-26T20:49:00.000Z',
    extraVenueAtFirstStation: true
  });
  await page.goto(`/plan/${seeded.itineraryId}/edit`);
  return seeded;
}

test('the event-day editor has no "crew is here" control', async ({ page }) => {
  await openEditor(page, 'E2E No Position Conductor', ADMIN);
  await expect(page.getByTestId('save-plan')).toBeEnabled();
  await expect(page.getByTestId('set-here-0')).toHaveCount(0);
  await expect(page.getByTestId('set-here-1')).toHaveCount(0);
});

test('Save waits while the staged plan is checked', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  const seeded = await openEditor(page, 'E2E Editor Conductor', ADMIN);

  // The editor says up front that this is a live route, before anything is touched.
  await expect(page.getByTestId('live-route-warning')).toContainText('The Favorite Route');
  // The start time is fixed once the crew is riding it: no live control for it, even for the
  // Conductor (contrast the draft screen, which does show one).
  await expect(page.getByTestId('start-time')).toHaveCount(0);

  // The route is not running yet and nothing is broken, so nothing blocks Save.
  const save = page.getByTestId('save-plan');
  await expect(save).toBeEnabled();
  await expect(page.getByTestId('save-blockers')).toBeHidden();

  // Save is disabled while the staged plan is checked, not just when it is broken. Gate the next
  // check so the in-flight window is observable rather than racing past it.
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/plan/preview', async (route) => {
    await gate;
    await route.continue();
  });
  await page.getByTestId('remove-1').click();
  await expect(save).toBeDisabled();
  await expect(page.getByTestId('preview-status')).toContainText('Checking the route');
  release?.();
  await expect(save).toBeEnabled();

  await save.click();
  await page.getByTestId('bulletin-skip').click();
  await expect(page).toHaveURL(new RegExp(`/plan/${seeded.itineraryId}$`));

  // Save writes no check-in: the plan is always from the start time and the stored minutes.
  expect(await latestAnchor(seeded.itineraryId)).toBeNull();
});

test('a staged change reaches the crew only when it is saved', async ({ page, context }) => {
  page.on('dialog', (d) => d.accept());
  const seeded = await openEditor(page, 'E2E Staging Conductor', ADMIN);
  await page.getByTestId('remove-1').click(); // annul the second bar at La Grange
  // Let the staged edit settle on the Conductor's own screen before checking anyone else's.
  await expect(page.getByText('The Second Round')).toBeHidden();

  // A second phone, logged in as Crew: its own browser context, so its cookie-based session
  // cannot inherit the Conductor's — `context.newPage()` alone would share that cookie jar and
  // land the "crew" tab already signed in as the Conductor.
  const crewContext = await context.browser()!.newContext();
  const crewPage = await crewContext.newPage();
  await login(crewPage, 'E2E Staging Crew', CREW);
  await crewPage.goto(`/plan/${seeded.itineraryId}`);
  await expect(crewPage.getByText('The Second Round')).toBeVisible();

  await page.getByTestId('save-plan').click();
  await page.getByTestId('bulletin-skip').click();
  await expect(page).toHaveURL(new RegExp(`/plan/${seeded.itineraryId}$`));
  await crewPage.reload();
  await expect(crewPage.getByText('The Second Round')).toBeHidden();
});

test('a 409 stale after someone else edits The Route survives a reload without resurrecting the old plan', async ({ page }) => {
  const seeded = await openEditor(page, 'E2E Stale Conductor', ADMIN);
  await expect(page.getByTestId('save-plan')).toBeEnabled();

  // Someone else's edit lands while this editor is open — the exact situation the commit
  // endpoint's reconcile step exists to catch. Written directly so the app never sees it coming.
  await deleteStopDirect(seeded.secondStopId);
  await page.getByTestId('save-plan').click();
  await page.getByTestId('bulletin-skip').click();
  await expect(page.locator('.savebar').getByRole('alert')).toContainText('Reload and make the change again');

  // Reload, exactly as the message says to. A plan parked earlier in this session must not come
  // back — only a fresh plan, read from what the database actually holds now, is safe to show.
  await page.reload();
  await expect(page.getByText('Berwyn Beer Hall')).toBeHidden();
});

test('a failed preview warns but Save stays possible; a transport failure says No signal beside Save, and a retry lands', async ({ page }) => {
  // Installed before the editor opens, so the first preview is the one that fails.
  await page.route('**/api/plan/preview', (route) => route.abort('failed'));
  const seeded = await openEditor(page, 'E2E Preview Failure Conductor', ADMIN);
  await expect(page.getByTestId('preview-status')).toContainText(copy.checkFailed);
  await expect(page.getByTestId('save-plan')).toBeEnabled();

  await page.route('**/api/plan/commit', (route) => route.abort('failed'));
  await page.getByTestId('save-plan').click();
  await page.getByTestId('bulletin-skip').click();
  await expect(page.locator('.savebar').getByRole('alert')).toHaveText(copy.noSignal);
  await expect(page.getByTestId('save-plan')).toBeEnabled();

  // The server still accepts the plan once the signal is back, with the preview still failing.
  await page.unroute('**/api/plan/commit');
  await page.getByTestId('save-plan').click();
  await page.getByTestId('bulletin-skip').click();
  await expect(page).toHaveURL(new RegExp(`/plan/${seeded.itineraryId}$`));
});

test('a staged add that leaves a place with no time names it', async ({ page }) => {
  // Union Loop Tap is 2.5 km out (a 32-minute walk): Union Station's hour at Berwyn Beer Hall cannot
  // pay for walking there and back, so Berwyn Beer Hall is cut to nothing.
  await page.route('**/api/places/nearby**', (route) => route.fulfill({ json: {
    station: { id: 'CUS', name: 'CUS', lat: 0, lon: 0 }, fetchedAt: '2026-09-19T00:00:00.000Z',
    venues: [{ source: 'google', id: 'loop1', name: 'Union Loop Tap', kind: 'bar', lat: 41.9013889, lon: -87.6388889, distanceM: 2500 }]
  } }));
  const seeded = await openEditor(page, 'E2E Staged Zero Conductor', ADMIN);
  await page.getByTestId('station-dot-CUS').click();
  await expect(page).toHaveURL(new RegExp(`/plan/${seeded.itineraryId}/add\\?station=CUS&side=left&staged=1$`));
  await page.getByTestId('venue-loop1').click();
  await page.getByTestId('sheet-add').click();
  await expect(page).toHaveURL(new RegExp(`/plan/${seeded.itineraryId}/edit$`));
  await expect(page.getByText('Union Loop Tap')).toBeVisible();
  await expect(page.getByTestId('flash')).toContainText(zeroedOne('Berwyn Beer Hall'));
});

test('edits made before adding a stop survive the trip to the venue picker', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  const seeded = await openEditor(page, 'E2E Roundtrip Conductor', ADMIN);

  // Change the plan first, the way anyone would: place the crew, then annul a bar.
  await page.getByTestId('remove-1').click();
  await expect(page.getByText('The Second Round')).toBeHidden();

  // Now go and add a stop, the way a Conductor actually would: tap a station circle. That is the
  // one moment the editor parks the staged change (`stagedActions.add`, right before the `goto`);
  // parking happens nowhere else now, so the trip through the venue picker has to go through this
  // real control, not a bare `page.goto`, for the earlier edits to have anything to survive on.
  await page.getByTestId('station-dot-CUS').click();
  await expect(page).toHaveURL(new RegExp(`/plan/${seeded.itineraryId}/add\\?station=CUS&side=left&staged=1$`));
  await page.getByTestId('manual-name').fill('Prairie Path Tap');
  await page.getByTestId('manual-add').click();

  // Back in the editor: the new bar is there AND the earlier edits are still there.
  await expect(page).toHaveURL(new RegExp(`/plan/${seeded.itineraryId}/edit$`));
  await expect(page.getByText('Prairie Path Tap')).toBeVisible();
  await expect(page.getByText('The Second Round')).toBeHidden();
  await expect(page.getByTestId('save-plan')).toBeEnabled(); // the position survived too

  await page.getByTestId('save-plan').click();
  await page.getByTestId('bulletin-skip').click();
  await expect(page).toHaveURL(new RegExp(`/plan/${seeded.itineraryId}$`));
  await expect(page.getByText('Prairie Path Tap')).toBeVisible();
  await expect(page.getByText('The Second Round')).toBeHidden();
});

test('a stop opens in the sheet over the editor, and closing it keeps the staged change', async ({ page }) => {
  await openEditor(page, 'E2E Sheet Conductor', ADMIN);
  // La Grange's two bars share one layover, picked on the station's last card: the 2:30 PM train
  // (2 h 15 min of bars). The other train is the earlier 12:30 PM.
  const dwell = page.getByTestId('dwell-1');
  await expect(dwell).toHaveValue('135');
  const other = '15';
  await dwell.selectOption(other);
  // 15 minutes cannot hold The Whistle Stop's 90: it keeps 15 and The Second Round has none left.
  await expect(page.getByTestId('flash')).toContainText('The Second Round');
  await expect(page.getByTestId('save-plan')).toBeEnabled();

  await page.getByTestId('stop-link-0').click();
  await expect(page.getByTestId('stop-sheet')).toBeVisible();
  // Edit details would leave the editor and drop the staged change, so The Route's sheet has none.
  await expect(page.getByTestId('sheet-edit')).toHaveCount(0);
  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('stop-sheet')).toBeHidden();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.getByTestId('dwell-1')).toHaveValue(other);
  await expect(page.getByTestId('save-plan')).toBeEnabled();
});

test('staged reorder at a station keeps the station total and re-lists trains', async ({ page }) => {
  await openEditor(page, 'E2E Reorder Conductor', ADMIN);
  // The Whistle Stop (90 min) then The Second Round (45 min) at La Grange: 2 h 15 min, the 2:30 PM train.
  await expect(page.getByTestId('dwell-1')).toHaveValue('135');
  await expect(page.getByTestId('dwell-0')).toHaveCount(0);
  await page.getByTestId('up-1').click();
  // Swapped: the dropdown moves with "last at the station", the total and its train stay.
  await expect(page.getByTestId('stop-row-0')).toContainText('The Second Round');
  await expect(page.getByTestId('dwell-0')).toHaveCount(0);
  await expect(page.getByTestId('dwell-1')).toHaveValue('135');
  await expect(page.getByTestId('dwell-1').locator('option:checked')).toHaveText('2:30 PM · 2 h 15 min layover');
  // Removing the last bar keeps the station's train: The Second Round takes its time and its walks,
  // and La Grange still leaves on the 2:30 PM train.
  // La Grange is the opening station (no Board at), so The Whistle Stop's walk counts once there and
  // once back: 135 + 2 × 5 on The Second Round, read off the plan the editor previews.
  const replanned = page.waitForRequest((r) => r.url().includes('/api/plan/preview') && r.method() === 'POST'
    && (r.postDataJSON() as { stops: unknown[] }).stops.length === 2);
  page.once('dialog', (d) => d.accept());
  await page.getByTestId('remove-1').click();
  await expect(page.getByTestId('stop-row-2')).toHaveCount(0);
  await expect(page.getByTestId('dwell-0').locator('option:checked')).toContainText('2:30 PM · ');
  const staged = (await replanned).postDataJSON() as { stops: { station_id: string; dwell_min: number }[] };
  expect(staged.stops.find((s) => s.station_id === 'LAGRANGE')!.dwell_min).toBe(145);
  await expect(page.getByTestId('dwell-0')).toHaveValue('145');
  // All staged: nothing reached the database without Save.
  await page.reload();
  await expect(page.getByTestId('stop-row-0')).toContainText('The Whistle Stop');
  await expect(page.getByTestId('dwell-1')).toHaveValue('135');
});
