import { describe, expect, it } from 'vitest';
import { closingPassed } from '../../src/lib/live/closingTime';
import type { Leg, Stop } from '../../src/lib/types';

const stop = (id: string, order: number): Stop => ({
  id, itinerary: 'i1', order, name: id, kind: 'bar', station_id: id, station_name: id,
  dwell_min: 60, walk_min: 5, direction: 'out'
} as Stop);
const leg = (from: string, to: string, depart: string, arrive: string, extra: Partial<Leg> = {}): Leg => ({
  id: `${from}-${to}`, itinerary: 'i1', from_stop: from, to_stop: to, kind: 'train',
  ready_at: depart, depart_at: depart, arrive_at: arrive, segments: [], ...extra
} as Leg);

// Event day 2026-12-26 (Chicago, UTC-6): start 12:00 = 18:00Z; A to B arriving 19:20Z; home arriving 23:30Z (17:30).
const stops = [stop('A', 1), stop('B', 2)];
const legs = [
  leg('A', 'B', '2026-12-26T19:00:00.000Z', '2026-12-26T19:20:00.000Z'),
  leg('B', '', '2026-12-26T23:00:00.000Z', '2026-12-26T23:30:00.000Z')
];
const o = { eventDate: '2026-12-26', startTime: '12:00', stops, legs, anchor: null };
const at = (iso: string, extra: Record<string, unknown> = {}) => closingPassed({ ...o, ...extra, now: new Date(iso) });

describe('closingPassed', () => {
  it('is null the day before', () => expect(at('2026-12-25T23:00:00.000Z')).toBeNull());
  it('is null on the event day before the crew gets home', () => expect(at('2026-12-26T22:00:00.000Z')).toBeNull());
  it('is the arrival instant on the event day once it has passed', () =>
    expect(at('2026-12-26T23:40:00.000Z')).toBe('2026-12-26T23:30:00.000Z'));
  it('ignores a stale anchor at the last stop: not yet after', () =>
    expect(at('2026-12-26T22:00:00.000Z', { anchor: { stopId: 'B', at: '2026-12-20T18:00:00.000Z' } })).toBeNull());
  it('is the instant the day after', () =>
    expect(at('2026-12-27T15:00:00.000Z')).toBe('2026-12-26T23:30:00.000Z'));
  it('uses the last train home of an impossible run home', () => {
    const l = [legs[0], leg('B', '', '2026-12-26T23:00:00.000Z', '2026-12-26T23:30:00.000Z', { kind: 'impossible', last_home_at: '2026-12-27T04:00:00.000Z' })];
    expect(at('2026-12-27T03:00:00.000Z', { legs: l })).toBeNull();
    expect(at('2026-12-27T05:00:00.000Z', { legs: l })).toBe('2026-12-27T04:00:00.000Z');
  });
  it('arrival 23:58 Chicago, checked at 00:05 the next day, still gives the instant', () => {
    const l = [legs[0], leg('B', '', '2026-12-27T05:30:00.000Z', '2026-12-27T05:58:00.000Z')];
    expect(at('2026-12-27T06:05:00.000Z', { legs: l })).toBe('2026-12-27T05:58:00.000Z');
  });
});
