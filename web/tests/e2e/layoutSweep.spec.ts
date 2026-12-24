import { expect, test, type Locator, type Page } from '@playwright/test';
import { PB, clearRoutes, closingLegOf, inviteLink, login, openTab, sealSnapshot, seedDraftRoute, seedLockedCrawl, sessionFor, settledOn, superuserToken, tapDrink } from './helpers';
import { expectSaneLayout, type LayoutRule } from './layoutRules';
import { copy } from '../../src/lib/labels';

// Every page and page state, at the suite's phone viewport (iPhone 13). A new page or state gets one
// line here. `skip` takes rules a page legitimately breaks, each with a reason in a comment.
type State = { name: string; open: (page: Page) => Promise<unknown>; ready: (page: Page) => Locator; skip?: LayoutRule[] };

const ADMIN = process.env.ADMIN_PASSWORD ?? 'admin-test-password';
const CREW = process.env.CREW_PASSWORD ?? 'crew-test-password';
const EVENT_DAY = new Date('2026-12-26T19:00:00Z');
const BEFORE_DAY = new Date('2026-12-20T19:00:00Z');
const AFTER_DAY = new Date('2026-12-28T19:00:00Z');

/** Live departures only; /api/metra/stations stays real because the station picker reads its lines. */
async function stubDepartures(page: Page) {
  await page.route(/\/api\/metra\/(next|status|alerts)/, (r) => r.fulfill({ json: { mode: 'schedule_only', fetchedAt: null, trips: [], alerts: [] } }));
}

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

/** Shares a photo at the current stop, opens that stop's sheet and the photo: Lightbox over StopSheet (liveUx.spec.ts L70). */
async function openSheetPhoto(page: Page) {
  await page.goto('/live');
  await page.getByTestId('freight-input').setInputFiles({ name: 'bar.gif', mimeType: 'image/gif', buffer: GIF });
  await expect(page.getByTestId('freight-open-0')).toBeVisible();
  await page.getByTestId('route-strip').locator('[aria-current="step"]').click();
  await page.getByTestId('stop-sheet').locator('.gallery button').first().click();
}

async function sweep(page: Page, states: State[]) {
  for (const s of states) {
    await test.step(s.name, async () => {
      await s.open(page);
      await expect(s.ready(page).first()).toBeVisible();
      await expectSaneLayout(page, s.skip);
    });
  }
}

test('signed-out pages', async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', r => r.fulfill({ contentType: 'image/gif', body: GIF }));
  await page.route('https://giordanos.com/**', r => r.fulfill({ contentType: 'image/gif', body: GIF }));
  await page.route('https://*.localdatacdn.com/**', r => r.abort());
  await sweep(page, [
    { name: 'public ideas', open: (p) => p.goto('/ideas'), ready: (p) => p.getByTestId('idea-venue-picks') },
    { name: 'guest menu', open: p => p.getByTestId('menu').click(), ready: p => p.getByTestId('menu-login') },
    { name: 'guest ticket', open: p => p.getByTestId('menu-account').click(), ready: p => p.getByLabel('Display name') },
    { name: 'ideas sign in', open: async p => { await p.keyboard.press('Escape'); await p.getByTestId('menu').click(); await p.getByTestId('menu-login').click(); }, ready: p => p.getByLabel('Email address') },
    { name: 'ideas anonymous', open: p => p.keyboard.press('Escape'), ready: p => p.getByTestId('menu') },
    { name: 'first like name prompt', open: p => p.getByTestId('like-venue-picks').click(), ready: p => p.getByLabel('Display name') },
    { name: 'ideas, liked', open: async p => { await p.getByLabel('Display name').fill('Pip'); await p.getByTestId('confirm-name').click(); }, ready: p => p.getByRole('button', { name: /Undo Cheers/ }) },
    { name: 'rule discussion sheet', open: (p) => p.getByTestId('idea-venue-picks').getByRole('button', { name: /Comment/ }).click(), ready: (p) => p.getByRole('textbox') },
    { name: 'reaction picker', open: async p => {
      await p.getByTestId('comment-venue-picks').fill('Meet by the platform');
      await p.getByTestId('send-venue-picks').click();
      await p.getByRole('feed').getByText('Meet by the platform').first().click({ button: 'right' });
    }, ready: p => p.getByTestId('chat-menu') },
    { name: 'discussion after picker', open: p => p.keyboard.press('Escape'), ready: p => p.getByRole('textbox') },
    { name: 'trip poster after discussion', open: p => p.keyboard.press('Escape'), ready: p => p.getByTestId('idea-venue-picks') },
    { name: 'station track, Chicago end', open: (p) => p.getByRole('slider', { name: 'Stations along the line' }).getByTestId('station-dot').last().click(), ready: (p) => p.getByTestId('venue-skydeck-chicago') },
    { name: 'unrated station venues', open: p => p.getByLabel('Rating').selectOption('5'), ready: p => p.locator('[data-testid^="venue-osm-"]').first() },
    { name: 'station maps', open: async (p) => { await p.getByLabel('Rating').selectOption('4'); await p.getByLabel('Choose a station').selectOption('Downers Grove Main Street'); }, ready: (p) => p.getByTestId('venue-giordanos') },
    { name: 'venue name search', open: p => p.getByRole('searchbox').fill('giordnaos'), ready: p => p.getByRole('button', { name: 'Clear search' }) },
    { name: 'cleared search', open: p => p.getByRole('button', { name: 'Clear search' }).click(), ready: p => p.getByTestId('venue-orange') },
    { name: 'zoomed map', open: (p) => p.getByRole('button', { name: 'Zoom in', exact: true }).click(), ready: (p) => p.getByRole('button', { name: 'Zoom out' }) },
    { name: 'map at original scale', open: (p) => p.getByRole('button', { name: 'Zoom out' }).click(), ready: (p) => p.getByTestId('venue-giordanos') },
    { name: 'venue dialog', open: (p) => p.getByTestId('venue-giordanos').click(), ready: (p) => p.getByRole('dialog').getByRole('textbox') },
    { name: 'filtered maps', open: async (p) => { await p.keyboard.press('Escape'); await p.getByLabel('Max walk').selectOption('5'); }, ready: (p) => p.getByTestId('venue-giordanos') },
    { name: 'venue photo unavailable', open: (p) => p.getByTestId('venue-orange').click(), ready: (p) => p.getByRole('link', { name: /View photos/ }) },
    { name: 'no local matches', open: async (p) => { await p.keyboard.press('Escape'); await p.getByLabel('Choose a station').selectOption('Belmont'); await p.getByLabel('Max walk').selectOption('1'); await p.getByLabel('Rating').selectOption('5'); }, ready: (p) => p.getByText(/No places match/) },
    { name: 'no matching places', open: async (p) => { for (const box of await p.getByRole('checkbox').all()) await box.uncheck(); }, ready: (p) => p.getByText(/No places match/) },
    { name: 'login, password', open: (p) => p.goto('/login'), ready: (p) => p.getByTestId('password-input') },
    { name: 'forgot password', open: (p) => p.goto('/login/forgot'), ready: (p) => p.getByTestId('send-link') },
    { name: 'reset form', open: (p) => p.goto('/reset-password#layout-sweep'), ready: (p) => p.getByTestId('set-password') },
    { name: 'reset, dead link', open: (p) => p.goto('/reset-password'), ready: (p) => p.getByTestId('reset-dead') },
    { name: 'join, no link', open: (p) => p.goto('/join'), ready: (p) => p.getByTestId('join-no-link') },
    { name: 'guide', open: (p) => p.goto('/docs'), ready: (p) => p.getByTestId('guide-summary-join') },
    { name: 'guide, join step 2', open: async (p) => { await p.goto('/docs'); await p.getByTestId('guide-summary-join').click(); await p.getByTestId('walk-next').click(); }, ready: (p) => p.getByTestId('walk-balloon') },
    { name: 'guide, live step 5', open: async (p) => {
        await p.goto('/docs'); await p.getByTestId('guide-summary-live').click();
        for (let i = 0; i < 4; i++) await p.getByTestId('guide-section-live').getByTestId('walk-next').click();
      }, ready: (p) => p.getByTestId('guide-section-live').getByTestId('walk-balloon') },
    { name: 'join, checking', open: async (p) => { await p.route('**/api/crawl/join/link', () => {}); await p.goto('/join#' + 'c'.repeat(32)); }, ready: (p) => p.getByTestId('join-checking') },
    { name: 'join, dead link', open: async (p) => { await p.unroute('**/api/crawl/join/link'); await p.goto('/join#' + 'd'.repeat(32)); }, ready: (p) => p.getByTestId('join-dead') },
    { name: 'join, form', open: async (p) => { await p.goto('/login'); await p.goto(await inviteLink()); }, ready: (p) => p.getByTestId('send-code') },
    { name: 'join, code', open: async (p) => {
        await p.route('**/api/crawl/join', (r) => r.fulfill({ json: { signup_id: 'layout-signup', secret: 'layout-secret' } }));
        await p.getByTestId('name-input').fill('Alex Rider'); await p.getByTestId('email-input').fill('alex@example.com');
        await p.getByTestId('password-input').fill('layout-password'); await p.getByTestId('send-code').click();
      }, ready: (p) => p.getByTestId('code-input') },
    { name: 'join, stuck', open: async (p) => {
        await p.route('**/api/crawl/join/verify', (r) => r.fulfill({ status: 410, json: { message: 'That code expired. Start again.' } }));
        await p.getByTestId('code-input').fill('123456'); await p.getByTestId('verify').click();
      }, ready: (p) => p.getByTestId('start-again') },
    { name: 'join, maybe ready', open: async (p) => {
        await p.route('**/api/crawl/join/verify', (r) => r.fulfill({ status: 404, json: { message: 'nope' } }));
        await p.getByTestId('code-input').fill('123456'); await p.getByTestId('verify').click();
      }, ready: (p) => p.getByTestId('join-maybe-ready') }
  ]);
});

test('password recovery states', async ({ page }) => {
  await page.goto('/login');
  await page.route('**/api/collections/users/request-password-reset', r => r.fulfill({ status: 204 }));
  await page.route('**/api/collections/users/confirm-password-reset', r => r.fulfill({ status: 204 }));
  await sweep(page, [
    { name: 'reset email sent', open: async (p) => { await p.goto('/login/forgot'); await p.getByTestId('email-input').fill('alex@example.com'); await p.getByTestId('send-link').click(); }, ready: p => p.getByTestId('link-sent') },
    { name: 'password set', open: async (p) => { await p.goto('/reset-password#layout-token'); await p.getByTestId('password-input').fill('layout-password'); await p.getByTestId('set-password').click(); }, ready: p => p.getByTestId('password-set') }
  ]);
});

async function eventDay(page: Page, name: string, when = EVENT_DAY, startStation?: { id: string; name: string }) {
  await stubDepartures(page);
  await login(page, name, ADMIN);
  await clearRoutes();
  const ids = await seedLockedCrawl({ ownerName: name, eventDate: '2026-12-26', startTime: '12:00',
    departAt: '2026-12-26T20:34:00Z', arriveAt: '2026-12-26T20:49:00Z', extraVenueAtFirstStation: true, startStation });
  await page.clock.install({ time: when });
  return ids;
}

test('crew pages on the event day', async ({ page, browser }) => {
  const ids = await eventDay(page, 'E2E Sweep Owner');
  const context = await browser.newContext();
  const crew = await context.newPage();
  try {
    await stubDepartures(crew);
    await crew.clock.install({ time: EVENT_DAY });
    await login(crew, 'E2E Sweep Crew', CREW);
    await sweep(crew, [
      { name: 'live', open: (p) => p.goto('/live'), ready: (p) => p.getByTestId('departure-board') },
      { name: 'live, Tab sending a proof', open: async (p) => {
          // The upload never answers; the next state unroutes it so later Freight uploads are not held.
          await p.route('**/collections/media/records', async (r) => { if (r.request().method() === 'POST') await new Promise(() => {}); else await r.continue(); });
          await openTab(p); await tapDrink(p, 'beer');
        }, ready: (p) => p.getByTestId('tab-sending-beer') },
      { name: 'live, Tab open', open: async (p) => { await p.unroute('**/collections/media/records'); await openTab(p); }, ready: (p) => p.getByTestId('drink-beer') },
      // The first shot of the day is this crew member's Pathfinder: their phone celebrates it over the Tab.
      { name: 'live, Golden Spike celebration', open: async (p) => { await openTab(p); await tapDrink(p, 'shot'); }, ready: (p) => p.getByTestId('spike-celebration') },
      // Escape dismisses the card, so it counts as seen: one cut short by the next page load would come back over it.
      { name: 'live, stop sheet', open: async (p) => {
          await p.keyboard.press('Escape'); await expect(p.getByTestId('spike-celebration')).toHaveCount(0);
          await p.goto(`/live?stop=${ids.secondStopId}`);
        }, ready: (p) => p.getByTestId('sheet-name') },
      // Lightbox stacks over StopSheet: two native modals, only the top one is checked.
      { name: 'live, photo over the stop sheet', open: (p) => openSheetPhoto(p), ready: (p) => p.getByTestId('lightbox') },
      // Mid-crawl the train home has not arrived: the reel's page says when it starts.
      { name: 'closing time, not yet', open: (p) => p.goto('/live/closing'), ready: (p) => p.getByTestId('reel-not-yet') },
      { name: 'route', open: (p) => p.goto('/route'), ready: (p) => p.getByTestId('locked-on') },
      { name: 'route, Tab open', open: (p) => openTab(p), ready: (p) => p.getByTestId('drink-beer') },
      { name: 'crew board', open: (p) => p.goto('/crew'), ready: (p) => p.getByTestId('crew-row') },
      { name: 'notifications', open: (p) => p.goto('/notifications'), ready: (p) => p.getByRole('heading', { name: copy.bulletins }) },
      { name: 'account', open: (p) => p.goto('/account'), ready: (p) => p.getByTestId('account-save') }
      // The planner is closed on the event day: its pages are swept before the event day below.
    ]);
  } finally {
    await context.close();
  }
});

test('a muted rider on the event day', async ({ page }) => {
  await eventDay(page, 'E2E Sweep Muter');
  await login(page, 'E2E Sweep Muted', CREW);
  const id = (await sessionFor('E2E Sweep Muted')).record.id;
  await fetch(`${PB}/api/collections/users/records/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', Authorization: await superuserToken() }, body: JSON.stringify({ muted: true }) });
  await sweep(page, [
    { name: 'live, muted', open: (p) => p.goto('/live'), ready: (p) => p.getByTestId('muted-notice') }
  ]);
});

test('a route with a run home', async ({ page }) => {
  const ids = await eventDay(page, 'E2E Sweep Home', BEFORE_DAY, { id: 'AURORA', name: 'Aurora' });
  await sweep(page, [
    { name: 'route view, run home', open: (p) => p.goto(`/plan/${ids.itineraryId}`), ready: (p) => p.getByTestId('closing-leg') }
  ]);
});

test('a later day: Closing Time replays the sealed night', async ({ page }) => {
  const ids = await eventDay(page, 'E2E Sweep After', AFTER_DAY, { id: 'AURORA', name: 'Aurora' });
  const place = `place_${ids.firstStopId}.jpg`;
  await sealSnapshot({ itinerary: ids.itineraryId, eventDate: '2026-12-26', closedAt: (await closingLegOf(ids.itineraryId)).arrive_at, images: [place], slides: [
    { kind: 'title', title: 'A night with a rather long name for its title slide', date: '2026-12-26' },
    { kind: 'stop', stopId: ids.firstStopId, name: 'The Whistle Stop', station: 'La Grange Road', at: '2026-12-26T18:05:00.000Z', image: place },
    { kind: 'finale', holders: [], caboose: [], total: 0 }
  ] });
  await sweep(page, [
    { name: 'closing time, a later day', open: (p) => p.goto('/live/closing'), ready: (p) => p.getByTestId('reel-slide-title') }
  ]);
});

test('a draft with stops on both sides', async ({ page }) => {
  await stubDepartures(page);
  await login(page, 'E2E Sweep Sides', ADMIN);
  await clearRoutes();
  const { itineraryId } = await seedDraftRoute({ ownerName: 'E2E Sweep Sides', eventDate: '2026-12-26', startTime: '12:00', stops: [
    { name: 'Going Naperville', station_id: 'NAPERVILLE', station_name: 'Naperville', direction: 'out' },
    { name: 'Back One', station_id: 'NAPERVILLE', station_name: 'Naperville', direction: 'back' },
    { name: 'Back Two', station_id: 'NAPERVILLE', station_name: 'Naperville', direction: 'back', photo: true },
    { name: 'Back Three', station_id: 'NAPERVILLE', station_name: 'Naperville', direction: 'back' }
  ] });
  await sweep(page, [
    { name: 'draft editor, going side', open: (p) => p.goto(`/plan/${itineraryId}/edit`), ready: (p) => p.getByTestId('stop-row-0') },
    { name: 'draft editor, return side', open: async (p) => { await p.getByTestId('side-right').click(); await settledOn(p, 'right'); }, ready: (p) => p.getByTestId('stop-row-2') },
    { name: 'draft editor, a station with the flash', open: async (p) => { await p.goto(`/plan/${itineraryId}/edit`); await p.getByTestId('minutes-0').fill('300'); await p.getByTestId('minutes-0').press('Enter'); }, ready: (p) => p.getByTestId('flash') }
  ]);
});

test('Conductor pages', async ({ page }) => {
  const ids = await eventDay(page, 'E2E Sweep Conductor');
  await sweep(page, [
    { name: 'locked-route editor', open: (p) => p.goto(`/plan/${ids.itineraryId}/edit`), ready: (p) => p.getByTestId('save-plan') },
    { name: 'station picker', open: (p) => p.goto(`/plan/${ids.itineraryId}/add`), ready: (p) => p.getByTestId('station-select') },
    // The fixture has no nearby venues and the harness has no Places provider, so one is stubbed.
    { name: 'station picker, venue sheet', open: async (p) => {
        await p.route('**/api/places/nearby**', (r) => r.fulfill({ json: { station: { id: 'NAPERVILLE', name: 'NAPERVILLE', lat: 0, lon: 0 },
          venues: [{ source: 'osm', id: 'node/2', name: 'Naperville Wine Bar', kind: 'bar', lat: 41.7811, lon: -88.1467, distanceM: 91 }],
          fetchedAt: '2026-09-19T00:00:00.000Z' } }));
        await p.goto(`/plan/${ids.itineraryId}/add?station=NAPERVILLE&side=left`);
        await p.getByTestId('venue-node-2').click();
      }, ready: (p) => p.getByTestId('venue-sheet') },
    { name: 'crew access', open: async (p) => { await p.unroute('**/api/places/nearby**'); await p.goto('/crew/access'); }, ready: (p) => p.getByTestId('manifest-person') },
    { name: 'manifest edit window', open: async (p) => { await p.goto('/crew/access'); await p.getByTestId('edit-person').first().click(); }, ready: (p) => p.getByTestId('person-window') },
    { name: 'notifications, Conductor', open: (p) => p.goto('/notifications'), ready: (p) => p.getByTestId('action-bulletin') },
    { name: 'notifications, Bulletin composer', open: (p) => p.getByTestId('action-bulletin').click(), ready: (p) => p.getByTestId('bulletin-sheet') },
    // No station list on the way back: the new stop is held for a retry.
    { name: 'locked-route editor, stop held', open: async (p) => {
        await p.goto(`/plan/${ids.itineraryId}/add?station=NAPERVILLE&side=left`);
        await p.getByTestId('manual-name').fill('Held For Retry');
        await p.route('**/api/metra/stations**', (r) => r.fulfill({ status: 503, body: '{}' }));
        await p.getByTestId('manual-add').click();
      }, ready: (p) => p.getByTestId('add-failed') }
  ]);
});

test('Live before the event day', async ({ page }) => {
  const ids = await eventDay(page, 'E2E Sweep Before', BEFORE_DAY);
  await sweep(page, [
    { name: 'live, see you', open: (p) => p.goto('/live'), ready: (p) => p.getByTestId('see-you') },
    // The tab bar's other screens carry it off the event day too.
    { name: 'route, off the event day', open: (p) => p.goto('/route'), ready: (p) => p.getByTestId('tab-bar') },
    { name: 'crew board, off the event day', open: (p) => p.goto('/crew'), ready: (p) => p.getByTestId('tab-bar') },
    // The planner, closed on the event day.
    // The form renders before the rows arrive. Wait for the seeded link so the sweep sees its flip animation.
    { name: 'plan list', open: (p) => p.goto('/plan'), ready: (p) => p.getByTestId(`route-link-${ids.itineraryId}`) },
    { name: 'route view', open: (p) => p.goto(`/plan/${ids.itineraryId}`), ready: (p) => p.getByText('The Whistle Stop') },
    { name: 'stop page', open: (p) => p.goto(`/plan/${ids.itineraryId}/stops/${ids.firstStopId}`), ready: (p) => p.getByTestId('notes') },
    { name: 'draft editor', open: async (p) => {
        await p.goto('/plan');
        await p.getByTestId('draft-title').fill(`Sweep Draft ${Date.now()}`);
        await p.getByTestId('create-draft').click();
        await expect(p).toHaveURL(/\/plan\/[a-z0-9]{15}\/edit$/);
      }, ready: (p) => p.getByTestId('route-title') }
  ]);
});

test('Live after the event day', async ({ page }) => {
  await eventDay(page, 'E2E Sweep After', AFTER_DAY);
  await sweep(page, [
    { name: 'live, that was', open: (p) => p.goto('/live'), ready: (p) => p.getByTestId('see-you') }
  ]);
});
