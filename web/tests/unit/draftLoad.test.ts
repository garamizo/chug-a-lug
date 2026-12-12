import { beforeEach, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ getOne: vi.fn(), getFullList: vi.fn() }));
vi.mock('$lib/pb', () => ({
  pb: { filter: (q: string) => q, collection: () => calls },
  subscribe: () => () => {}
}));
const { loadDraft } = await import('$lib/draft');

beforeEach(() => { calls.getOne.mockReset(); calls.getFullList.mockReset(); });

it('the editor reads past the service worker cache', async () => {
  calls.getOne.mockResolvedValue({ id: 'r', status: 'locked', plan_revision: 'one' });
  calls.getFullList.mockResolvedValue([]);
  await loadDraft('r', { fresh: true });
  for (const [options] of calls.getFullList.mock.calls) expect(options).toMatchObject({ cache: 'no-store' });
  for (const [, options] of calls.getOne.mock.calls) expect(options).toMatchObject({ cache: 'no-store' });
});

it('the editor re-reads when a Save lands between the revision and the stops', async () => {
  calls.getOne
    .mockResolvedValueOnce({ id: 'r', status: 'locked', plan_revision: 'one' })
    .mockResolvedValueOnce({ plan_revision: 'two', status: 'locked' })
    .mockResolvedValueOnce({ id: 'r', status: 'locked', plan_revision: 'two' })
    .mockResolvedValueOnce({ plan_revision: 'two', status: 'locked' });
  calls.getFullList.mockResolvedValueOnce([{ id: 'old' }]).mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: 'new' }]).mockResolvedValueOnce([]);
  const draft = await loadDraft('r', { fresh: true });
  expect(draft.itinerary.plan_revision).toBe('two');
  expect(draft.stops).toEqual([{ id: 'new' }]);
});

it('a locked editor does not stage pending legs even if recompute just finished', async () => {
  const ready = { id: 'r', status: 'locked', plan_revision: 'one', legs_pending: false };
  calls.getOne.mockResolvedValueOnce({ ...ready, legs_pending: true }).mockResolvedValue(ready);
  calls.getFullList.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'old' }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'new' }]);
  expect((await loadDraft('r', { fresh: true })).legs).toEqual([{ id: 'new' }]);
});

it('the draft view keeps using the offline cache', async () => {
  calls.getOne.mockResolvedValue({ id: 'r', status: 'locked', plan_revision: 'one' });
  calls.getFullList.mockResolvedValue([]);
  await loadDraft('r');
  for (const [options] of calls.getFullList.mock.calls) expect(options).not.toHaveProperty('cache');
  expect(calls.getOne).toHaveBeenCalledTimes(1);
});
