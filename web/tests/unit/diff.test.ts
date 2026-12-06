import { describe, expect, it } from 'vitest';
import { bulletinKind, bulletinText, planDiff, type Change } from '../../src/lib/live/diff';

const stop = (id: string, order: number, name: string, dwell = 60, station = 'La Grange Road', station_id = station) =>
  ({ id, order, name, dwell_min: dwell, station_name: station, station_id });

const T = (m: number) => new Date(Date.UTC(2026, 11, 26, 20, m)).toISOString();
const legs = (...mins: number[]) => ['a', 'b', 'c', 'd'].slice(0, mins.length).map((id, i) => ({ from_stop: id, to_stop: 'next' + i, depart_at: T(mins[i]) }));

const before = {
  stops: [stop('a', 1, 'The Hop Haus'), stop('b', 2, 'The Second Round'), stop('c', 3, 'Berwyn Beer Hall', 60, 'Union Station')],
  legs: legs(10, 20, 30), picked: [] as string[]
};

describe('planDiff', () => {
  it('sees nothing in an unchanged plan', () => {
    expect(planDiff(before, before)).toEqual([]);
  });

  it('no position change kind exists', () => {
    // @ts-expect-error 'position' is no longer a Change kind
    const gone: Change = { kind: 'position', stopName: 'x' };
    expect(gone.kind).toBe('position');
    const moved = { ...before, stops: [before.stops[1], before.stops[0], before.stops[2]].map((s, i) => ({ ...s, order: i + 1 })) };
    expect(planDiff(before, moved).map((c) => c.kind)).toEqual(['reroute']);
  });

  it('reports a longer layover, with the train it is waiting for', () => {
    const after = { ...before, stops: [stop('a', 1, 'The Hop Haus', 120), before.stops[1], before.stops[2]] };
    expect(planDiff(before, { ...after, legs: legs(10, 44, 30), picked: ['b'] }))
      .toEqual([{ kind: 'hold', stopName: 'The Second Round', departAt: T(44) }]);
  });

  it('reports an annulled stop', () => {
    const after = { ...before, stops: [before.stops[0], stop('c', 2, 'Berwyn Beer Hall', 60, 'Union Station')] };
    expect(planDiff(before, after)).toEqual([{ kind: 'annul', stopName: 'The Second Round' }]);
  });

  it('reports an extra stop with its station', () => {
    const after = { ...before, stops: [...before.stops, stop('tmp_1', 4, 'Prairie Path Tap', 60, 'Wheaton')] };
    expect(planDiff(before, after)).toEqual([{ kind: 'extra', stopName: 'Prairie Path Tap', stationName: 'Wheaton' }]);
  });

  it('reports a reorder as a reroute naming what now comes after', () => {
    const after = { ...before, stops: [stop('b', 1, 'The Second Round'), stop('a', 2, 'The Hop Haus'), before.stops[2]] };
    expect(planDiff(before, after)).toEqual([{ kind: 'reroute', stopName: 'The Second Round', beforeName: 'The Hop Haus' }]);
  });
});

describe('planDiff holds per station visit', () => {
  const two = (dwellA = 30, dwellB = 30) => ({
    stops: [stop('a', 1, 'Pizza Barn', dwellA, 'Wheaton'), stop('b', 2, 'Tap Room', dwellB, 'Wheaton'), stop('c', 3, 'Beer Hall', 60, 'Union Station')],
    legs: legs(10, 20, 30), picked: [] as string[]
  });
  const base = two();

  it('a re-picked departure gives one Hold named for the visit\'s last place, with the new departure', () => {
    const after = { ...two(40, 30), legs: legs(10, 44, 54), picked: ['b'] };
    expect(planDiff(base, after)).toEqual([{ kind: 'hold', stopName: 'Tap Room', departAt: T(44) }]);
  });

  it('typed minutes with the same departure give no Hold', () => {
    expect(planDiff(base, { ...two(10, 50), legs: legs(10, 20, 30), picked: ['b'] })).toEqual([]);
  });

  it('adding a place gives Extra, no Hold', () => {
    const after = { stops: [...base.stops, stop('n', 4, 'New Bar', 0, 'Union Station')], legs: legs(10, 20, 30), picked: [] as string[] };
    expect(planDiff(base, after).map((c) => c.kind)).toEqual(['extra']);
  });

  it('a downstream visit whose train moved only because of an earlier pick gets no Hold', () => {
    const after = { ...two(), legs: legs(10, 44, 54), picked: ['b'] };
    expect(planDiff(base, after)).toEqual([{ kind: 'hold', stopName: 'Tap Room', departAt: T(44) }]);
    expect(planDiff(base, after).some((c) => c.kind === 'hold' && c.stopName === 'Beer Hall')).toBe(false);
  });

  it('a pick still gives its Hold when a place is added after the picked one', () => {
    const after = { stops: [base.stops[0], base.stops[1], stop('n', 3, 'New Bar', 0, 'Wheaton'), { ...base.stops[2], order: 4 }], legs: [...legs(10, 44, 54), { from_stop: 'n', to_stop: 'x', depart_at: T(44) }], picked: ['b'] };
    expect(planDiff(base, after)).toEqual([
      { kind: 'extra', stopName: 'New Bar', stationName: 'Wheaton' },
      { kind: 'hold', stopName: 'New Bar', departAt: T(44) }
    ]);
  });

  it('a pick still gives its Hold when the picked place is removed', () => {
    const after = { stops: [base.stops[0], { ...base.stops[2], order: 2 }], legs: [{ from_stop: 'a', to_stop: 'c', depart_at: T(44) }, ...legs(0, 0, 54).slice(2)], picked: ['a'] };
    expect(planDiff(base, after)).toEqual([
      { kind: 'annul', stopName: 'Tap Room' },
      { kind: 'hold', stopName: 'Pizza Barn', departAt: T(44) }
    ]);
  });

  it('an upstream pick plus typed minutes downstream gives one Hold, upstream only', () => {
    const after = { stops: [stop('a', 1, 'Pizza Barn', 30, 'Wheaton'), stop('b', 2, 'Tap Room', 30, 'Wheaton'), stop('c', 3, 'Beer Hall', 90, 'Union Station')], legs: legs(10, 44, 54), picked: ['b'] };
    expect(planDiff(base, after)).toEqual([{ kind: 'hold', stopName: 'Tap Room', departAt: T(44) }]);
  });

  it('a revisited station with picks on both visits gives two Holds', () => {
    const s = (dw: number[]) => [stop('a', 1, 'One', dw[0], 'Wheaton'), stop('b', 2, 'Two', 60, 'Berwyn'), stop('c', 3, 'Three', dw[1], 'Wheaton')];
    const b = { stops: s([60, 60]), legs: legs(10, 20, 30), picked: [] as string[] };
    const a = { stops: s([90, 90]), legs: legs(40, 50, 60), picked: ['a', 'c'] };
    expect(planDiff(b, a)).toEqual([
      { kind: 'hold', stopName: 'One', departAt: T(40) },
      { kind: 'hold', stopName: 'Three', departAt: T(60) }
    ]);
  });
});

describe('planDiff baseline (final review)', () => {
  // A and B at Wheaton (a walk between them), C at Union Station: the visit leaves on B's train.
  const walkThenTrain = {
    stops: [stop('a', 1, 'Pizza Barn', 30, 'Wheaton'), stop('b', 2, 'Tap Room', 30, 'Wheaton'), stop('c', 3, 'Beer Hall', 60, 'Union Station')],
    legs: [{ from_stop: 'a', to_stop: 'b', depart_at: T(10) }, { from_stop: 'b', to_stop: 'c', depart_at: T(20) }, { from_stop: 'c', to_stop: '', depart_at: T(30) }],
    picked: [] as string[]
  };
  const holds = (c: Change[]) => c.filter((x) => x.kind === 'hold');

  it('remove the last place, then pick: the baseline is the visit\'s old train, not the inner walk', () => {
    const after = { stops: [walkThenTrain.stops[0], { ...walkThenTrain.stops[2], order: 2 }],
      legs: [{ from_stop: 'a', to_stop: 'c', depart_at: T(10) }, { from_stop: 'c', to_stop: '', depart_at: T(30) }], picked: ['a'] };
    expect(holds(planDiff(walkThenTrain, after))).toEqual([{ kind: 'hold', stopName: 'Pizza Barn', departAt: T(10) }]);
  });

  it('move the inner place last, then pick: the baseline is the visit\'s old train', () => {
    const after = { stops: [{ ...walkThenTrain.stops[1], order: 1 }, { ...walkThenTrain.stops[0], order: 2 }, walkThenTrain.stops[2]],
      legs: [{ from_stop: 'b', to_stop: 'a', depart_at: T(5) }, { from_stop: 'a', to_stop: 'c', depart_at: T(10) }, { from_stop: 'c', to_stop: '', depart_at: T(30) }], picked: ['a'] };
    expect(holds(planDiff(walkThenTrain, after))).toEqual([{ kind: 'hold', stopName: 'Pizza Barn', departAt: T(10) }]);
  });

  it('the same instant spelled as a record and as a preview is no Hold', () => {
    const saved = { ...walkThenTrain, legs: walkThenTrain.legs.map((l) => ({ ...l, depart_at: l.depart_at.replace('T', ' ') })) };
    expect(saved.legs[1].depart_at).toBe('2026-12-26 20:20:00.000Z');
    expect(planDiff(saved, { ...walkThenTrain, picked: ['b'] })).toEqual([]);
  });

  it('a baseline parked without legs (an older editor) gives no Hold and does not throw', () => {
    const old = { stops: walkThenTrain.stops } as unknown as Parameters<typeof planDiff>[0];
    expect(planDiff(old, { ...walkThenTrain, legs: [{ from_stop: 'b', to_stop: 'c', depart_at: T(44) }], picked: ['b'] })).toEqual([]);
  });
});

describe('bulletinKind', () => {
  it('picks the most significant change', () => {
    expect(bulletinKind([{ kind: 'hold', stopName: 'x', departAt: null }, { kind: 'annul', stopName: 'y' }])).toBe('annul');
    expect(bulletinKind([{ kind: 'annul', stopName: 'y' }, { kind: 'reroute', stopName: 'z', beforeName: 'w' }])).toBe('reroute');
    expect(bulletinKind([])).toBe('message');
  });
});

describe('bulletinText', () => {
  it('writes one sentence per change, in the crew’s vocabulary', () => {
    const text = bulletinText([
      { kind: 'hold', stopName: 'The Hop Haus', departAt: '2026-12-26T20:44:00.000Z' },
      { kind: 'annul', stopName: 'Berwyn Beer Hall' },
      { kind: 'extra', stopName: 'Prairie Path Tap', stationName: 'Wheaton' },
      { kind: 'reroute', stopName: 'The Second Round', beforeName: 'The Hop Haus' }
    ]);
    expect(text).toBe(
      'Holding at The Hop Haus until the 2:44 PM. ' +
      'Berwyn Beer Hall is annulled. Extra stop: Prairie Path Tap, Wheaton. ' +
      'Rerouted: The Second Round before The Hop Haus.'
    );
  });

  it('holds without a train when no departure is known', () => {
    expect(bulletinText([{ kind: 'hold', stopName: 'The Hop Haus', departAt: null }]))
      .toBe('Staying longer at The Hop Haus.');
  });
});
