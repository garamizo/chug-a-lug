import { describe, expect, it } from 'vitest';
import * as staged from '../../src/lib/live/staged';
import { addStop, addStopIntent, applyStationIntent, commitPayload, moveStop, newRecordId, removeStop, setTitle, stagePlan } from '../../src/lib/live/staged';
import { overCap } from '../../src/lib/labels';
import type { Stop } from '../../src/lib/types';

const record = (id: string, order: number, name: string, station = 'LAGRANGE'): Stop => ({
  id, order, name, station_id: station, station_name: station === 'CUS' ? 'Union Station' : 'La Grange Road',
  dwell_min: 60, walk_min: 5, kind: 'bar', direction: 'out'
} as Stop);

const venue = { name: 'Prairie Path Tap', kind: 'bar' as const, station_id: 'CUS', station_name: 'Union Station', dwell_min: 45, walk_min: 6, direction: 'out' as const };
const base = () => stagePlan([record('a', 1, 'The Hop Haus'), record('b', 2, 'The Second Round'), record('c', 3, 'Berwyn Beer Hall', 'CUS')]);

describe('newRecordId', () => {
  it('looks like a PocketBase id and does not repeat', () => {
    const id = newRecordId();
    expect(id).toMatch(/^[a-z0-9]{15}$/);
    expect(new Set(Array.from({ length: 50 }, newRecordId)).size).toBe(50);
  });
});

describe('stagePlan', () => {
  it('copies the records into a staged plan with nothing removed', () => {
    const plan = base();
    expect(plan.stops.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(plan.stops.every((s) => !s.isNew)).toBe(true);
    expect(plan).toEqual({ stops: plan.stops, removed: [], picked: [] });
  });
  it('does not alias the records it was given', () => {
    const stops = [record('a', 1, 'The Hop Haus')];
    const plan = applyStationIntent(stagePlan(stops), { kind: 'pick', lastStopId: 'a', total: 120 }).plan;
    expect(plan.stops[0].dwell_min).toBe(120);
    expect(stops[0].dwell_min).toBe(60);
  });
});

describe('editing', () => {
  it('types minutes at an inner place: the station keeps its total on the last', () => {
    const { plan, result } = applyStationIntent(base(), { kind: 'minutes', stopId: 'a', minutes: 90 });
    expect(plan.stops.map((s) => s.dwell_min)).toEqual([90, 30, 60]);
    expect(result).toEqual({ ok: true, zeroed: [] });
    expect(plan.picked).toEqual([]);
  });

  it('has no per-row layover write', () => {
    expect(staged).not.toHaveProperty('setDwell');
  });

  it('swaps two stops at the same station and renumbers', () => {
    const plan = moveStop(base(), 'b', -1);
    expect(plan.stops.map((s) => s.id)).toEqual(['b', 'a', 'c']);
    expect(plan.stops.map((s) => s.order)).toEqual([1, 2, 3]);
  });

  it('refuses a swap across stations, as the line map does', () => {
    expect(moveStop(base(), 'c', -1).stops.map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });

  it('refuses a swap at the same station but opposite directions', () => {
    const plan = stagePlan([
      record('a', 1, 'The Hop Haus'),
      { ...record('b', 2, 'The Second Round'), direction: 'back' } as Stop
    ]);
    expect(moveStop(plan, 'b', -1).stops.map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('removes a stop, remembers its id and renumbers', () => {
    const plan = removeStop(base(), 'b');
    expect(plan.stops.map((s) => s.id)).toEqual(['a', 'c']);
    expect(plan.stops.map((s) => s.order)).toEqual([1, 2]);
    expect(plan.removed).toEqual(['b']);
  });

  it('forgets a staged stop instead of queueing a delete for a record that never existed', () => {
    const added = addStop(base(), venue, 3);
    const gone = removeStop(added, added.stops[3].id);
    expect(gone.removed).toEqual([]);
    expect(gone.stops).toHaveLength(3);
  });

  it('inserts a new stop with a real id, flagged as new', () => {
    const plan = addStop(base(), venue, 1);
    expect(plan.stops.map((s) => s.name)).toEqual(['The Hop Haus', 'Prairie Path Tap', 'The Second Round', 'Berwyn Beer Hall']);
    expect(plan.stops[1].id).toMatch(/^[a-z0-9]{15}$/);
    expect(plan.stops[1].isNew).toBe(true);
    expect(plan.stops.map((s) => s.order)).toEqual([1, 2, 3, 4]);
  });

  it('keeps a new stop’s id stable across later edits, so a retried save cannot duplicate it', () => {
    const added = addStop(base(), venue, 3);
    const id = added.stops[3].id;
    const edited = applyStationIntent(moveStop(added, id, -1), { kind: 'minutes', stopId: id, minutes: 30 }).plan;
    expect(edited.stops.find((s) => s.name === 'Prairie Path Tap')!.id).toBe(id);
  });

  it('gives every new stop its own id', () => {
    const one = addStop(base(), venue, 3);
    const two = addStop(one, { ...venue, name: 'Another Bar' }, 4);
    expect(two.stops[3].id).not.toBe(two.stops[4].id);
  });

  it('stagePlan takes only stops and commitPayload has no anchorStopId', () => {
    expect(stagePlan.length).toBe(1);
    expect(base()).not.toHaveProperty('anchorStopId');
    expect(commitPayload(base(), 'itinerary000001')).not.toHaveProperty('anchorStopId');
  });
});

describe('commitPayload', () => {
  it('carries the itinerary, the stops and the deletions', () => {
    const plan = removeStop(base(), 'c');
    expect(commitPayload(plan, 'itinerary000001')).toEqual({
      itinerary: 'itinerary000001', removed: ['c'], stops: plan.stops
    });
  });
});

describe('setTitle', () => {
  it('stages a title that Save sends; no title staged sends none', () => {
    expect(commitPayload(base(), 'itinerary000001')).not.toHaveProperty('title');
    expect(commitPayload(setTitle(base(), 'New name'), 'itinerary000001')).toMatchObject({ title: 'New name' });
  });
});

describe('station edits keep the departure', () => {
  // Boarding at Aurora, so La Grange is not the opening station.
  const boarding = { startStation: 'AURORA' };
  const at = (id: string, order: number, dwell_min: number, walk_min: number, station = 'LAGRANGE'): Stop =>
    ({ ...record(id, order, id.toUpperCase(), station), dwell_min, walk_min } as Stop);
  const minutes = (p: { stops: { dwell_min: number }[] }) => p.stops.map((s) => s.dwell_min);

  it('addStop to an existing station starts at 0 and keeps the target', () => {
    const plan = stagePlan([at('a', 1, 30, 5), at('b', 2, 30, 5), at('z', 3, 60, 5, 'CUS')]);
    const added = addStop(plan, { ...venue, station_id: 'LAGRANGE', station_name: 'La Grange Road' }, 1, boarding);
    expect(added.stops.map((s) => s.name)).toEqual(['A', 'Prairie Path Tap', 'B', 'Z']);
    // 60 + 2·10 − 2·16: the newcomer's 6-minute walk there and back comes off the last place.
    expect(minutes(added)).toEqual([30, 0, 18, 60]);
  });

  it('addStop starts a new station at 0', () => {
    const added = addStop(base(), venue, 2, boarding);
    expect(added.stops[2]).toMatchObject({ name: 'Prairie Path Tap', dwell_min: 0 });
  });

  it('removeStop keeps the target', () => {
    const plan = removeStop(stagePlan([at('a', 1, 30, 2), at('b', 2, 30, 3)]), 'a', boarding);
    expect(plan.stops.map((s) => [s.id, s.dwell_min])).toEqual([['b', 64]]);
    expect(plan.removed).toEqual(['a']);
  });

  it('remove over_cap leaves the plan as it was', () => {
    const plan = stagePlan([at('a', 1, 400, 0), at('b', 2, 400, 0)]);
    const { plan: after, result } = applyStationIntent(plan, { kind: 'remove', stopId: 'a' }, boarding);
    expect(after).toBe(plan);
    expect(result).toEqual({ ok: false, message: overCap('B'), refused: true });
    expect(removeStop(plan, 'a', boarding)).toBe(plan);
  });

  it('addStopIntent names the places an add leaves with no time', () => {
    // No Board at: La Grange opens the route. A 10-minute stay and a newcomer 6 minutes away:
    // 10 + (2·5 − 5) − (2·11 − 5) < 0, so the stay is 0 and A, which had 10, is named.
    const plan = stagePlan([at('a', 1, 10, 5), at('z', 2, 60, 5, 'CUS')]);
    const { plan: after, result } = addStopIntent(plan, { ...venue, station_id: 'LAGRANGE', station_name: 'La Grange Road', walk_min: 6 }, 1);
    expect(after.stops.map((s) => [s.name, s.dwell_min])).toEqual([['A', 0], ['Prairie Path Tap', 0], ['Z', 60]]);
    expect(result).toEqual({ ok: true, zeroed: ['A'] });
    expect(addStop(plan, { ...venue, station_id: 'LAGRANGE', station_name: 'La Grange Road', walk_min: 6 }, 1).stops.map((s) => s.dwell_min)).toEqual([0, 0, 60]);
  });

  it('moveStop keeps every dwell_min', () => {
    const plan = moveStop(stagePlan([at('a', 1, 20, 2), at('b', 2, 40, 6)]), 'b', -1, boarding);
    expect(plan.stops.map((s) => [s.id, s.order, s.dwell_min])).toEqual([['b', 1, 40], ['a', 2, 20]]);
  });

  it('typed minutes at an inner place come off the last one and name it when it hits 0', () => {
    const plan = stagePlan([at('a', 1, 30, 2), at('b', 2, 30, 3), at('c', 3, 40, 4)]);
    const { plan: after, result } = applyStationIntent(plan, { kind: 'minutes', stopId: 'b', minutes: 70 }, boarding);
    expect(minutes(after)).toEqual([30, 70, 0]);
    expect(result).toEqual({ ok: true, zeroed: ['C'] });
  });

  it('pick records the visit in picked', () => {
    const { plan, result } = applyStationIntent(base(), { kind: 'pick', lastStopId: 'b', total: 90 }, boarding);
    expect(result).toEqual({ ok: true, zeroed: [] });
    expect(minutes(plan)).toEqual([60, 30, 60]);
    expect(plan.picked).toEqual(['b']);
    expect(applyStationIntent(plan, { kind: 'pick', lastStopId: 'b', total: 120 }, boarding).plan.picked).toEqual(['b']);
  });

  it('removing a picked place moves its pick to what is left of the visit', () => {
    const plan = { ...stagePlan([at('a', 1, 30, 2), at('b', 2, 30, 3)]), picked: ['b'] };
    expect(removeStop(plan, 'b', boarding).picked).toEqual(['a']);
  });
});

describe('restoreParked', () => {
  const saved = [{ from_stop: 'a', to_stop: 'b', depart_at: '2026-12-26 20:20:00.000Z' }];
  const plan = { stops: [{ id: 'a', order: 1, name: 'A', kind: 'bar', station_id: 'W', station_name: 'Wheaton', dwell_min: 60, walk_min: 5, direction: '' }], removed: [] };
  const parked = (body: object, at = 1_000) => JSON.stringify({ ...body, parkedAt: at });

  it('an older park, without legs or picks, gets the saved legs as its baseline and no picks', () => {
    const restored = staged.restoreParked(parked({ plan, before: { stops: plan.stops } }), saved, 2_000, 60_000);
    expect(restored?.plan.picked).toEqual([]);
    expect(restored?.before.legs).toEqual(saved);
    expect(restored?.before.picked).toEqual([]);
  });

  it('a current park keeps its own baseline', () => {
    const own = [{ from_stop: 'a', to_stop: 'b', depart_at: '2026-12-26T20:10:00.000Z' }];
    const restored = staged.restoreParked(parked({ plan: { ...plan, picked: ['a'] }, before: { stops: plan.stops, legs: own, picked: [] } }), saved, 2_000, 60_000);
    expect(restored?.plan.picked).toEqual(['a']);
    expect(restored?.before.legs).toEqual(own);
  });

  it('a stale, empty or unreadable park is nothing', () => {
    expect(staged.restoreParked(parked({ plan, before: { stops: plan.stops } }), saved, 100_000, 60_000)).toBeNull();
    expect(staged.restoreParked(parked({ plan: { ...plan, stops: [] }, before: { stops: [] } }), saved, 2_000, 60_000)).toBeNull();
    expect(staged.restoreParked(JSON.stringify({ plan, before: { stops: plan.stops } }), saved, 2_000, 60_000)).toBeNull();
    expect(staged.restoreParked('{', saved, 2_000, 60_000)).toBeNull();
  });
});
