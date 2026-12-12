import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Read, not imported: Playwright's Node loader wants an import attribute for JSON.
const targets = JSON.parse(readFileSync(new URL('../../src/lib/guideTargets.json', import.meta.url), 'utf8'));

// The family guide is precached: a phone that has opened the app once reads it with no signal.
test('a phone that opened the app reads the guide with no signal', async ({ page, context }) => {
  await page.goto('/login'); // any app page installs the worker; the guide itself was never opened
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  const fresh = await context.newPage();
  const res = await fresh.goto('/docs');
  expect(res?.fromServiceWorker()).toBe(true);
  await fresh.getByTestId('guide-summary-live').click();
  await expect(fresh.getByTestId('guide-section-live')).toHaveAttribute('open', '');
  const shown = fresh.getByTestId('guide-section-live').getByTestId('walk-image');
  await expect.poll(() => shown.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  // Every screenshot a step can show, from the worker's cache, decodes.
  const shots = Object.keys(targets);
  expect(shots.length).toBeGreaterThan(0);
  const broken = await fresh.evaluate(async (names) => {
    const bad: string[] = [];
    for (const n of names) {
      try { const r = await fetch(`/docs/${n}.webp`); if (!r.ok) throw new Error(String(r.status)); await createImageBitmap(await r.blob()); }
      catch (e) { bad.push(`${n}: ${e}`); }
    }
    return bad;
  }, shots);
  expect(broken).toEqual([]);
  await context.setOffline(false);
});
