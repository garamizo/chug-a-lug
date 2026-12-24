import { expect, test } from '@playwright/test';
import { login, sessionFor } from './helpers';
import { ideaSections, ideaStations } from '../../src/lib/labels';

test.beforeEach(async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', r => r.abort());
  await page.route(/https:\/\/[^/]*(localdatacdn.com|wanderlogstatic.com|giordanos.com)\//, r => r.abort());
});

test('first-time visitors can see how to vote and which rules are up for debate', async ({ page }) => {
  await page.goto('/ideas');
  await expect(page.getByText(/Tap a heart/i)).toBeInViewport();
  await expect(page.getByText(/no sign-in needed/i)).toBeVisible();
  const rules = page.getByRole('region', { name: /proposed trip rules/i });
  const cards = rules.getByRole('article');
  await expect(cards).toHaveCount(10);
  await expect(page.getByRole('heading', { name: /Chug-a-Lug Special/i })).toBeVisible();
  await expect(rules).not.toContainText(/Thou shalt|Commandments/);
  await expect(rules.getByText('10', { exact: true })).toBeVisible();
  await expect(rules).not.toContainText('**');
  for (const card of await cards.all()) await expect(card.locator('strong').first()).toBeVisible();
  await expect(rules.locator('strong', { hasText: '5 minutes' })).toBeInViewport();
  await expect(rules.getByTestId('idea-dinner').locator('strong')).toContainText('5 and 7 PM');
  await expect(rules.getByTestId('idea-stations').locator('strong')).toContainText('at least 5 stations');
  await expect(rules.getByTestId('idea-dinner-30').locator('strong')).toContainText('$30 per person');
  await expect(rules.getByTestId('idea-seating').locator('strong')).toContainText('sit together');
  await expect(rules.getByTestId('idea-aurora-9').locator('strong')).toContainText('9 PM');
  await expect(page.getByRole('navigation', { name: 'Jump to a section' })).toHaveCount(0);
  await expect(rules.getByTestId('idea-buffer').locator('strong')).toContainText('10 minutes');
  await expect(rules.getByTestId('idea-rating').locator('strong')).toContainText('4.0 stars');
  const outing = rules.getByTestId('idea-sightseeing');
  await expect(outing.locator('strong')).toHaveText([/one sightseeing stop/, /Macy’s/, /the Bean/]);
  const walk = page.getByTestId('idea-walk');
  await expect(walk.getByRole('button', { name: /Like/ })).toBeInViewport({ ratio: 1 });
  const before = await walk.boundingBox();
  const trigger = walk.getByRole('button', { name: /Comment/ });
  await trigger.click();
  const sheet = page.getByRole('dialog', { name: 'Mind the walk' });
  await expect(sheet.getByText('5 minutes', { exact: true })).toBeInViewport();
  await expect(sheet.getByRole('textbox')).toBeInViewport();
  expect((await walk.boundingBox())!.height).toEqual(before!.height);
  await walk.getByRole('textbox').fill('Shorter, please.');
  await walk.getByRole('button', { name: /Close/ }).click();
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();
  await walk.getByRole('button', { name: /Comment/ }).click();
  await expect(walk.getByRole('textbox')).toHaveValue('Shorter, please.');
});

test('the rating and sightseeing votes have separate discussions', async ({ page }) => {
  await page.goto('/ideas#rules');
  const rating = page.getByTestId('idea-rating');
  const outing = page.getByTestId('idea-sightseeing');
  await rating.getByRole('button', { name: /Like/ }).click();
  await expect(rating.getByRole('button', { name: /Liked/ })).toBeVisible();
  await expect(outing.getByRole('button', { name: /^Like/ })).toHaveAttribute('aria-pressed', 'false');
  await outing.getByText('the Bean', { exact: true }).click();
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
  const walk = page.getByTestId('idea-walk');
  const like = walk.getByRole('button', { name: /Like/ });
  for (const action of [like, walk.getByRole('button', { name: /^Comment/ })]) {
    const icon = (await action.locator('svg').boundingBox())!;
    const badge = (await action.locator('[data-count]').boundingBox())!;
    expect(badge.x).toBeGreaterThan(icon.x + icon.width / 2);
    expect(badge.y).toBeLessThan(icon.y);
    expect(badge.height).toBeLessThan(icon.height);
  }
  await like.click();
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  await expect(like.locator('[data-count]')).toHaveText('1');
  const profile = page.getByTestId('ideas-identity');
  await expect(profile).toHaveText('');
  await profile.click();
  await page.getByLabel('Display name').fill('Pip');
  await page.getByRole('button', { name: 'Use this name' }).click();
  await expect(profile).toHaveText('P');
  await walk.getByText('5 minutes', { exact: true }).click();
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
  await expect(profile).toHaveText('P');
  const bubble = walk.getByRole('article').filter({ hasText: 'Short walks!' });
  await expect(bubble.locator('strong')).toHaveCount(0);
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
  await profile.click();
  await page.getByRole('button', { name: 'Comment anonymously' }).click();
  await expect(profile).toHaveText('');
  await page.getByRole('link', { name: 'Station maps' }).click();
  await page.getByLabel('Choose a station').selectOption('Downers Grove Main Street');
  await page.getByTestId('venue-giordanos').click();
  const pizza = page.getByTestId('idea-giordanos');
  await expect(pizza.getByLabel('Display name')).toHaveCount(0);
  await expect(pizza.getByRole('button', { name: /Like|Hide comments/ })).toHaveCount(0);
  await expect(pizza.getByText('<b>Short walks!</b>')).toHaveCount(0);
  await pizza.getByRole('textbox').fill('Deep dish!');
  await pizza.getByRole('button', { name: 'Send' }).click();
  await expect(pizza.getByText('Anonymous')).toBeVisible();
  await expect(page).toHaveURL(/\/ideas#maps$/);
});

test('members preview their public name and can retry a throttled comment without losing it', async ({ page }) => {
  await login(page, 'Family Tester', 'crew-test-password');
  await page.goto('/ideas');
  const topic = page.getByTestId('idea-dinner');
  await topic.getByRole('button', { name: /Comment/ }).click();
  await expect(page.getByTestId('ideas-identity')).toHaveText('FT');
  await expect(topic.locator('input[type=file]')).toHaveCount(2);
  await page.route('**/api/crawl/ideas/comment', r => r.fulfill({ status: 429, json: {} }), { times: 1 });
  await topic.getByRole('textbox').fill('Dinner at six.');
  const send = topic.getByRole('button', { name: 'Send' });
  await send.click();
  await expect(topic.getByRole('alert')).toContainText(/minute/i);
  await expect(topic.getByRole('textbox')).toHaveValue('Dinner at six.');
  await send.click();
  await expect(topic.getByText('Dinner at six.')).toBeVisible();
  await expect(topic.locator('strong', { hasText: 'Family Tester' })).toBeVisible();
});

test('section shortcuts and tapping a suggestion bring the right discussion into view', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 560 });
  await page.goto('/ideas');
  await page.getByRole('link', { name: 'Station maps' }).click();
  await page.getByLabel('Choose a station').selectOption('Downers Grove Main Street');
  await page.getByTestId('venue-giordanos').click();
  const pizza = page.getByTestId('idea-giordanos');
  await expect(pizza.getByRole('textbox')).toBeInViewport({ ratio: 0.9 });
  await expect(pizza.getByRole('button', { name: 'Send' })).toBeInViewport();
  await expect(page.getByTestId('idea-walk').getByRole('textbox')).toHaveCount(0);
});

test('a reader sees other people’s comments and the updated count when opening a topic', async ({ page, request }) => {
  await page.goto('/ideas');
  const topic = page.getByTestId('idea-stations');
  await expect(topic.getByRole('button', { name: /Like/ })).toBeEnabled();
  const res = await request.post(process.env.PB_URL + '/api/crawl/ideas/comment', {
    data: { guest: crypto.randomUUID(), topic: 'stations', body: 'Let’s try five stops.' }
  });
  expect(res.ok()).toBe(true);
  const comments = topic.getByRole('button', { name: /Comment/ });
  await comments.click();
  await expect(topic.getByText('Let’s try five stops.')).toBeVisible();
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
  const track = maps.getByRole('group', { name: 'Stations along the line' });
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
  await expect(track.getByRole('button', { name: /Aurora/ })).toHaveAttribute('aria-current', 'true');
  const dots = track.getByRole('button');
  await expect(dots).toHaveCount(Object.keys(ideaStations).length);
  await expect(track).toHaveText('Aurora Chicago Union Station');
  await expect(dots.first()).toBeInViewport({ ratio: 1 });
  await expect(dots.last()).toBeInViewport({ ratio: 1 });
  const venues = ideaSections.flatMap(s => s.items).filter(i => i.venue);
  const defaults = venues.filter(i => i.venue!.walkMin <= 15 && i.venue!.rating >= 4);
  await expect(maps.getByRole('status')).toContainText(`${defaults.length} suggestions`);
  await dots.last().click();
  await expect(station).toHaveValue('Chicago Union Station');
  await expect(dots.last()).toHaveAttribute('aria-current', 'true');
  await expect(dots.first()).toBeInViewport({ ratio: 1 });
  await track.getByText('Aurora', { exact: true }).click();
  await expect(station).toHaveValue('Aurora');
  await walk.selectOption('30');
  await rating.selectOption('0');
  await expect(maps.getByRole('status')).toContainText(`${venues.length} suggestions`);
  for (const name of Object.keys(ideaStations)) {
    await station.selectOption(name);
    const count = venues.filter(i => i.venue!.station === name).length;
    await expect(maps.getByRole('button', { name: /^Pin / })).toHaveCount(count);
    await expect(maps.locator('[data-testid^="venue-"]')).toHaveCount(count);
    const area = (await maps.getByTestId('street-map').boundingBox())!;
    const bar = (await filters.boundingBox())!;
    expect(bar.y).toBe(area.y);
    expect(bar.width).toBe(area.width);
    const highest = await maps.getByRole('button', { name: /^Pin / }).evaluateAll(
      pins => Math.min(...pins.map(pin => pin.getBoundingClientRect().top)));
    expect(highest).toBeGreaterThan(bar.y + bar.height);
  }
  await station.selectOption('Aurora');
  await expect(maps.getByTestId('venue-roundhouse')).toBeVisible();
  await maps.getByRole('button', { name: 'Next station' }).click();
  await expect(station).toHaveValue('Naperville');
  await expect(track.getByRole('button', { name: /Naperville/ })).toBeInViewport();
  await maps.getByRole('button', { name: 'Previous station' }).click();
  await track.getByRole('button', { name: /Lisle/ }).click();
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
  const heart = maps.getByTestId('like-tivoli');
  await heart.click();
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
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
  const borderHeart = modal.getByRole('button', { name: /^Liked/ });
  await expect(borderHeart).toHaveAttribute('aria-pressed', 'true');
  await expect(modal.getByRole('textbox')).toBeVisible();
  expect((await borderHeart.boundingBox())!.y).toBeCloseTo((await close.boundingBox())!.y, 0);
  await borderHeart.click();
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  await modal.getByRole('button', { name: 'Close details' }).click();
  await maps.getByRole('checkbox', { name: 'Activities' }).uncheck();
  await expect(maps.getByText(/No places match/)).toBeVisible();
  await expect(maps.getByText(/Reset/)).toHaveCount(0);
  for (const box of await filters.getByRole('checkbox').all()) await box.check();
  await walk.selectOption('15');
  await rating.selectOption('4');
  await expect(maps.getByRole('checkbox', { checked: true })).toHaveCount(3);
  await expect(walk).toHaveValue('15');
  await expect(rating).toHaveValue('4');
  await expect(maps.getByRole('status')).toContainText(`${defaults.length} suggestions`);
  await expect(track.getByRole('button', { name: /Downers Grove/ })).toHaveAttribute('aria-current', 'true');
  await expect(station.locator('option')).toHaveCount(Object.keys(ideaStations).length);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('opening a slow venue discussion cannot undo a new heart', async ({ page }) => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => release = resolve);
  await page.route('**/api/crawl/ideas/thread', async route => {
    await wait;
    await route.fulfill({ json: { totals: [], comments: [], next: '' } });
  });
  await page.goto('/ideas#maps');
  await page.getByTestId('venue-roundhouse').click();
  const heart = page.getByTestId('sheet-heart');
  await heart.click();
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  release();
  await expect(page.getByRole('feed')).toBeAttached();
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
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
  const track = maps.getByRole('group', { name: 'Stations along the line' });
  await station.selectOption('Lisle');
  await maps.getByRole('checkbox', { name: 'Bars' }).uncheck();
  await maps.getByRole('checkbox', { name: 'Restaurants' }).uncheck();
  await expect(station).toHaveValue('Lisle');
  await expect(station.locator('option')).toHaveText(Object.keys(ideaStations));
  await expect(track.getByRole('button')).toHaveCount(Object.keys(ideaStations).length);
  await expect(track.getByRole('button', { name: /Lisle.*0 places/ })).toHaveAttribute('aria-current', 'true');
  await expect(maps.getByRole('status')).toContainText('7 suggestions at 6 stations');
  await expect(maps.getByText(/No places match/)).toBeVisible();
  await expect(maps.getByRole('img', { name: 'Station' })).toBeVisible();
  await expect(maps.getByRole('button', { name: /^Pin / })).toHaveCount(0);
  await expect(maps.locator('[data-testid^="venue-"]')).toHaveCount(0);
  await maps.getByRole('button', { name: 'Next station' }).click();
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
  await map.getByRole('button', { name: 'Zoom in' }).click();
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

test('identity supports a nickname, account sign-in here, public photos and private switching', async ({ page }) => {
  const { record } = await sessionFor('Gui Ribeiro');
  await page.goto('/ideas');
  const profile = page.getByTestId('ideas-identity');
  const dialog = page.getByRole('dialog');
  await profile.click();
  await dialog.getByLabel('Display name').fill('Gui Ribeiro');
  await dialog.getByRole('button', { name: 'Use this name' }).click();
  await expect(profile).toHaveText('GR');
  await profile.click();
  await dialog.getByRole('button', { name: 'Sign in' }).click();
  await dialog.getByLabel('Email address').fill(String(record.email));
  await dialog.locator('input[type=password]').fill('seed-test-password-1');
  await dialog.getByRole('button', { name: 'Sign in' }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/ideas$/);
  const topic = page.getByTestId('idea-buffer');
  await topic.getByRole('button', { name: /Comment/ }).click();
  await topic.getByTestId('photo-buffer').setInputFiles('tests/fixtures/proof.jpg');
  await expect(topic.locator('img')).toBeVisible();
  await expect.poll(() => topic.locator('img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(topic.locator('strong', { hasText: 'Gui Ribeiro' })).toBeVisible();
  await page.keyboard.press('Escape');
  await profile.click();
  await dialog.getByRole('button', { name: 'Comment anonymously' }).click();
  await expect(profile).toHaveText('');
  await topic.getByRole('button', { name: /Comment/ }).click();
  await expect(topic.locator('input[type=file]')).toHaveCount(0);
  await topic.getByRole('textbox').fill('An anonymous reply');
  await topic.getByRole('button', { name: 'Send' }).click();
  await expect(topic.getByRole('article').filter({ hasText: 'An anonymous reply' })).toContainText('Anonymous');
  await page.reload();
  await expect(profile).toHaveText('');
  await profile.click();
  await dialog.getByRole('button', { name: /Use account/ }).click();
  await expect(profile).toHaveText('GR');
});

test('chat dates split at Chicago midnight, including between older messages', async ({ page }) => {
  await page.route('**/api/crawl/ideas/thread', route => route.fulfill({ json: {
    comments: ['06:02', '06:01', '05:59'].map((hm, i) => ({ id: String(i), body: 'Line ' + i, name: 'Jo',
      created: '2026-12-26T' + hm + ':00Z', counts: {} })), next: '', totals: []
  } }));
  await page.goto('/ideas');
  await page.getByTestId('idea-walk').getByRole('button', { name: /Comment/ }).click();
  await expect(page.getByTestId('chat-date')).toHaveText(['Sat, Dec 26', 'Fri, Dec 25']);
  await expect(page.getByRole('feed').locator('article time')).toHaveText(['12:02 AM', '12:01 AM', '11:59 PM']);
});
