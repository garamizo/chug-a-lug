import { afterEach, expect, it, vi } from 'vitest';

vi.mock('$lib/sim/clock.svelte', () => ({ clientClock: { revision: 0, enabled: false } }));
vi.mock('$lib/pb', () => ({ pb: { authStore: { token: 't' } } }));
const { fetchNext } = await import('$lib/live/feed');
afterEach(() => vi.unstubAllGlobals());

it('train lookups never come from the service worker cache', async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ trips: [], mode: 'live', fetchedAt: null })));
  vi.stubGlobal('fetch', fetch);
  await fetchNext('LAGRANGE', 'CUS', '2026-12-26', new Date('2026-12-26T18:29:00Z'));
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/metra/next?'), expect.objectContaining({ cache: 'no-store' }));
});
