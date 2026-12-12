import { describe, expect, it } from 'vitest';
import { cohesionBlockers, impossibleAhead, savedPosition, type Position } from '../../src/lib/live/cohesion';
import { copy } from '../../src/lib/labels';
import type { Leg, Stop } from '../../src/lib/types';

const stops = [
  { id: 'a', order: 1, name: 'The Hop Haus' },
  { id: 'b', order: 2, name: 'The Second Round' },
  { id: 'c', order: 3, name: 'Berwyn Beer Hall' }
];
const rideable = [
  { fromStopId: 'a', toStopId: 'b', kind: 'walk' as const },
  { fromStopId: 'b', toStopId: 'c', kind: 'train' as const }
];
const at = (stopId: string): Position => ({ stopId, source: 'clock' });
const base = { stops, lastStationIds: ['c'] };

describe('cohesionBlockers', () => {
  it('passes a rideable plan', () => {
    expect(cohesionBlockers({ ...base, legs: rideable, position: at('b') })).toEqual([]);
  });

  it('names the leg that cannot be ridden and how to fix it', () => {
    const legs = [rideable[0], { fromStopId: 'b', toStopId: 'c', kind: 'impossible' as const }];
    expect(cohesionBlockers({ ...base, legs, position: at('a') })).toEqual([{
      code: 'impossible_leg',
      message: `${copy.blockNoTrain} The Second Round ${copy.blockTo} Berwyn Beer Hall. ${copy.blockHint}`
    }]);
  });

  it('reports every blocked leg from the position onward', () => {
    const legs = [
      { fromStopId: 'a', toStopId: 'b', kind: 'impossible' as const },
      { fromStopId: 'b', toStopId: 'c', kind: 'impossible' as const }
    ];
    expect(cohesionBlockers({ ...base, legs, position: at('a') })).toHaveLength(2);
  });

  it('names the start for an impossible opening leg', () => {
    const blockers = cohesionBlockers({ position: { stopId: null, source: 'before' }, lastStationIds: ['a'],
      stops: [{ id: 'a', order: 1, name: 'Alpha' }], legs: [{ fromStopId: '', toStopId: 'a', kind: 'impossible' }] });
    expect(blockers[0].message).toContain(`${copy.theStart} ${copy.blockTo} Alpha`);
  });

  describe('the run home', () => {
    const closing = { fromStopId: 'c', toStopId: '', kind: 'impossible' as const };
    const input = { ...base, legs: [...rideable, closing], position: at('b') };

    it('names the home station when the closing leg is impossible', () => {
      expect(cohesionBlockers({ ...input, homeName: 'Aurora' })).toEqual([{
        code: 'impossible_leg',
        message: `${copy.blockNoTrain} Berwyn Beer Hall ${copy.blockTo} Aurora. ${copy.blockHint}`
      }]);
    });

    it('falls back to the start wording without a home name', () => {
      expect(cohesionBlockers(input)[0].message).toContain(`${copy.blockTo} ${copy.theStart}.`);
    });

    it('says a train home after midnight is the problem, not a missing train', () => {
      const late = { ...closing, reason: 'after_midnight' };
      expect(cohesionBlockers({ ...input, legs: [...rideable, late], homeName: 'Aurora' })).toEqual([{
        code: 'impossible_leg',
        message: `${copy.runHomeMidnight} ${copy.blockHint}`
      }]);
    });
  });
});

describe('impossibleAhead', () => {
  const opening = { fromStopId: '', toStopId: 'a', kind: 'impossible' as const };
  const ab = { fromStopId: 'a', toStopId: 'b', kind: 'impossible' as const };
  const bc = { fromStopId: 'b', toStopId: 'c', kind: 'impossible' as const };
  const closing = { fromStopId: 'c', toStopId: '', kind: 'impossible' as const };

  it('before the crawl every impossible leg blocks, the opening leg too', () => {
    expect(impossibleAhead({ ...base, legs: [opening, ab, rideable[1]], position: { stopId: null, source: 'before' } })).toEqual([opening, ab]);
  });

  it('after the crawl nothing blocks', () => {
    expect(impossibleAhead({ ...base, legs: [opening, ab, closing], position: { stopId: null, source: 'after' } })).toEqual([]);
  });

  it('an impossible candidate leg behind the saved position does not block; one at or after it does', () => {
    expect(impossibleAhead({ ...base, legs: [opening, ab, bc], position: at('b') })).toEqual([bc]);
  });

  it('at any place of the last station an impossible run home does not block', () => {
    const grouped = { stops, lastStationIds: ['b', 'c'], legs: [bc, closing] };
    expect(impossibleAhead({ ...grouped, position: at('b') })).toEqual([bc]);
    expect(impossibleAhead({ ...grouped, position: at('c') })).toEqual([]);
    expect(impossibleAhead({ ...grouped, position: at('a') })).toEqual([bc, closing]);
  });

  it('off the event day (position null) every impossible leg blocks', () => {
    expect(impossibleAhead({ ...base, legs: [opening, ab, closing], position: null })).toEqual([opening, ab, closing]);
  });
});

describe('savedPosition', () => {
  const T = (min: number) => new Date(Date.UTC(2026, 11, 26, 18, min)).toISOString();
  const startAt = new Date(T(0));
  const savedStops = ['a', 'b', 'c'].map((id, i) => ({ id, order: i + 1, station_id: id, dwell_min: 30, walk_min: 5 })) as unknown as Stop[];
  const leg = (from: string, to: string, depart: number, arrive: number) =>
    ({ from_stop: from, to_stop: to, kind: 'train', ready_at: T(depart), depart_at: T(depart), arrive_at: T(arrive), segments: [] }) as unknown as Leg;
  const savedLegs = [leg('a', 'b', 30, 40), leg('b', 'c', 70, 80), leg('c', '', 110, 120)];
  const saved = { stops: savedStops, legs: savedLegs, startAt };
  const ids = ['a', 'b', 'c'];

  it('puts the crew where the saved plan\'s clock says, on the event day', () => {
    expect(savedPosition(saved, ids, new Date(T(45)), true)).toEqual({ stopId: 'b', source: 'clock' });
    expect(savedPosition(saved, ids, new Date(T(-5)), true)).toEqual({ stopId: null, source: 'before' });
    expect(savedPosition(saved, ids, new Date(T(130)), true)).toEqual({ stopId: null, source: 'after' });
  });

  it('a saved plan whose legs are being rewritten puts the crew before the crawl, so everything blocks', () => {
    // A recompute deletes every leg before writing the new ones: with b's leg out missing, the clock
    // would otherwise put every stop at the start and the crew past the end, and nothing would block.
    const midRewrite = { ...saved, legs: [savedLegs[0], savedLegs[2]] };
    expect(savedPosition(midRewrite, ids, new Date(T(45)), true)).toEqual({ stopId: null, source: 'before' });
    expect(savedPosition({ ...saved, legs: [] }, ids, new Date(T(45)), true)).toEqual({ stopId: null, source: 'before' });
    // The last stop's run home is not needed: nothing on the route comes after it.
    expect(savedPosition({ ...saved, legs: savedLegs.slice(0, 2) }, ids, new Date(T(45)), true)).toEqual({ stopId: 'b', source: 'clock' });
  });

  it('is null off the event day', () => {
    expect(savedPosition(saved, ids, new Date(T(45)), false)).toBeNull();
  });

  it('a removed position stop maps to the next surviving stop', () => {
    expect(savedPosition(saved, ['a', 'c'], new Date(T(45)), true)).toEqual({ stopId: 'c', source: 'clock' });
  });

  it('a replacement at the current position keeps its outbound leg in the Save gate', () => {
    const sv = ['a', 'x', 'z'].map((id, i) => ({ id, order: i + 1, station_id: id, dwell_min: 30, walk_min: 5 })) as unknown as Stop[];
    const old = { stops: sv, legs: [leg('a', 'x', 30, 40), leg('x', 'z', 70, 80), leg('z', '', 110, 120)], startAt };
    expect(savedPosition(old, ['a', 'x', 'z'], new Date(T(45)), true)).toEqual({ stopId: 'x', source: 'clock' });
    const position = savedPosition(old, ['a', 'y', 'z'], new Date(T(45)), true);
    expect(position).toEqual({ stopId: 'y', source: 'clock' });
    expect(impossibleAhead({ position, lastStationIds: ['z'],
      stops: ['a', 'y', 'z'].map((id, order) => ({ id, order, name: id })),
      legs: [{ fromStopId: 'y', toStopId: 'z', kind: 'impossible' }]
    })).toHaveLength(1);
  });

  it('an impossible candidate leg whose synthetic arrival is in the past still blocks', () => {
    // The crew is at stop b by the saved clock; the candidate's leg from b is impossible with an arrival long past.
    const position = savedPosition(saved, ids, new Date(T(45)), true);
    expect(position).toEqual(at('b'));
    const past = { fromStopId: 'b', toStopId: 'c', kind: 'impossible' as const, arriveAt: T(-600) };
    expect(impossibleAhead({ ...base, legs: [past], position })).toHaveLength(1);
    // Negative control: had the candidate's legs set the position, the crew would sit past b (that
    // leg's arrival is long gone) and the same impossible leg would be written off as history.
    const candidateLegs = [leg('a', 'b', 30, 40), { ...leg('b', 'c', 70, 80), kind: 'impossible', arrive_at: T(-600) } as Leg, leg('c', '', 110, 120)];
    const wrong = savedPosition({ stops: savedStops, legs: candidateLegs, startAt }, ids, new Date(T(45)), true);
    expect(wrong).not.toEqual(position);
    expect(impossibleAhead({ ...base, legs: [past], position: wrong })).toHaveLength(0);
  });
});
