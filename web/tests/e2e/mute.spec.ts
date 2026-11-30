import { expect, test, type Page } from '@playwright/test';
import { clearRoutes, login, openTab, PB, seedLockedCrawl, sessionFor, tapDrink } from './helpers';
import { copy } from '../../src/lib/labels';

const CREW = process.env.CREW_PASSWORD ?? 'crew-test-password';
const ADMIN = process.env.ADMIN_PASSWORD ?? 'admin-test-password';
const EVENT_DAY = new Date('2026-12-26T19:00:00Z');
const stubMetra = (p: Page) => p.route('**/api/metra/**', (r) => r.fulfill({ json: { mode: 'schedule_only', fetchedAt: null, trips: [], alerts: [] } }));

/** The Conductor's own endpoint, as the Crew Board's role window calls it. */
async function setMuted(conductor: string, id: string, muted: boolean) {
  const { token } = await sessionFor(conductor, true);
  const res = await fetch(`${PB}/api/crawl/users/${id}/role`, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: token }, body: JSON.stringify({ muted }) });
  if (!res.ok) throw new Error(`Mute failed: ${res.status} ${await res.text()}`);
}

test('a muted planner with no current route sees it live', async ({ page }) => {
  await clearRoutes();
  await login(page, 'E2E Mute Plain Rider', CREW);
  const rider = (await sessionFor('E2E Mute Plain Rider')).record.id as string;
  await page.goto('/plan');
  await expect(page.getByTestId('create-draft')).toBeEnabled();
  await setMuted('E2E Mute Conductor', rider, true);
  await expect(page.getByTestId('create-draft')).toBeDisabled();
  await setMuted('E2E Mute Conductor', rider, false);
  await expect(page.getByTestId('create-draft')).toBeEnabled();
});

test('a muted rider can read but not post', async ({ page, browser }) => {
  await login(page, 'E2E Mute Conductor', ADMIN);
  await clearRoutes();
  await seedLockedCrawl({ ownerName: 'E2E Mute Conductor', eventDate: '2026-12-26', startTime: '12:00',
    departAt: '2026-12-26T20:34:00.000Z', arriveAt: '2026-12-26T20:49:00.000Z' });
  const context = await browser.newContext();
  let rider = '';
  try {
    const a = await context.newPage();
    await stubMetra(a);
    await a.clock.install({ time: EVENT_DAY });
    await login(a, 'E2E Mute Rider', CREW);
    rider = (await sessionFor('E2E Mute Rider')).record.id as string;
    await a.goto('/live');
    await expect(a.getByTestId('chat-input')).toBeVisible();
    await setMuted('E2E Mute Conductor', rider, true);
    await expect(a.getByTestId('muted-notice')).toHaveText(copy.mutedNotice);
    await expect(a.getByTestId('chat-input')).toHaveCount(0);
    await expect(a.getByTestId('tab-drinks')).toBeDisabled();
    await expect(a.getByTestId('tab-drinks')).toHaveAccessibleDescription(copy.mutedNoTab);
    // No Cheers on anything: open a bubble's menu and the button is not there.
    await a.getByRole('feed').locator('article').first().click({ button: 'right' });
    await expect(a.getByTestId('chat-menu').getByRole('button', { name: /like|cheers/i })).toHaveCount(0);
    await a.goto('/plan');
    await expect(a.getByTestId('create-draft')).toBeDisabled();
    await setMuted('E2E Mute Conductor', rider, false);
    await expect(a.getByTestId('create-draft')).toBeEnabled();
    await a.goto('/live');
    await expect(a.getByTestId('chat-input')).toBeVisible();
  } finally {
    if (rider) await setMuted('E2E Mute Conductor', rider, false);
    await context.close();
  }
});

test('a phone whose roster is stale gets the muted notice, not no signal', async ({ page }) => {
  await login(page, 'E2E Mute Conductor', ADMIN);
  await clearRoutes();
  await seedLockedCrawl({ ownerName: 'E2E Mute Conductor', eventDate: '2026-12-26', startTime: '12:00',
    departAt: '2026-12-26T20:34:00.000Z', arriveAt: '2026-12-26T20:49:00.000Z' });
  await stubMetra(page);
  await page.clock.install({ time: EVENT_DAY });
  await login(page, 'E2E Mute Stale Rider', CREW);
  const stale = (await sessionFor('E2E Mute Stale Rider')).record.id as string;
  // Every roster read says "not muted": the phone never learns, so only the server's refusal tells it.
  await page.route(/\/api\/collections\/users\/records\?/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    for (const u of body.items ?? []) u.muted = false;
    await route.fulfill({ response: res, json: body });
  });
  await page.goto('/live');
  await expect(page.getByTestId('chat-input')).toBeVisible();
  try {
    await setMuted('E2E Mute Conductor', stale, true);
    await page.getByTestId('chat-input').fill('Still here');
    await page.getByTestId('chat-input').press('Enter');
    await expect(page.getByTestId('crew-chat').getByRole('status')).toHaveText(copy.mutedNotice);
  } finally { await setMuted('E2E Mute Conductor', stale, false); }
});

/** The Conductor's Crew Board on a fresh event-day route, with the role window opened on `name`. */
async function openRoleWindow(page: Page, name: string) {
  await login(page, 'E2E Mute Conductor', ADMIN);
  await clearRoutes();
  await seedLockedCrawl({ ownerName: 'E2E Mute Conductor', eventDate: '2026-12-26', startTime: '12:00',
    departAt: '2026-12-26T20:34:00.000Z', arriveAt: '2026-12-26T20:49:00.000Z' });
  await stubMetra(page);
  await page.clock.install({ time: EVENT_DAY });
  await page.goto('/crew');
  await page.getByTestId('crew-row').filter({ hasText: name }).getByTestId('crew-name-button').click();
}

test('the Conductor mutes from the Crew Board and the spikes pass', async ({ page, browser }) => {
  await login(page, 'E2E Mute Conductor', ADMIN);
  await clearRoutes();
  await seedLockedCrawl({ ownerName: 'E2E Mute Conductor', eventDate: '2026-12-26', startTime: '12:00',
    departAt: '2026-12-26T20:34:00.000Z', arriveAt: '2026-12-26T20:49:00.000Z' });
  const context = await browser.newContext();
  const joe = await context.newPage();
  let joeId = '';
  const join = async (p: Page, name: string) => {
    await stubMetra(p);
    await p.clock.install({ time: EVENT_DAY });
    await login(p, name, CREW);
    await p.goto('/live');
    await expect(p.getByTestId('departure-board')).toBeVisible();
  };
  try {
    await join(joe, 'Joe');
    joeId = (await sessionFor('Joe')).record.id as string;
    await openTab(joe);
    await tapDrink(joe, 'beer');
    await expect(joe.getByTestId('spike-celebration')).toBeVisible();
    await joe.getByTestId('spike-card').click();
    // Ana gets a context of her own, so her session does not clobber Joe's.
    const anaCtx = await browser.newContext();
    const anaPage = await anaCtx.newPage();
    try {
      await join(anaPage, 'Ana');
      await openTab(anaPage);
      await tapDrink(anaPage, 'beer');
      await expect(anaPage.getByTestId('spike-celebration')).toHaveCount(0);

      await stubMetra(page);
      await page.clock.install({ time: EVENT_DAY });
      await page.goto('/crew');
      await page.getByTestId('crew-row').filter({ hasText: 'Joe' }).getByTestId('crew-name-button').click();
      await page.getByTestId('role-option-mute').check();
      page.once('dialog', (d) => { expect(d.message()).toBe(copy.muteConfirm.replace('{name}', 'Joe')); void d.accept(); });
      await page.getByTestId('role-save').click();
      await expect(page.getByTestId('role-window')).toHaveCount(0);

      await expect(anaPage.getByTestId('crew-chat')).toContainText('🔇 Joe was muted by the Conductor · 🏅 Pathfinder (🍺 Beer) passes to Ana');
      await expect(anaPage.getByTestId('spike-celebration')).toHaveCount(1);
      // The muted phone changes without a reload.
      await expect(joe.getByTestId('muted-notice')).toHaveText(copy.mutedNotice);
    } finally { await anaCtx.close(); }
  } finally {
    if (joeId) await setMuted('E2E Mute Conductor', joeId, false);
    await context.close();
  }
});

test('the Mute box is hidden for Put off', async ({ page }) => {
  await sessionFor('E2E Mute Hidden Rider');
  await openRoleWindow(page, 'E2E Mute Hidden Rider');
  await expect(page.getByTestId('role-option-mute')).toBeVisible();
  await page.getByTestId('role-option-put_off').check();
  await expect(page.getByTestId('role-option-mute')).toHaveCount(0);
});

test('the Manifest shows Muted', async ({ page }) => {
  await login(page, 'E2E Mute Conductor', ADMIN);
  const rider = (await sessionFor('E2E Mute Manifest Rider')).record.id as string;
  await setMuted('E2E Mute Conductor', rider, true);
  try {
    await page.goto('/crew/access');
    await expect(page.getByTestId('manifest-person').filter({ hasText: 'E2E Mute Manifest Rider' }).getByTestId('person-status')).toContainText('Crew · Muted');
  } finally { await setMuted('E2E Mute Conductor', rider, false); }
});
