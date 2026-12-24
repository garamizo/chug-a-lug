import { expect, it } from 'vitest';
import { ideaTraffic } from '../../src/lib/server/ideaTraffic';

it('limits the public HTML shell per client and globally, then frees the budget', () => {
  const allow = ideaTraffic();
  for (let i = 0; i < 90; i++) expect(allow('one', 100)).toBe(true);
  expect(allow('one', 300)).toBe(false);
  for (let i = 0; i < 510; i++) expect(allow(String(i), 400)).toBe(true);
  expect(allow('new', 500)).toBe(false);
  expect(allow('one', 60_101)).toBe(true);
});
