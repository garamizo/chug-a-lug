import { expect, test, type Page } from '@playwright/test';
import { clearRoutes, closingLegOf, latestAnchor, login, PB, seedLockedCrawl, superuserToken } from '../e2e/helpers';
import { copy, labels } from '../../src/lib/labels';
import { fmtTime } from '../../src/lib/time';

// Staging: Railroad Time without a rehearsal (CLOCK=1, SIM=0). The tests share one clock row and run
// in file order; the run change goes last because it leaves a different, paused run behind.
const ADMIN = process.env.ADMIN_PASSWORD!;
const CREW = process.env.CREW_PASSWORD!;
const DATE = '2026-12-26';
const SIX_PM = '2026-12-27T00:00:00.000Z'; // 18:00 in Chicago (CST) on DATE

async function token(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find(c => c.name === 'pb_auth');
  return JSON.parse(decodeURIComponent(cookie!.value)).token;
}

test('no rehearsal login: the endpoint is gone and the login page asks for an email', async ({ page }) => {
  expect((await page.request.post('/api/crawl/login', { data: { name: 'Gui', password: CREW } })).status()).toBe(404);
  await page.goto('/login');
  await expect(page.getByTestId('rehearsal-badge')).toContainText(copy.stagingBadge);
  await expect(page.getByTestId('email-input')).toBeVisible();
  await expect(page.getByTestId('password-sign-in')).toBeVisible();
  await expect(page.getByTestId('name-input')).toHaveCount(0);
});

test('crew cannot move the clock', async ({ page }) => {
  await login(page, 'Clock Crew', CREW);
  const res = await page.request.post('/api/sim/clock', { headers: { Authorization: await token(page) }, data: { expectedRevision: 1, action: 'pause' } });
  expect(res.status()).toBe(403);
  await page.goto('/sim');
  await expect(page.getByText(copy.simAdminOnly)).toBeVisible();
  await expect(page.getByTestId('sim-toggle')).toHaveCount(0);
  await expect(page.getByTestId('clock-set')).toHaveCount(0);
  await expect(page.getByTestId('clock-follow')).toHaveCount(0);
});

test('the Conductor sets the clock to the event day, checks in, and goes back to real time', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page, 'Clock Conductor', ADMIN);
  await clearRoutes();
  const seeded = await seedLockedCrawl({
    ownerName: 'Clock Conductor', eventDate: DATE, startTime: '12:00',
    departAt: '2026-12-26T20:34:00.000Z', arriveAt: '2026-12-26T20:49:00.000Z'
  });
  const status = page.getByTestId('simulation-status');

  await page.goto('/live');
  await expect(page.getByTestId('see-you')).toBeVisible();

  await page.goto('/sim');
  await expect(page.getByText(copy.clockTrainsLive)).toBeVisible();
  // Paused first, so the check-in's time is exactly the time set.
  await page.getByTestId('sim-toggle').click();
  await expect(status).toHaveAttribute('data-status', /Paused/);
  await page.getByTestId('clock-date').fill(DATE);
  await page.getByTestId('clock-time').fill('18:00');
  await page.getByTestId('clock-set').click();
  await expect(page.getByTestId('clock-now')).toHaveText(`${DATE} · ${fmtTime(SIX_PM)}`);
  await expect(status).toHaveAttribute('datetime', SIX_PM);
  await expect(page.getByText(copy.clockTrainsTimetable)).toBeVisible();

  await page.goto('/live');
  await expect(page.getByTestId('departure-board')).toBeVisible();
  await expect(page.getByTestId('see-you')).toHaveCount(0);

  // A check-in through the editor's Save: the server stamps it with Railroad Time.
  await page.goto(`/plan/${seeded.itineraryId}/edit`);
  await page.getByTestId('set-here-1').click();
  await expect(page.getByTestId('save-plan')).toBeEnabled();
  await page.getByTestId('save-plan').click();
  await page.getByTestId('bulletin-skip').click();
  await expect(page).toHaveURL(/\/route$/); // on the event day Save lands on The Route
  const anchor = await latestAnchor(seeded.itineraryId);
  expect(anchor?.stop).toBe(seeded.secondStopId);
  expect(new Date(anchor!.at).toISOString()).toBe(SIX_PM);

  await page.goto('/sim');
  await page.getByTestId('clock-follow').click();
  await expect(page.getByText(copy.clockTrainsLive)).toBeVisible();
  await expect(page.getByTestId('clock-follow')).toBeDisabled();
  await expect(status).toHaveAttribute('data-status', new RegExp(copy.clockFollowing));
  expect(Math.abs(Date.parse((await status.getAttribute('datetime'))!) - Date.now())).toBeLessThan(60_000);

  await page.goto('/live');
  await expect(page.getByTestId('see-you')).toBeVisible();
  await expect(page.getByTestId('departure-board')).toHaveCount(0);
});

/** Seeks the shared clock through its API, paused, as the /sim page's Set does; a recompute in progress holds it off. */
async function seekClock(page: Page, at: string) {
  const headers = { Authorization: await token(page) };
  for (const body of [{ action: 'pause' }, { action: 'seek', at }]) {
    await expect(async () => {
      const current = await (await page.request.get('/api/sim/clock', { headers })).json();
      if (body.action === 'pause' && !current.rate) return;
      const res = await page.request.post('/api/sim/clock', { headers, data: { expectedRevision: current.revision, ...body } });
      expect(res.ok(), await res.text()).toBe(true);
    }).toPass({ timeout: 20_000 });
  }
}

test('the day after, the menu\'s Closing Time plays the sealed night; set back before Closing Time, it is not yet', async ({ page }) => {
  test.setTimeout(90_000);
  await login(page, 'Clock Conductor', ADMIN);
  await clearRoutes();
  // Boards at La Grange, so the planner writes the run home: the night has a Closing Time.
  const seeded = await seedLockedCrawl({
    ownerName: 'Clock Conductor', eventDate: DATE, startTime: '12:00',
    departAt: '2026-12-26T20:34:00.000Z', arriveAt: '2026-12-26T20:49:00.000Z', startStation: { id: 'LAGRANGE', name: 'La Grange Road' }
  });
  const home = Date.parse((await closingLegOf(seeded.itineraryId)).arrive_at);
  await seekClock(page, '2026-12-27T18:00:00.000Z');

  // The watcher is off here: the reel page's own ask seals the night, on the staging clock.
  await page.goto('/live');
  await expect(page.getByTestId('see-you')).toBeVisible();
  await page.getByTestId('menu').click();
  await expect(page.getByTestId('menu-phase')).toHaveText(labels.wrapUpPhase);
  await page.getByTestId('menu-phase').click();
  await expect(page).toHaveURL(/\/live\/closing$/);
  const reel = page.getByTestId('closing-reel');
  await expect(reel.getByTestId('reel-slide-title')).toBeVisible();

  // Set back to the crawl itself, in the same run: the snapshot stands, but Closing Time has not come.
  await seekClock(page, new Date(home - 3 * 3600_000).toISOString());
  await expect(reel.getByTestId('reel-not-yet')).toBeVisible({ timeout: 10_000 });
  await expect(reel.locator('[data-testid^="reel-slide-"]')).toHaveCount(0);
  // Opened afresh, the same: the server still holds the night, the phone's clock says not yet.
  await page.goto('/live/closing');
  await expect(page.getByTestId('reel-not-yet')).toBeVisible();
  await page.getByTestId('closing-reel').getByRole('link', { name: copy.backToLive }).click();
  await expect(page.getByTestId('departure-board')).toBeVisible();
  await page.getByTestId('menu').click();
  await expect(page.getByTestId('menu-phase')).toHaveText(labels.livePhase);

  // Back to real time for the tests after this one.
  await page.goto('/sim');
  await page.getByTestId('clock-follow').click();
  await expect(page.getByTestId('clock-follow')).toBeDisabled();
});

test('an open page adopts a replaced clock run without a reload', async ({ page }) => {
  await login(page, 'Clock Conductor', ADMIN);
  await page.goto('/live');
  const status = page.getByTestId('simulation-status');
  const at = '2026-12-20T16:00:00.000Z';
  // The page holds the old run past revision 1, so the new run's revision 1 is lower than what it has.
  const old = await (await page.request.get('/api/sim/clock', { headers: { Authorization: await token(page) } })).json();
  const paused = await page.request.post('/api/sim/clock', { headers: { Authorization: await token(page) }, data: { expectedRevision: old.revision, action: 'pause' } });
  expect(paused.ok(), await paused.text()).toBe(true);
  expect((await paused.json()).revision).toBeGreaterThan(1);
  await expect(status).toHaveAttribute('data-status', /Paused/, { timeout: 7000 });
  expect(await status.getAttribute('datetime')).not.toBe(at);
  await page.evaluate(() => { (window as unknown as { sameDocument: boolean }).sameDocument = true; });

  // What staging-from-prod leaves behind: a new run, starting again at revision 1.
  const res = await fetch(`${PB}/api/collections/simulation_clock/records/simulationclock`, {
    method: 'PATCH', headers: { 'content-type': 'application/json', Authorization: await superuserToken() },
    body: JSON.stringify({ run_id: 'staging-20261220-160000', revision: 1, source: 'live', rate: 0, resume_rate: 1,
      epoch_start: at, wall_start: new Date().toISOString(), service_date: '2026-12-20', recording_id: '',
      window_start: '2020-01-01T00:00:00.000Z', window_end: '2100-01-01T00:00:00.000Z' })
  });
  expect(res.ok, await res.text()).toBe(true);

  // One sync is 5 s.
  await expect(status).toHaveAttribute('datetime', at, { timeout: 7000 });
  await expect(status).toHaveText(fmtTime(at));
  expect(await page.evaluate(() => (window as unknown as { sameDocument?: boolean }).sameDocument)).toBe(true);
});
