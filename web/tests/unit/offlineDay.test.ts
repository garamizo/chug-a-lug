import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Itinerary, Leg, Stop } from '../../src/lib/types';

const mocks = vi.hoisted(() => ({ latest: vi.fn(), list: vi.fn(), read: vi.fn(), save: vi.fn(), clear: vi.fn(), subscribe: vi.fn(() => () => {}) }));
vi.mock('$lib/pb', () => ({
  pb: { collection: (name: string) => ({ getOne: name === 'itineraries' ? mocks.latest : async () => { throw { status: 404 }; }, getFullList: (options: unknown) => mocks.list(name, options) }), filter: (s: string) => s },
  subscribe: mocks.subscribe
}));
vi.mock('$lib/offline', async (original) => ({
  ...await original<typeof import('../../src/lib/offline')>(), readMirror: mocks.read, saveMirror: mocks.save, clearMirror: mocks.clear
}));
const { LiveDay } = await import('../../src/lib/live/day.svelte');

const itinerary = { id: 'route', status: 'locked', event_date: '2026-12-26', start_time: '12:00' } as Itinerary;
const stops = [{ id: 'a', itinerary: 'route', order: 1 }] as Stop[];
const legs = [{ id: 'l', itinerary: 'route', from_stop: 'a', to_stop: 'b' }] as Leg[];
const mirror = { itinerary, stops, legs, savedAt: '2026-12-26T20:00:00.000Z' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.mockImplementation(async (name: string) => ({ itineraries: [itinerary], stops, legs })[name]);
  mocks.read.mockResolvedValue(mirror);
  mocks.save.mockResolvedValue(undefined);
  mocks.clear.mockResolvedValue(undefined);
});

describe('live route mirror', () => {
  it('saves a complete, cloneable network route and bypasses stale response caches', async () => {
    const day = new LiveDay();
    await day.loadRoute();
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(structuredClone(mocks.save.mock.calls[0][0])).toMatchObject({ itinerary, stops, legs });
    // The route reads only; a new route also reloads that route's activity, which is not the mirror.
    const routeReads = mocks.list.mock.calls.filter(([name]) => ['itineraries', 'stops', 'legs'].includes(name));
    expect(routeReads).toHaveLength(3);
    for (const [, options] of routeReads) expect(options).toMatchObject({ cache: 'no-store' });
    expect(day.fromMirror).toBe(false);
    expect(day.mirrorSavedAt).toBeNull();
  });

  it('keeps the mirror through a tail deletion, even if recompute finishes during the read', async () => {
    const day = new LiveDay();
    const route = { ...itinerary, start_station: 'AURORA', plan_revision: 'new', legs_pending: true };
    const pair = [...stops, { ...stops[0], id: 'b', order: 2 }];
    const home = { id: 'home', itinerary: 'route', from_stop: 'b', to_stop: '' };
    let current = legs;
    mocks.list.mockImplementation(async (name: string) => ({ itineraries: [route], stops: pair, legs: current })[name]);
    mocks.latest.mockResolvedValue({ ...route, legs_pending: false });
    await day.loadRoute();
    expect(day.fromMirror).toBe(true);
    expect(mocks.save).not.toHaveBeenCalled();
    route.legs_pending = false;
    current = [...legs, home as Leg];
    await day.loadRoute();
    expect(day.fromMirror).toBe(false);
    expect(mocks.save.mock.calls[0][0].legs).toEqual(current);
  });

  it('still accepts a legacy route with a start station but no run home', async () => {
    const day = new LiveDay();
    const route = { ...itinerary, start_station: 'AURORA', plan_revision: '', legs_pending: false };
    mocks.latest.mockResolvedValue(route);
    mocks.list.mockImplementation(async (name: string) => ({
      itineraries: [route], stops: [...stops, { ...stops[0], id: 'b', order: 2 }], legs
    })[name]);
    await day.loadRoute();
    expect(mocks.save).toHaveBeenCalledOnce();
  });

  it('retains the last good mirror when a pair of stops is missing its leg', async () => {
    const day = new LiveDay();
    mocks.list.mockImplementation(async (name: string) => ({
      itineraries: [itinerary], stops: [stops[0], { ...stops[0], id: 'b', order: 2 }], legs: []
    })[name]);
    await day.loadRoute();
    expect(day.fromMirror).toBe(true);
    expect(day.legs).toEqual(legs);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it.each(['itineraries', 'stops', 'legs'])('restores the entire mirror when %s fails without saving a partial route', async (failed) => {
    mocks.list.mockImplementation(async (name: string) => {
      if (name === failed) throw new Error('no connection');
      return ({ itineraries: [{ ...itinerary, id: 'new-route' }], stops: [], legs: [] })[name];
    });
    const day = new LiveDay();
    await day.loadRoute();
    expect(day.itinerary).toEqual(itinerary);
    expect(day.stops).toEqual(stops);
    expect(day.legs).toEqual(legs);
    expect(day.fromMirror).toBe(true);
    expect(day.mirrorSavedAt).toBe(mirror.savedAt);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('clears the stale notice when the network returns', async () => {
    const day = new LiveDay();
    mocks.list.mockRejectedValueOnce(new Error('offline'));
    await day.loadRoute();
    expect(day.fromMirror).toBe(true);
    await day.loadRoute();
    expect(day.fromMirror).toBe(false);
    expect(day.mirrorSavedAt).toBeNull();
  });

  it('clears the notice and old route when the server has no locked route', async () => {
    const day = new LiveDay();
    mocks.list.mockRejectedValueOnce(new Error('offline'));
    await day.loadRoute();
    mocks.list.mockResolvedValue([]);
    await day.loadRoute();
    expect(day.itinerary).toBeNull();
    expect(day.stops).toEqual([]);
    expect(day.legs).toEqual([]);
    expect(day.fromMirror).toBe(false);
    expect(day.mirrorSavedAt).toBeNull();
  });

  it('forgets the mirror when the server says there is no route, so an offline reload cannot resurrect it', async () => {
    const day = new LiveDay();
    await day.loadRoute();
    mocks.list.mockResolvedValue([]);
    const before = Date.now();
    await day.loadRoute();
    expect(mocks.clear).toHaveBeenCalledOnce();
    expect((mocks.clear.mock.calls[0][0] as Date).getTime()).toBeLessThanOrEqual(Date.now());
    expect((mocks.clear.mock.calls[0][0] as Date).getTime()).toBeGreaterThanOrEqual(before);
  });

  it('uses the early read\'s own start time as the no-route cutoff, not the later moment loadRoute picks it up', async () => {
    const day = new LiveDay();
    // Dispatched (per `begin()`) well before `loadDay()`'s round trip finishes and `loadRoute`
    // is called with it; a cutoff taken later here would wrongly delete a mirror saved in between.
    const startedAt = new Date('2026-12-26T19:00:00.000Z');
    await day.loadRoute({ runId: undefined, at: 0, startedAt, read: Promise.resolve(null) });
    expect(mocks.clear).toHaveBeenCalledExactlyOnceWith(startedAt);
  });

  it('does not clear the mirror when the read failed (offline)', async () => {
    const day = new LiveDay();
    mocks.list.mockRejectedValue(new Error('offline'));
    await day.loadRoute();
    expect(mocks.clear).not.toHaveBeenCalled();
  });

  it('leaves the empty state when neither the network nor the mirror is available', async () => {
    const day = new LiveDay();
    mocks.list.mockRejectedValue(new Error('offline'));
    mocks.read.mockResolvedValue(null);
    await expect(day.loadRoute()).rejects.toThrow('offline and no mirror');
    expect(day.itinerary).toBeNull();
    expect(day.fromMirror).toBe(false);
  });

  it('says the route failed when neither answers, and clears it when the next read succeeds', async () => {
    const day = new LiveDay();
    mocks.list.mockRejectedValueOnce(new Error('offline'));
    mocks.read.mockResolvedValueOnce(null);
    await expect(day.loadRoute()).rejects.toThrow('offline and no mirror');
    expect(day.routeFailed).toBe(true);
    expect(day.routeKnown).toBe(false);
    const retry = day.loadRoute();
    expect(day.routeFailed).toBe(true); // a retry in flight does not blink the planner back to a spinner
    await retry;
    expect(day.routeFailed).toBe(false);
    expect(day.routeKnown).toBe(true);
  });
});

it('rejects a mirror belonging to a different rehearsal run', async () => {
  const { clientClock } = await import('$lib/sim/clock.svelte');
  clientClock.enabled = true;
  vi.spyOn(clientClock, 'runId', 'get').mockReturnValue('new-run');
  mocks.list.mockRejectedValue(new Error('offline'));
  mocks.read.mockResolvedValue({ ...mirror, runId: 'old-run' });
  try { await expect(new LiveDay().loadRoute()).rejects.toThrow('offline and no mirror'); }
  finally { clientClock.enabled = false; vi.restoreAllMocks(); }
});
