import { expect, it } from 'vitest';
import { stripStations } from '../../src/lib/live/strip';
import type { Current } from '../../src/lib/live/current';
import type { Leg, Stop } from '../../src/lib/types';

// a and b share station X (a walk between them); c is at Y; d is back at X (a revisit).
const stops = [
  { id: 'b', order: 2, station_id: 'X' }, { id: 'a', order: 1, station_id: 'X' },
  { id: 'c', order: 3, station_id: 'Y' }, { id: 'd', order: 4, station_id: 'X' }
] as Stop[];
const legs = [
  { from_stop: 'a', to_stop: 'b', arrive_at: '2026-12-26T19:00:00Z', kind: 'walk' },
  { from_stop: 'b', to_stop: 'c', arrive_at: '2026-12-26T20:00:00Z', kind: 'train' },
  { from_stop: 'c', to_stop: 'd', arrive_at: '2026-12-26T22:00:00Z', kind: 'impossible' }
] as Leg[];
const start = new Date('2026-12-26T18:00:00Z');
const at = (id: string, source: Current['source']) => ({ stop: { id }, source } as unknown as Current);
const ids = (here: Current | null) => stripStations(stops, legs, here, start).map((s) => `${s.stops.map((x) => x.id).join('')}:${s.state}`);

it('consecutive places at a station make one slot', () => {
  expect(stripStations(stops, legs, null, start).map((s) => s.stops.map((x) => x.id))).toEqual([['a', 'b'], ['c'], ['d']]);
});
it('a revisited station makes two slots', () => {
  const slots = stripStations(stops, legs, null, start);
  expect(slots).toHaveLength(3);
  expect(slots[0].stops[0].station_id).toBe(slots[2].stops[0].station_id);
});
it('the current slot names its current place; slots behind are done, ahead next', () => {
  const slots = stripStations(stops, legs, at('b', 'clock'), start);
  expect(slots.map((s) => [s.state, s.currentStopId])).toEqual([['current', 'b'], ['next', null], ['next', null]]);
  expect(ids(at('c', 'clock'))).toEqual(['ab:done', 'c:current', 'd:next']);
  expect(ids(at('a', 'before'))).toEqual(['ab:next', 'c:next', 'd:next']);
  expect(ids(at('d', 'after'))).toEqual(['ab:done', 'c:done', 'd:done']);
  expect(ids(null)).toEqual(['ab:next', 'c:next', 'd:next']);
});
it('arriveBy comes from the leg into the first place, leaveBy from the leg out of the last', () => {
  expect(stripStations(stops, legs, null, start).map((s) => [s.arriveBy, s.leaveBy])).toEqual([
    [null, 'train'], ['train', 'walk'], ['walk', null]
  ]);
});
it('arriveAt is the station arrival: the start for the first, the leg into the first place for the rest', () => {
  expect(stripStations(stops, legs, null, start).map((s) => s.arriveAt)).toEqual(['2026-12-26T18:00:00.000Z', '2026-12-26T20:00:00Z', '2026-12-26T22:00:00Z']);
  const opening = [{ from_stop: '', to_stop: 'a', arrive_at: '2026-12-26T18:45:00.000Z' }, ...legs] as Leg[];
  expect(stripStations(stops, opening, null, start)[0].arriveAt).toBe('2026-12-26T18:45:00.000Z');
});
it('ignores the opening and closing legs, whose ends are empty', () => {
  const extra = [...legs, { from_stop: '', to_stop: '', arrive_at: '2026-12-26T17:00:00Z', kind: 'walk' }, { from_stop: 'd', to_stop: '', arrive_at: '2026-12-26T23:00:00Z', kind: 'train' }] as Leg[];
  expect(stripStations(stops, extra, null, start)).toEqual(stripStations(stops, legs, null, start));
});
