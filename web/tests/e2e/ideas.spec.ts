import { expect, test, type Page } from '@playwright/test';
import { login, sessionFor } from './helpers';
import { catalogue } from '../../src/routes/ideas/catalogue';
import { ideaStations } from '../../src/lib/labels';

async function ticket(page: Page) {
  await page.getByTestId('menu').click();
  await page.getByTestId('menu-account').click();
  const sheet = page.getByRole('dialog', { name: 'Your ticket' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: /anonymous/i })).toHaveCount(0);
}

async function nameGuest(page: Page, name = 'Pat') {
  await page.getByLabel('Display name').fill(name);
  await page.getByTestId('confirm-name').click();
}

test.beforeEach(async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', r => r.abort());
  await page.route(/https:\/\/[^/]*(localdatacdn.com|wanderlogstatic.com|giordanos.com)\//, r => r.abort());
});

test('boarding instructions combine trip hours and keep Cheers opposite the close button', async ({ page }) => {
  await page.goto('/ideas');
  await expect(page.getByText(/Tap a heart/i)).toHaveCount(0);
  await expect(page.getByText(/no sign-in needed/i)).toHaveCount(0);
  const rules = page.getByRole('region', { name: /proposed trip rules/i });
  await expect(rules.getByText('These rules are a draft.')).toBeInViewport();
  await expect(rules).toContainText('what to keep, change, or add');
  await expect(page.getByRole('link', { name: 'Station maps' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Copy link' })).toHaveCount(0);
  await expect(page.getByText(/Tap a pin|More yellow|Pan with two/i)).toHaveCount(0);
  await expect(page.locator('#maps')).not.toContainText(/Suggested places only|Walks are estimates|OSRM|Fix the map|Choose a place below/);
  const cards = rules.getByRole('article');
  await expect(cards).toHaveCount(6);
  await expect(cards.first()).toHaveAttribute('id', 'idea-trip-hours');
  await expect(cards.first().locator('strong')).toHaveText(['10 AM', '9 PM']);
  await expect(cards.nth(1)).toHaveAttribute('id', 'idea-meetup');
  await expect(cards.nth(1).locator('strong')).toHaveText(['Aurora station', 'breakfast nearby']);
  await expect(page.getByRole('heading', { name: /Boarding Instructions/i })).toBeVisible();
  await expect(rules).not.toContainText(/Thou shalt|Commandments/);
  await expect(rules.getByText('6', { exact: true })).toBeVisible();
  await expect(rules).not.toContainText('**');
  for (const card of await cards.all()) await expect(card.locator('strong').first()).toBeVisible();
  await expect(cards.first().locator('strong').first()).toBeInViewport();
  await expect(cards.nth(2)).toHaveAttribute('id', 'idea-venue-picks');
  await expect(cards.nth(2).locator('strong')).toHaveText(['10 minutes', '4.0 stars or higher']);
  await expect(rules.getByTestId('idea-dinner').locator('strong')).toContainText('5 and 7 PM');
  await expect(rules.getByTestId('idea-stations').locator('strong')).toContainText('at least 5 stations');
  await expect(rules.getByTestId('idea-dinner-30')).toHaveCount(0);
  await expect(rules.getByTestId('idea-seating')).toHaveCount(0);
  await expect(rules.getByTestId('idea-aurora-9')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Jump to a section' })).toHaveCount(0);
  await expect(rules).not.toContainText(/All aboard|Chicago layover|Request a stop/i);
  await expect(cards.last()).toHaveAttribute('id', 'idea-important-stops');
  await expect(cards.last()).toContainText('Important stops');
  await expect(cards.last().locator('strong')).toHaveText(['Macy’s windows', 'Skydeck Chicago', 'Two Brothers Roundhouse', 'deep-dish pizza at Giordano’s']);
  await expect(cards.last()).toContainText('somewhere else');
  const walk = page.getByTestId('idea-venue-picks');
  await expect(walk.getByRole('button', { name: /Cheers/ })).toBeInViewport({ ratio: 1 });
  const before = await walk.boundingBox();
  const trigger = walk.getByRole('button', { name: /Comment/ });
  await trigger.click();
  const sheet = page.getByRole('dialog', { name: 'Venue picks' });
  await expect(sheet.getByText('10 minutes', { exact: true })).toBeInViewport();
  await expect(sheet.getByRole('textbox')).toBeInViewport();
  expect((await walk.boundingBox())!.height).toEqual(before!.height);
  const edge = sheet.getByTestId('sheet-cheers');
  await expect(edge).toContainText('🍻');
  await edge.click();
  await nameGuest(page);
  await expect(edge).toHaveAttribute('aria-pressed', 'true');
  const close = sheet.getByRole('button', { name: 'Close' });
  expect((await edge.boundingBox())!.y).toBeCloseTo((await close.boundingBox())!.y, 0);
  expect((await close.boundingBox())!.x - (await edge.boundingBox())!.x).toBeGreaterThan(240);
  await walk.getByRole('textbox').fill('Shorter, please.');
  await walk.getByRole('button', { name: /Close/ }).click();
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(walk.getByTestId('like-venue-picks')).toHaveAttribute('aria-pressed', 'true');
  await walk.getByRole('button', { name: /Comment/ }).click();
  await expect(walk.getByRole('textbox')).toHaveValue('Shorter, please.');
});

test('venue picks and important stops have separate votes and discussions', async ({ page }) => {
  await page.goto('/ideas#rules');
  const rating = page.getByTestId('idea-venue-picks');
  const outing = page.getByTestId('idea-important-stops');
  await rating.getByRole('button', { name: /Cheers/ }).click();
  await nameGuest(page);
  await expect(rating.getByRole('button', { name: /Undo Cheers/ })).toBeVisible();
  await expect(outing.getByRole('button', { name: /^Cheers/ })).toHaveAttribute('aria-pressed', 'false');
  await outing.getByText('Skydeck Chicago', { exact: true }).click();
  await outing.getByRole('textbox').fill('Group photo at the Bean!');
  await outing.getByRole('button', { name: 'Send' }).click();
  await expect(outing.getByText('Group photo at the Bean!')).toBeVisible();
  await page.keyboard.press('Escape');
  await rating.getByRole('button', { name: /Comment/ }).click();
  await expect(rating.getByRole('feed')).toBeEmpty();
  await expect(rating.getByText(/Be the first|Refresh comments/)).toHaveCount(0);
});

test('a family member can vote, discuss one paragraph or venue, and come back without signing in', async ({ page }) => {
  await page.goto('/ideas');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText(/public.*personal information/i)).toBeVisible();
  const walk = page.getByTestId('idea-venue-picks');
  const like = walk.getByRole('button', { name: /Cheers/ });
  await expect(like).toContainText('🍻');
  for (const action of [like, walk.getByRole('button', { name: /^Comment/ })]) {
    const icon = (await action.locator('.mark > :first-child').boundingBox())!;
    const badge = (await action.locator('[data-count]').boundingBox())!;
    expect(badge.x).toBeGreaterThan(icon.x + icon.width / 2);
    expect(badge.y).toBeLessThan(icon.y);
    expect(badge.height).toBeLessThan(icon.height);
  }
  await expect(like).toBeEnabled();
  const oldCount = Number(await like.locator('[data-count]').textContent());
  await like.click();
  await expect(like).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await expect(like).toHaveAttribute('aria-pressed', 'false');
  await like.click();
  await nameGuest(page, 'Pip');
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  await expect(like.locator('[data-count]')).toHaveText(String(oldCount + 1));
  await walk.getByText('10 minutes', { exact: true }).click();
  await expect(walk.locator('input[type=file]')).toHaveCount(0);
  await walk.getByRole('textbox').fill('<b>Short walks!</b>');
  await walk.getByRole('button', { name: 'Send' }).click();
  await expect(walk.getByText('<b>Short walks!</b>')).toBeVisible();
  await page.reload();
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  await like.click();
  await expect(like).toHaveAttribute('aria-pressed', 'false');
  await walk.getByRole('button', { name: /Comment/ }).click();
  await expect(walk.getByText('Pip', { exact: true })).toBeVisible();
  await expect(walk.locator('article.mine')).toHaveCount(1);
  const bubble = walk.getByRole('article').filter({ hasText: 'Short walks!' });
  await expect(bubble.getByRole('img', { name: 'Signed-in account' })).toHaveCount(0);
  await expect(bubble.getByRole('button')).toHaveCount(0);
  await expect(bubble.locator('time')).toHaveText(/^\d{1,2}:\d{2} [AP]M$/);
  await expect(walk.getByTestId('chat-date')).toHaveCount(1);
  await bubble.press('Enter');
  const picker = bubble.getByTestId('chat-menu');
  await expect(picker.getByRole('button')).toHaveCount(7);
  await expect(picker).not.toContainText('+');
  await picker.getByRole('button', { name: 'Laugh' }).click();
  await expect(bubble.getByTestId('chat-cheers')).toContainText('😂');
  await bubble.click({ button: 'right' });
  await picker.getByRole('button', { name: 'Cheers' }).click();
  await expect(bubble.getByTestId('chat-cheers')).toContainText('🍻');
  await expect(bubble.getByTestId('chat-cheers')).not.toContainText('😂');
  await bubble.press('Enter');
  await picker.getByRole('button', { name: 'Cheers' }).click();
  await expect(bubble.getByTestId('chat-cheers')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await ticket(page);
  await page.getByLabel('Display name').fill('   ');
  await expect(page.getByTestId('confirm-name')).toBeDisabled();
  await nameGuest(page, 'Pippa');
  await page.locator('#maps').evaluate(el => el.scrollIntoView());
  await page.getByLabel('Choose a station').selectOption('Downers Grove Main Street');
  await page.getByTestId('venue-giordanos').click();
  const pizza = page.getByTestId('idea-giordanos');
  await expect(pizza.getByLabel('Display name')).toHaveCount(0);
  await expect(pizza.getByRole('button', { name: /Cheers|Hide comments/ })).toHaveCount(0);
  await expect(pizza.getByText('<b>Short walks!</b>')).toHaveCount(0);
  await pizza.getByRole('textbox').fill('Deep dish!');
  await pizza.getByRole('button', { name: 'Send' }).click();
  await expect(pizza.getByText('Pippa', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/ideas$/);
});

test('members preview their public name and can retry a throttled comment without losing it', async ({ page }) => {
  await login(page, 'Family Tester', 'crew-test-password');
  await page.goto('/ideas');
  const topic = page.getByTestId('idea-dinner');
  await topic.getByRole('button', { name: /Comment/ }).click();
  await expect(page.getByTestId('ideas-identity')).toHaveCount(0);
  await expect(topic.locator('input[type=file]')).toHaveCount(2);
  await page.route('**/api/crawl/ideas/comment', r => r.fulfill({ status: 429, json: {} }), { times: 1 });
  await topic.getByRole('textbox').fill('Dinner at six.');
  const send = topic.getByRole('button', { name: 'Send' });
  await send.click();
  await expect(topic.getByRole('alert')).toContainText(/minute/i);
  await expect(topic.getByRole('textbox')).toHaveValue('Dinner at six.');
  await send.click();
  await expect(topic.getByText('Dinner at six.')).toBeVisible();
  await expect(topic.getByText('Family Tester', { exact: true })).toBeVisible();
  await expect(topic.getByRole('img', { name: 'Signed-in account' })).toBeVisible();
  await expect(topic.locator('strong', { hasText: 'Family Tester' })).toHaveCount(0);
});

test('a direct station map link and a suggestion open the right discussion', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 560 });
  await page.goto('/ideas#maps');
  await page.getByLabel('Choose a station').selectOption('Downers Grove Main Street');
  await page.getByTestId('venue-giordanos').click();
  const pizza = page.getByTestId('idea-giordanos');
  await expect(pizza.getByRole('textbox')).toBeInViewport({ ratio: 0.9 });
  await expect(pizza.getByRole('button', { name: 'Send' })).toBeInViewport();
  await expect(page.getByTestId('idea-venue-picks').getByRole('textbox')).toHaveCount(0);
});

test('a reader sees other people’s comments and the updated count when opening a topic', async ({ page, request }) => {
  await page.goto('/ideas');
  const topic = page.getByTestId('idea-stations');
  await expect(topic.getByRole('button', { name: /Cheers/ })).toBeEnabled();
  const res = await request.post(process.env.PB_URL + '/api/crawl/ideas/comment', {
    data: { guest: crypto.randomUUID(), topic: 'stations', body: 'Let’s try five stops.' }
  });
  expect(res.ok()).toBe(true);
  const comments = topic.getByRole('button', { name: /Comment/ });
  await comments.click();
  const message = topic.getByText('Let’s try five stops.');
  await expect(message).toBeVisible();
  await message.click({ button: 'right' });
  await page.getByTestId('chat-menu').getByRole('button', { name: 'Heart' }).click();
  await expect(page.getByTestId('confirm-name')).toHaveText('Save and react');
  await nameGuest(page);
  await expect(topic.getByTestId('chat-cheers')).toContainText('❤️');
  await page.keyboard.press('Escape');
  await expect(comments.locator('[data-count]')).toHaveText('1');
});

test('the horizontal line and explicit filters show every matching suggestion at the selected station', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await page.route('https://tile.openstreetmap.org/**', r => r.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'
  }));
  await page.goto('/ideas#maps');
  const maps = page.getByRole('region', { name: 'Station maps' });
  const station = maps.getByLabel('Choose a station');
  const track = maps.getByRole('slider', { name: 'Stations along the line' });
  const filters = maps.getByRole('group', { name: 'Map filters' });
  const walk = filters.getByLabel('Max walk');
  const rating = filters.getByLabel('Rating');
  await expect(walk).toHaveValue('15');
  await expect(rating).toHaveValue('4');
  await expect(filters.getByRole('checkbox', { checked: true })).toHaveCount(3);
  await expect(filters.getByRole('button', { name: 'Reset' })).toHaveCount(0);
  const controls = await filters.locator('select, input').evaluateAll(els => els.map(e => e.getBoundingClientRect()));
  expect(controls).toHaveLength(5);
  for (const rect of controls) {
    expect(rect.top + rect.height / 2).toBeCloseTo(controls[0].top + controls[0].height / 2, 0);
    expect(rect.left).toBeGreaterThanOrEqual(10);
    expect(rect.right).toBeLessThanOrEqual(310);
  }
  await expect(station).toHaveValue('Aurora');
  await expect(track.getByTitle(/Aurora/)).toHaveAttribute('aria-current', 'true');
  const dots = track.getByTestId('station-dot');
  await expect(dots).toHaveCount(Object.keys(ideaStations).length);
  await expect(dots.first()).toHaveText('Aurora');
  await expect(dots.last()).toHaveText('Chicago');
  await expect(maps.getByRole('button', { name: /Next station|Previous station/ })).toHaveCount(0);
  await expect(maps.getByText(/suggestions at/)).toHaveCount(0);
  await expect(dots.first()).toBeInViewport({ ratio: 1 });
  await expect(dots.last()).toBeInViewport({ ratio: 1 });
  await dots.last().click();
  await expect(station).toHaveValue('Chicago Union Station');
  await expect(dots.last()).toHaveAttribute('aria-current', 'true');
  await expect(dots.first()).toBeInViewport({ ratio: 1 });
  await track.press('Home');
  await expect(station).toHaveValue('Aurora');
  await track.press('ArrowRight');
  await expect(station).toHaveValue('Route 59');
  await track.getByText('Aurora', { exact: true }).click();
  await expect(station).toHaveValue('Aurora');
  await walk.selectOption('30');
  await rating.selectOption('0');
  for (const name of Object.keys(ideaStations)) {
    await station.selectOption(name);
    const count = catalogue.get(name)!.length;
    const markers = maps.getByRole('button', { name: /^(Pin |Zoom in on )/ });
    await expect.poll(() => markers.evaluateAll(nodes =>
      nodes.reduce((total, node) => total + Number(node.getAttribute('data-size') ?? 1), 0))).toBe(count);
    await expect(maps.locator('[data-testid^="venue-"]')).toHaveCount(count);
    const area = (await maps.getByTestId('street-map').boundingBox())!;
    const bar = (await filters.boundingBox())!;
    expect(bar.y).toBe(area.y);
    expect(bar.width).toBe(area.width);
    const highest = await markers.evaluateAll(
      pins => Math.min(...pins.map(pin => pin.getBoundingClientRect().top)));
    expect(highest).toBeGreaterThan(bar.y + bar.height);
  }
  await station.selectOption('Aurora');
  await expect(maps.getByTestId('venue-roundhouse')).toBeVisible();
  await track.getByTitle(/Naperville/).click();
  await expect(station).toHaveValue('Naperville');
  await expect(maps.getByTestId('station-name')).toHaveText('Naperville');
  await expect(track.getByTitle(/Naperville/)).toBeInViewport();
  await dots.first().click();
  await track.getByTitle(/Lisle/).click();
  await expect(station).toHaveValue('Lisle');
  await expect(maps.getByTestId('venue-whiskey')).toBeVisible();
  await walk.selectOption('5');
  await expect(maps.getByTestId('venue-whiskey')).toBeHidden();
  await station.selectOption('Downers Grove Main Street');
  await expect(maps.getByTestId('venue-giordanos')).toBeVisible();
  await expect(maps.getByTestId('venue-orange')).toBeVisible();
  await rating.selectOption('4.5');
  await expect(maps.getByTestId('venue-giordanos')).toBeHidden();
  await expect(maps.getByTestId('venue-orange')).toBeVisible();
  await maps.getByRole('checkbox', { name: 'Bars' }).uncheck();
  await maps.getByRole('checkbox', { name: 'Restaurants' }).uncheck();
  await expect(maps.getByTestId('venue-orange')).toBeHidden();
  await expect(maps.getByTestId('venue-tivoli')).toBeVisible();
  const cheers = maps.getByTestId('like-tivoli');
  await expect(cheers).toContainText('🍻');
  await cheers.click();
  await nameGuest(page);
  await expect(cheers).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await maps.getByTestId('venue-tivoli').click();
  const modal = page.getByRole('dialog');
  await expect(modal).toContainText('Tivoli Theatre');
  await expect(modal.getByText('Activity', { exact: true })).toHaveCount(0);
  const close = modal.getByRole('button', { name: 'Close details' });
  await expect(close.locator('svg')).toBeVisible();
  await expect.poll(async () => {
    const x = (await close.boundingBox())!;
    return Math.abs(x.y + x.height / 2 - (await modal.boundingBox())!.y);
  }).toBeLessThan(3);
  const borderCheers = modal.getByRole('button', { name: /^Undo Cheers/ });
  await expect(borderCheers).toHaveAttribute('aria-pressed', 'true');
  await expect(modal.getByRole('textbox')).toBeVisible();
  // Measure both controls in one animation frame while the sheet slides in.
  expect(await modal.evaluate(el => {
    const top = (testid: string) => el.querySelector('[data-testid="' + testid + '"]')!.getBoundingClientRect().top;
    return top('sheet-cheers') - top('ideas-sheet-close');
  })).toBeCloseTo(0, 0);
  expect((await close.boundingBox())!.x - (await borderCheers.boundingBox())!.x).toBeGreaterThan(240);
  await borderCheers.click();
  await expect(cheers).toHaveAttribute('aria-pressed', 'false');
  await modal.getByRole('button', { name: 'Close details' }).click();
  await maps.getByRole('checkbox', { name: 'Activities' }).uncheck();
  await expect(maps.getByText(/No places match/)).toBeVisible();
  await expect(maps.getByText(/Reset/)).toHaveCount(0);
  for (const box of await filters.getByRole('checkbox').all()) await box.check();
  await walk.selectOption('15');
  await rating.selectOption('4');
  await expect(filters.getByRole('checkbox', { checked: true })).toHaveCount(3);
  await expect(walk).toHaveValue('15');
  await expect(rating).toHaveValue('4');
  await expect(track.getByTitle(/Downers Grove/)).toHaveAttribute('aria-current', 'true');
  await expect(station.locator('option')).toHaveCount(Object.keys(ideaStations).length);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('opening a slow venue discussion cannot undo a new vote', async ({ page }) => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => release = resolve);
  await page.route('**/api/crawl/ideas/thread', async route => {
    await wait;
    await route.fulfill({ json: { totals: [], comments: [], next: '' } });
  });
  await page.goto('/ideas#maps');
  await page.getByTestId('venue-roundhouse').click();
  const cheers = page.getByTestId('sheet-cheers');
  await expect(cheers).toContainText('🍻');
  await cheers.click();
  await nameGuest(page);
  await expect(cheers).toHaveAttribute('aria-pressed', 'true');
  release();
  await expect(page.getByRole('feed')).toBeAttached();
  await expect(cheers).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('like-roundhouse')).toHaveAttribute('aria-pressed', 'true');
});

test('pins and compact rows open the same details and preserve votes, drafts, and map position', async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', r => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }));
  await page.goto('/ideas#maps');
  const maps = page.getByRole('region', { name: 'Station maps' });
  await maps.getByLabel('Choose a station').selectOption('Downers Grove Main Street');
  const pin = maps.getByRole('button', { name: /Pin .*Orange & Brew/ });
  const modal = page.getByRole('dialog');
  await expect(page.getByTestId('idea-orange')).toHaveCount(0);
  await pin.click();
  await expect(modal).toContainText('Orange & Brew');
  await modal.getByRole('textbox').fill('Who likes a taproom?');
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  await expect(pin).toBeFocused();
  await maps.getByTestId('venue-giordanos').click();
  await expect(modal.getByRole('textbox')).toHaveValue('');
  await page.keyboard.press('Escape');
  await maps.getByTestId('venue-orange').click();
  await expect(modal.getByRole('textbox')).toHaveValue('Who likes a taproom?');
  await expect(page.locator('main')).not.toContainText(/\b\d+ m\b|straight.line/i);
});

test('a missing street map still leaves venue buttons usable', async ({ page }) => {
  await page.goto('/ideas#maps');
  await expect(page.getByText(/Street map unavailable/)).toBeVisible();
  const filters = page.getByRole('group', { name: 'Map filters' });
  await filters.getByRole('checkbox', { name: 'Bars' }).uncheck();
  await expect(page.getByTestId('venue-roundhouse')).toBeHidden();
  await filters.getByRole('checkbox', { name: 'Bars' }).check();
  await page.getByTestId('venue-roundhouse').click();
  await expect(page.getByRole('dialog')).toContainText('Two Brothers Roundhouse');
});

test('filters leave every station selectable even with no local matches', async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', r => r.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'
  }));
  await page.goto('/ideas#maps');
  const maps = page.getByRole('region', { name: 'Station maps' });
  const station = maps.getByLabel('Choose a station');
  const track = maps.getByRole('slider', { name: 'Stations along the line' });
  await station.selectOption('Lisle');
  await maps.getByLabel('Max walk').selectOption('1');
  await maps.getByRole('checkbox', { name: 'Bars' }).uncheck();
  await maps.getByRole('checkbox', { name: 'Restaurants' }).uncheck();
  await expect(station).toHaveValue('Lisle');
  await expect(station.locator('option')).toHaveText(Object.keys(ideaStations));
  await expect(track.getByTestId('station-dot')).toHaveCount(Object.keys(ideaStations).length);
  await expect(track).toHaveAttribute('aria-valuetext', 'Lisle, 0 places');
  await expect(maps.getByText(/No places match/)).toBeVisible();
  await expect(maps.getByRole('img', { name: 'Station' })).toBeVisible();
  await expect(maps.getByRole('button', { name: /^Pin / })).toHaveCount(0);
  await expect(maps.locator('[data-testid^="venue-"]')).toHaveCount(0);
  await track.getByTitle(/Belmont/).click();
  await expect(station).toHaveValue('Belmont');
  await maps.getByLabel('Rating').selectOption('4.5');
  await maps.getByLabel('Max walk').selectOption('1');
  await expect(station).toHaveValue('Belmont');
  await maps.getByLabel('Max walk').selectOption('15');
  await maps.getByRole('checkbox', { name: 'Bars' }).check();
  await expect(station).toHaveValue('Belmont');
  await expect(maps.getByTestId('venue-blume')).toBeVisible();
  await expect(maps.getByText(/No places match/)).toHaveCount(0);
});

test('venue photos load only in the dialog and a failed photo leaves details usable', async ({ page }) => {
  let photos = 0;
  await page.route('https://*.localdatacdn.com/**', r => {
    photos++;
    return photos === 1 ? r.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"/>' }) : r.abort();
  });
  await page.goto('/ideas#maps');
  const modal = page.getByRole('dialog');
  await expect(page.getByTestId('venue-roundhouse')).toBeVisible();
  expect(photos).toBe(0);
  await page.getByTestId('venue-roundhouse').click();
  const image = modal.getByRole('img', { name: /Two Brothers Roundhouse/ });
  await expect(image).toBeVisible();
  await expect(image).toHaveJSProperty('naturalWidth', 800);
  await expect(modal.getByText(/Loading photo/)).toHaveCount(0);
  await expect(modal.getByRole('link', { name: /Restaurantji/ })).toHaveAttribute('href', /restaurantji.com/);
  await page.keyboard.press('Escape');
  await page.getByLabel('Choose a station').selectOption('Downers Grove Main Street');
  await page.getByTestId('venue-orange').click();
  await expect.poll(() => photos).toBe(2);
  await expect(modal.locator('img')).toHaveCount(0);
  await expect(modal.getByRole('link', { name: /View photos/ })).toBeVisible();
  await expect(modal.getByRole('textbox')).toBeEnabled();
});

test('the street map pans and zooms without changing station or opening a venue', async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', r => r.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'
  }));
  await page.goto('/ideas#maps');
  const map = page.getByTestId('street-map');
  const train = map.getByRole('img', { name: 'Station' });
  const pin = map.getByRole('button', { name: /Pin .*Two Brothers Roundhouse.*4.4/ });
  await expect(pin).toBeVisible();
  await expect(pin).toHaveCSS('background-image', /conic-gradient/);
  const before = (await train.boundingBox())!;
  const frame = (await map.boundingBox())!;
  await page.mouse.move(frame.x + 55, frame.y + 105);
  await page.mouse.down();
  await page.mouse.move(frame.x + 85, frame.y + 85, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await train.boundingBox())!.x).toBeCloseTo(before.x + 30, 0);
  expect((await train.boundingBox())!.y).toBeCloseTo(before.y - 20, 0);
  const level = async () => Number(new URL((await map.locator('img').first().getAttribute('src'))!).pathname.split('/')[1]);
  const initial = await level();
  await map.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect.poll(level).toBe(initial + 1);
  await map.getByRole('button', { name: 'Zoom out' }).click();
  await expect.poll(level).toBe(initial);
  await page.getByLabel('Rating').selectOption('4.5');
  await expect(pin).toHaveCount(0);
  await expect(page.getByLabel('Choose a station')).toHaveValue('Aurora');
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('pinch zoom works even when a street tile fails', async ({ page }) => {
  let requests = 0;
  await page.route('https://tile.openstreetmap.org/**', r => ++requests === 1 ? r.abort() : r.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'
  }));
  await page.goto('/ideas#maps');
  const map = page.getByTestId('street-map');
  await expect(map.locator('img:not([hidden])').first()).toHaveJSProperty('naturalWidth', 256);
  const level = async () => Number(new URL((await map.locator('img').first().getAttribute('src'))!).pathname.split('/')[1]);
  const initial = await level();
  const frame = (await map.boundingBox())!;
  const client = await page.context().newCDPSession(page);
  const fingers = (spread: number) => [-1, 1].map((side, id) =>
    ({ x: frame.x + frame.width / 2 + side * spread, y: frame.y + frame.height / 2, id }));
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(40) });
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(80) });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(level).toBe(initial + 1);
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('identity supports a nickname, account sign-in here, public photos and switching back to the account', async ({ page }) => {
  const { record } = await sessionFor('Gui Ribeiro');
  await page.goto('/ideas');
  const dialog = page.getByRole('dialog');
  await ticket(page);
  await dialog.getByLabel('Display name').fill('Gui Ribeiro');
  await dialog.getByRole('button', { name: 'Use this name' }).click();
  await page.getByTestId('menu').click();
  await expect(page.getByTestId('menu-account')).toContainText('GR');
  await page.getByTestId('menu-login').click();
  await dialog.getByLabel('Email address').fill(String(record.email));
  await dialog.locator('input[type=password]').fill('seed-test-password-1');
  await dialog.getByRole('button', { name: 'Sign in' }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/ideas$/);
  const topic = page.getByTestId('idea-meetup');
  await topic.getByRole('button', { name: /Comment/ }).click();
  await topic.getByTestId('photo-meetup').setInputFiles('tests/fixtures/proof.jpg');
  await expect(topic.locator('img')).toBeVisible();
  await expect.poll(() => topic.locator('img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(topic.getByText('Gui Ribeiro', { exact: true })).toBeVisible();
  await expect(topic.getByRole('img', { name: 'Signed-in account' })).toBeVisible();
  await expect(topic.locator('strong', { hasText: 'Gui Ribeiro' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await ticket(page);
  await dialog.getByLabel('Display name').fill('Gui');
  await dialog.getByRole('button', { name: 'Use this name' }).click();
  await topic.getByRole('button', { name: /Comment/ }).click();
  await expect(topic.locator('input[type=file]')).toHaveCount(0);
  await topic.getByRole('textbox').fill('A nickname reply');
  await topic.getByRole('button', { name: 'Send' }).click();
  await expect(topic.getByRole('article').filter({ hasText: 'A nickname reply' })).toContainText('Gui');
  await page.reload();
  await ticket(page);
  await dialog.getByRole('button', { name: /Use account/ }).click();
  await page.getByTestId('menu').click();
  await expect(page.getByTestId('menu-account')).toContainText('GR');
  await page.getByTestId('logout').click();
  await page.getByTestId('menu').click();
  await expect(page.getByTestId('menu-login')).toBeVisible();
});

test('chat dates split at Chicago midnight, including between older messages', async ({ page }) => {
  await page.route('**/api/crawl/ideas/thread', route => route.fulfill({ json: {
    comments: ['06:02', '06:01', '05:59'].map((hm, i) => ({ id: String(i), body: 'Line ' + i, name: 'Jo',
      created: '2026-12-26T' + hm + ':00Z', counts: {} })), next: '', totals: []
  } }));
  await page.goto('/ideas');
  await page.getByTestId('idea-venue-picks').getByRole('button', { name: /Comment/ }).click();
  await expect(page.getByTestId('chat-date')).toHaveText(['Sat, Dec 26', 'Fri, Dec 25']);
  await expect(page.getByRole('feed').locator('article time')).toHaveText(['12:02 AM', '12:01 AM', '11:59 PM']);
});

test('drag the dot to preview a station and release to change maps', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await page.goto('/ideas#maps');
  const dots = page.getByRole('slider', { name: 'Stations along the line' }).getByTestId('station-dot');
  const label = page.getByTestId('station-name');
  const start = (await dots.first().boundingBox())!;
  const end = (await dots.nth(5).boundingBox())!;
  const client = await page.context().newCDPSession(page);
  const touch = (x: number) => [{ x, y: start.y + start.height / 2, id: 1 }];
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touch(start.x + start.width / 2) });
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touch(end.x + end.width / 2) });
  await expect(label).toHaveText('Downers Grove Main Street');
  await expect(page.getByTestId('venue-roundhouse')).toBeAttached();
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByTestId('venue-giordanos')).toBeVisible();
  await expect(page.getByLabel('Choose a station')).toHaveValue('Downers Grove Main Street');
  const name = (await label.boundingBox())!;
  expect(name.y + name.height).toBeLessThanOrEqual(end.y + end.height / 2);
  expect(name.x).toBeGreaterThanOrEqual(0);
  expect(name.x + name.width).toBeLessThanOrEqual(320);
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2);
  await page.mouse.down();
  await page.mouse.move(318, end.y + end.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByLabel('Choose a station')).toHaveValue('Chicago Union Station');
});

test('a fast swipe across the last rule stops at the map before scrolling the venue list', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await page.goto('/ideas');
  const section = page.getByRole('region', { name: 'Station maps' });
  const top = (await page.getByRole('banner').boundingBox())!.height;
  await section.evaluate((el, top) => window.scrollBy(0, el.getBoundingClientRect().top - top - 320), top);
  const client = await page.context().newCDPSession(page);
  const touch = (y: number) => [{ x: 151, y, id: 1 }];
  const settled = page.evaluate(() => new Promise<void>(resolve => {
    document.addEventListener('scrollend', () => resolve(), { once: true });
  }));
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touch(540) });
  for (let y = 475; y >= 150; y -= 65) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touch(y) });
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await settled;
  await expect.poll(async () => Math.abs((await section.boundingBox())!.y - top)).toBeLessThan(2);
});

test('the station header sticks, one finger scrolls the page and two move the map', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 620 });
  await page.route('https://tile.openstreetmap.org/**', r => r.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'
  }));
  await page.goto('/ideas');
  const section = page.getByRole('region', { name: 'Station maps' });
  const bar = page.getByRole('banner');
  await expect(bar).toBeVisible();
  // End a scroll just short of the boundary: the map should settle under the app bar.
  const top = (await bar.boundingBox())!.height;
  await section.evaluate((el, top) => window.scrollBy(0, el.getBoundingClientRect().top - top - 45), top);
  await expect.poll(async () => Math.abs((await section.boundingBox())!.y - top)).toBeLessThan(2);
  const map = page.getByTestId('street-map');
  const train = map.getByRole('img', { name: 'Station' });
  const heading = page.getByRole('heading', { name: 'Station maps' });
  await expect(train).toBeInViewport();
  const y = (await heading.boundingBox())!.y;
  const box = (await map.boundingBox())!;
  const before = (await train.boundingBox())!;
  const client = await page.context().newCDPSession(page);
  const fingers = (n: number, dx: number, dy: number) => Array.from({ length: n }, (_, id) =>
    ({ x: box.x + 100 + 70 * id + dx, y: box.y + 230 + dy, id }));
  async function drag(n: number, dx: number, dy: number) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(n, 0, 0) });
    for (let i = 1; i <= 6; i++) await client.send('Input.dispatchTouchEvent', {
      type: 'touchMove', touchPoints: fingers(n, dx * i / 6, dy * i / 6)
    });
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await drag(2, 35, -30);
  await expect.poll(async () => (await train.boundingBox())!.x).toBeCloseTo(before.x + 35, 0);
  expect((await train.boundingBox())!.y).toBeCloseTo(before.y - 30, 0);
  // A mouse click during a simulated touch fling does not stop its momentum.
  const settled = page.evaluate(() => new Promise<void>(resolve => {
    document.addEventListener('scrollend', () => resolve(), { once: true });
  }));
  await drag(1, 0, -165);
  await settled;
  await expect.poll(async () => (await map.boundingBox())!.y).toBeLessThan(box.y - 70);
  expect((await heading.boundingBox())!.y).toBeCloseTo(y, 0);
  const relative = await train.evaluate(el => el.getBoundingClientRect().top - el.closest('[data-testid=street-map]')!.getBoundingClientRect().top);
  expect(relative).toBeCloseTo(before.y - 30 - box.y, 0);
  await page.getByTestId('station-dot').and(page.getByTitle('Naperville')).click();
  await expect.poll(async () => (await map.boundingBox())!.y).toBeCloseTo(box.y, 0);
  await expect(page.getByTestId('station-name')).toHaveText('Naperville');
});

test('a first comment waits for a name, keeps the draft on cancel and sends it once on save', async ({ page }) => {
  const posts: object[] = [];
  await page.route('**/api/crawl/ideas/comment', async route => {
    posts.push(route.request().postDataJSON());
    await route.fulfill({ json: { comments: [{ id: 'mine', mine: true, name: 'Pat Park', body: 'Ready!', created: new Date().toISOString() },
      { id: 'theirs', name: 'Ana Stone', body: 'All aboard!', created: new Date().toISOString() }], next: '', totals: [] } });
  });
  await page.goto('/ideas');
  await page.getByTestId('idea-important-stops').getByRole('button', { name: /Comment/ }).click();
  const input = page.getByTestId('comment-important-stops');
  await input.fill('Ready!');
  await input.press('Enter');
  await expect(page.getByLabel('Display name')).toBeVisible();
  await expect(page.getByTestId('confirm-name')).toBeDisabled();
  expect(posts).toHaveLength(0);
  await page.keyboard.press('Escape');
  await expect(input).toHaveValue('Ready!');
  await input.press('Enter');
  await nameGuest(page, 'Pat Park');
  const feed = page.getByRole('feed');
  const mine = feed.locator('article.mine');
  const theirs = feed.locator('article:not(.mine)');
  await expect(mine).toContainText('Ready!');
  await expect(theirs.getByTestId('chat-avatar')).toHaveText('AS');
  await expect(mine.getByTestId('chat-avatar')).toHaveCount(0);
  expect((await mine.boundingBox())!.x).toBeGreaterThan((await theirs.boundingBox())!.x);
  expect(await mine.evaluate(el => getComputedStyle(el).backgroundColor)).not.toEqual(await theirs.evaluate(el => getComputedStyle(el).backgroundColor));
  expect(posts).toEqual([expect.objectContaining({ name: 'Pat Park', body: 'Ready!' })]);
});

test('swiping the station name selects relative stops without opening the dropdown', async ({ page }) => {
  await page.goto('/ideas#maps');
  const station = page.getByLabel('Choose a station');
  const line = page.getByRole('slider', { name: 'Stations along the line' });
  const step = (await line.boundingBox())!.width / Object.keys(ideaStations).length;
  const start = (await station.boundingBox())!;
  const x = start.x + start.width / 2, y = start.y + start.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + step * 5, y, { steps: 6 });
  await expect(page.getByTestId('station-name')).toHaveText('Downers Grove Main Street');
  await page.mouse.up();
  await expect(station).toHaveValue('Downers Grove Main Street');
  const current = (await station.boundingBox())!;
  const client = await page.context().newCDPSession(page);
  const touch = (n: number) => [{ x: current.x + current.width / 2 + step * n, y: current.y + current.height / 2, id: 1 }];
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touch(0) });
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touch(-2) });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(station).toHaveValue('Lisle');
  await expect(page.getByTestId('venue-whiskey')).toBeVisible();
  expect(await station.evaluate(el => el.matches(':open'))).toBe(false);
  await station.click();
  await expect.poll(() => station.evaluate(el => el.matches(':open'))).toBe(true);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(station).toHaveValue('Belmont');
});

test('the saved directory keeps unrated walks at every rating and shares votes across stations', async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', r => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }));
  await page.goto('/ideas#maps');
  const maps = page.locator('#maps');
  const station = maps.getByLabel('Choose a station');
  await expect(station.locator('option')).toHaveCount(26);
  await station.selectOption('Chicago Union Station');
  await maps.getByLabel('Max walk').selectOption('30');
  const rating = maps.getByLabel('Rating');
  await expect(rating.locator('option')).toHaveText(['> 0 ★', '≥ 3.0 ★', '≥ 3.5 ★', '≥ 4.0 ★', '≥ 4.5 ★', '≥ 4.6 ★', '≥ 4.7 ★', '≥ 4.8 ★', '≥ 4.9 ★', '≥ 5.0 ★']);
  await expect(maps.getByTestId('venue-skydeck-chicago')).toBeVisible();
  await expect(maps.locator('[data-testid^="venue-osm-"]').first()).toBeVisible();
  await rating.selectOption('5');
  await expect(maps.getByTestId('venue-skydeck-chicago')).toHaveCount(0);
  const places = catalogue.get('Chicago Union Station')!;
  await expect(maps.locator('[data-testid^="venue-osm-"]')).toHaveCount(places.filter(p => p.venue.rating === null).length);
  const cluster = maps.getByRole('button', { name: /Zoom in on/ }).first();
  await expect(cluster.locator('svg')).toBeVisible();
  await cluster.click();
  const shared = places.find(p => p.venue.rating === null && catalogue.get('Halsted Street')!.some(q => q.id === p.id))!;
  await maps.getByTestId('venue-' + shared.id).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Unrated');
  await expect(dialog.getByRole('link', { name: /OpenStreetMap/ })).toHaveAttribute('href', /^https:\/\/www.openstreetmap.org\/(node|way|relation)\/\d+$/);
  await expect(dialog).not.toContainText('0.0');
  await expect(dialog.getByRole('link', { name: /Google Maps/ })).toHaveAttribute('href', /google.com\/maps/);
  await dialog.getByTestId('sheet-cheers').click();
  await nameGuest(page);
  await expect(dialog.getByTestId('sheet-cheers')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await station.selectOption('Halsted Street');
  await expect(maps.getByTestId('like-' + shared.id)).toHaveAttribute('aria-pressed', 'true');
  await rating.selectOption('4');
  await expect(maps.getByTestId('venue-' + shared.id)).toBeVisible();
  const type = { drinks: 'Bars', food: 'Restaurants', activity: 'Activities' }[shared.type];
  await maps.getByRole('checkbox', { name: type }).uncheck();
  await expect(maps.getByTestId('venue-' + shared.id)).toHaveCount(0);
  await expect(station).toHaveValue('Halsted Street');
});

test('place name search tolerates typos and combines with the other filters without switching stations', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await page.route('https://tile.openstreetmap.org/**', route => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>'
  }));
  await page.goto('/ideas#maps');
  const maps = page.locator('#maps');
  const search = maps.getByRole('searchbox', { name: 'Search by name' });
  const station = maps.getByLabel('Choose a station');
  const rows = maps.locator('[data-testid^="venue-"]');
  await expect(search).toBeInViewport();
  await search.fill('giordnaos');
  await expect(maps.getByText('No places match here.')).toBeVisible();
  await expect(station).toHaveValue('Aurora');
  await station.selectOption('Downers Grove Main Street');
  await expect(search).toHaveValue('giordnaos');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Giordano’s');
  await expect(maps.getByRole('button', { name: /Pin 1 .*Giordano/ })).toBeVisible();
  await maps.getByLabel('Max walk').selectOption('1');
  await expect(rows).toHaveCount(0);
  await maps.getByLabel('Max walk').selectOption('10');
  await maps.getByLabel('Rating').selectOption('4.5');
  await expect(rows).toHaveCount(0);
  await maps.getByLabel('Rating').selectOption('4');
  await maps.getByLabel('Restaurants').uncheck();
  await expect(rows).toHaveCount(0);
  await maps.getByLabel('Restaurants').check();
  await expect(rows).toHaveCount(1);
  await rows.click();
  await expect(page.getByRole('dialog')).toContainText('Giordano’s');
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('giordnaos');
  await maps.getByRole('button', { name: 'Clear search' }).click();
  await expect(search).toHaveValue('');
  await expect(maps.getByTestId('venue-orange')).toBeVisible();
  await expect(station).toHaveValue('Downers Grove Main Street');
  await expect(maps.getByLabel('Max walk')).toHaveValue('10');
});
