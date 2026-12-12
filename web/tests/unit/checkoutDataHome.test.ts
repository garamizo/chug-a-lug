import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { checkoutDataHome } from '$lib/server/dataHome';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const checkout = (env: string) => { const d = mkdtempSync(tmpdir() + '/checkout-'); dirs.push(d); writeFileSync(d + '/.env', env); return d; };

it('capture and rehearsal agree on a data home set only in the checkout .env', async () => {
  const root = checkout('CHUG_DATA=~/custom-home\nPB_ADMIN_PASSWORD=secret\n');
  expect(await checkoutDataHome(root, {}, '/home/op')).toBe('/home/op/custom-home');
  expect(await checkoutDataHome(root, { CHUG_DATA: '/elsewhere' }, '/home/op')).toBe('/elsewhere');
});

it('falls back to the default without a .env', async () => {
  const root = mkdtempSync(tmpdir() + '/checkout-'); dirs.push(root);
  expect(await checkoutDataHome(root, {}, '/home/op')).toBe('/home/op/.chug-a-lug');
});
