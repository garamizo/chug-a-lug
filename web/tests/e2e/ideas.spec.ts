import { expect, test } from '@playwright/test';
import { login } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', r => r.abort());
});

test('first-time visitors can see how to vote and which rules are up for debate', async ({ page }) => {
  await page.goto('/ideas');
  await expect(page.getByText(/tap Like .*as many/i)).toBeInViewport();
  await expect(page.getByText(/tap Comment .*read/i)).toBeInViewport();
  await expect(page.getByText(/no sign-in needed/i)).toBeVisible();
  const rules = page.getByRole('region', { name: /Chug-a-Lug Commandments/i });
  await expect(rules.getByRole('article')).toHaveCount(5);
  await expect(rules.getByText(/^Thou shalt/)).toHaveCount(5);
  await expect(rules.getByText(/five minutes/)).toBeInViewport();
  await expect(rules.getByText(/between 5 and 7 PM/)).toBeVisible();
  await expect(rules.getByText(/at least five bars/)).toBeVisible();
  const walk = page.getByTestId('idea-walk');
  await expect(walk.getByRole('button', { name: /Like/ })).toBeInViewport({ ratio: 1 });
  await walk.getByRole('button', { name: /Comment/ }).click();
  await expect(walk.getByRole('heading', { name: /Thou shalt/ })).toBeInViewport();
  await walk.locator('textarea').fill('Shorter, please.');
  await walk.getByRole('button', { name: /Close/ }).click();
  await expect(walk.locator('textarea')).toBeHidden();
  await walk.getByRole('button', { name: /Comment/ }).click();
  await expect(walk.locator('textarea')).toHaveValue('Shorter, please.');
});

test('a family member can vote, discuss one paragraph or venue, and come back without signing in', async ({ page }) => {
  await page.goto('/ideas');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText(/public.*personal information/i)).toBeVisible();
  const walk = page.getByTestId('idea-walk');
  const like = walk.getByRole('button', { name: /Like/ });
  await like.click();
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  await expect(like).toContainText('Liked');
  await walk.getByText(/five minutes/i).first().click();
  await walk.getByLabel('Name').fill('Pip');
  await walk.locator('textarea').fill('<b>Short walks!</b>');
  await walk.getByRole('button', { name: 'Post comment' }).click();
  await expect(walk.getByRole('status')).toHaveText('Comment posted.');
  await expect(walk.getByText('<b>Short walks!</b>')).toBeVisible();
  await page.reload();
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  await like.click();
  await expect(like).toHaveAttribute('aria-pressed', 'false');
  await walk.getByRole('button', { name: /Comment/ }).click();
  await expect(walk.getByText('Pip', { exact: true })).toBeVisible();
  const pizza = page.getByTestId('idea-giordanos');
  await pizza.getByText(/Giordano/).first().click();
  await expect(pizza.getByLabel('Name')).toHaveValue('Pip');
  await expect(pizza.getByText('<b>Short walks!</b>')).toHaveCount(0);
  await pizza.getByLabel('Name').fill('');
  await pizza.locator('textarea').fill('Deep dish!');
  await pizza.getByRole('button', { name: 'Post comment' }).click();
  await expect(pizza.getByText('Anonymous')).toBeVisible();
  await expect(page).toHaveURL(/\/ideas$/);
});

test('members preview their public name and can retry a throttled comment without losing it', async ({ page }) => {
  await login(page, 'Family Tester', 'crew-test-password');
  await page.goto('/ideas');
  const topic = page.getByTestId('idea-dinner');
  await topic.getByRole('button', { name: /Comment/ }).click();
  await expect(topic.getByText(/Family Tester/)).toBeVisible();
  await expect(topic.locator('input')).toHaveCount(0);
  await page.route('**/api/crawl/ideas/comment', r => r.fulfill({ status: 429, json: {} }), { times: 1 });
  await topic.locator('textarea').fill('Dinner at six.');
  const send = topic.getByRole('button', { name: 'Post comment' });
  await send.click();
  await expect(topic.getByRole('alert')).toContainText(/minute/i);
  await expect(topic.locator('textarea')).toHaveValue('Dinner at six.');
  await send.click();
  await expect(topic.getByText('Dinner at six.')).toBeVisible();
  await expect(topic.getByText('Family Tester', { exact: true })).toBeVisible();
});

test('section shortcuts and tapping a suggestion bring the right discussion into view', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 560 });
  await page.goto('/ideas');
  await page.getByRole('link', { name: 'Dinner', exact: true }).click();
  const pizza = page.getByTestId('idea-giordanos');
  await pizza.getByText('Giordano’s', { exact: true }).click();
  await expect(pizza.locator('textarea')).toBeInViewport({ ratio: 0.9 });
  await expect(pizza.getByRole('button', { name: 'Post comment' })).toBeInViewport();
  await expect(page.getByTestId('idea-walk').locator('textarea')).toHaveCount(0);
});

test('a reader sees other people’s comments and the updated count when opening a topic', async ({ page, request }) => {
  await page.goto('/ideas');
  const topic = page.getByTestId('idea-bars');
  await expect(topic.getByRole('button', { name: /Like/ })).toBeEnabled();
  const res = await request.post(process.env.PB_URL + '/api/crawl/ideas/comment', {
    data: { guest: crypto.randomUUID(), topic: 'bars', body: 'Two near each other would be great.' }
  });
  expect(res.ok()).toBe(true);
  const comments = topic.getByRole('button', { name: /Comment/ });
  await comments.click();
  await expect(topic.getByText('Two near each other would be great.')).toBeVisible();
  await expect(topic.getByRole('button', { name: /Close/ })).toContainText('1');
});

test('station maps link the right pins to vote cards and filter the whole trip', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 560 });
  await page.route('https://tile.openstreetmap.org/**', r => r.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'
  }));
  await page.goto('/ideas');
  await page.getByRole('link', { name: 'Maps', exact: true }).click();
  const maps = page.getByRole('region', { name: 'Station maps' });
  const station = maps.getByLabel('Choose a station');
  await expect(station.locator('option')).toHaveCount(12);
  await expect(station).toHaveValue('Aurora');
  await maps.getByRole('button', { name: 'Next station' }).click();
  await expect(station).toHaveValue('Lisle');
  await maps.getByRole('button', { name: 'Previous station' }).click();
  await expect(station).toHaveValue('Aurora');
  await station.selectOption('Downers Grove Main Street');
  const pizza = page.getByTestId('idea-giordanos');
  const pin = maps.getByRole('link', { name: /Pin .*Giordano/ });
  await expect(maps.getByRole('link', { name: /Pin / })).toHaveCount(2);
  await pin.click();
  await expect(pizza).toBeInViewport();
  await pizza.getByRole('button', { name: /Comment/ }).click();
  await pizza.locator('textarea').fill('How long for pizza?');
  await pizza.getByRole('link', { name: 'Station map' }).click();
  await expect(station).toHaveValue('Downers Grove Main Street');
  await expect(maps.getByRole('link', { name: /Giordano.*Restaurant/ })).toContainText('2 min walk');
  await expect(pizza).toContainText('2 min walk');
  await expect(page.locator('main')).not.toContainText(/\b\d+ m\b|straight.line/i);
  const walk = maps.getByLabel('Max walk');
  await walk.selectOption({ label: '5 min' });
  await expect(page.getByTestId('idea-whiskey')).toBeHidden();
  await expect(page.getByTestId('idea-blume')).toBeHidden();
  await expect(page.getByTestId('idea-johnnys')).toBeVisible();
  await expect(station.locator('option')).toHaveCount(10);
  await station.selectOption('Berwyn');
  await walk.selectOption({ label: '1 min' });
  await expect(maps.getByRole('link', { name: /Pin / })).toHaveCount(1);
  await expect(maps.getByRole('link', { name: /Pin .*Gaia/ })).toBeVisible();
  await expect(maps.getByText('Restaurant', { exact: true })).toBeVisible();
  await expect(maps.getByText('Bar', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('idea-flapjack')).toBeHidden();
  await walk.selectOption({ label: '2 min' });
  await maps.getByLabel('Rating').selectOption({ label: '4.7+' });
  await expect(pizza).toBeHidden();
  await expect(station.locator('option')).toHaveCount(3);
  await maps.getByLabel('Type').selectOption({ label: 'Restaurants' });
  await expect(maps.getByText(/No places match/)).toBeVisible();
  await expect(page.getByTestId('idea-walk')).toBeVisible();
  await maps.getByRole('button', { name: 'Reset' }).click();
  await expect(station.locator('option')).toHaveCount(12);
  await expect(pizza.locator('textarea')).toHaveValue('How long for pizza?');
  await maps.getByLabel('Type').selectOption({ label: 'Restaurants' });
  await expect(station.locator('option')).toHaveCount(6);
  await expect(page.getByTestId('idea-orange')).toBeHidden();
  await expect(pizza).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('a missing street map still leaves the venue links usable', async ({ page }) => {
  await page.goto('/ideas#maps');
  await expect(page.getByText(/Street map unavailable/)).toBeVisible();
  await page.getByRole('link', { name: /Two Brothers Roundhouse/ }).click();
  await expect(page.getByTestId('idea-roundhouse')).toBeInViewport();
});
