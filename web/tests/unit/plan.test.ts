import { describe, expect, it } from 'vitest';
import { journeysByBoard, lastTrainHome, nextTrips, planLeg, recomputeLegs, type StopInput } from '../../src/lib/metra/plan';
import { fixtureSchedule } from '../fixtures/loadFixture';
import { spreadTotal } from '../../src/lib/dwell';

const s = fixtureSchedule();
const D = '2026-12-26';

describe('nextTrips', () => {
  it('lists departures after a time, in order, with arrival at the destination', () => {
    const trips = nextTrips(s, 'ELMHURST', 'WHEATON', 660, D);
    expect(trips.map((t) => [t.tripId, t.dep, t.arr])).toEqual([['UW1', 670, 690], ['UW3', 790, 810], ['UW5', 905, 922]]);
    expect(trips[0]).toMatchObject({ routeId: 'UP-W', headsign: 'Geneva', from: 'ELMHURST', to: 'WHEATON' });
  });
  it('includes calendar_dates extras and trips past midnight', () => {
    expect(nextTrips(s, 'ELMHURST', 'WHEATON', 1000, D).map((t) => t.tripId)).toEqual(['UW13', 'UW7', 'UW9']);
    expect(nextTrips(s, 'OTC', 'GENEVA', 1440, D)[0]).toMatchObject({ tripId: 'UW9', dep: 1480, arr: 1550 });
  });
  it('is express-aware: a trip must stop at both stations', () => {
    expect(nextTrips(s, 'OAKPARK', 'GENEVA', 840, D)[0].tripId).toBe('UW13');
  });
  it('respects direction', () => {
    expect(nextTrips(s, 'WHEATON', 'ELMHURST', 600, D)[0]).toMatchObject({ tripId: 'UW2', dep: 645, arr: 665 });
  });
  it('excludes services not running that day', () => {
    expect(nextTrips(s, 'OTC', 'GENEVA', 500, D)[0].tripId).toBe('UW1');
    expect(nextTrips(s, 'OTC', 'GENEVA', 500, '2026-12-28')[0].tripId).toBe('UW11');
    expect(nextTrips(s, 'ELMHURST', 'WHEATON', 0, '2026-12-27')).toEqual([]);
  });
  it('returns nothing for the same station or a missing station', () => {
    expect(nextTrips(s, 'OTC', 'OTC', 0, D)).toEqual([]);
    expect(nextTrips(s, 'OTC', 'NOWHERE', 0, D)).toEqual([]);
  });
});

describe('planLeg', () => {
  it('same station is a zero-minute walk', () => {
    expect(planLeg(s, 'WHEATON', 'WHEATON', 900, D)).toEqual({ kind: 'walk', segments: [{ kind: 'walk', minutes: 0, from: 'WHEATON', to: 'WHEATON' }], departMin: 900, arriveMin: 900 });
  });
  it('downtown terminals are a six-minute walk', () => {
    expect(planLeg(s, 'OTC', 'CUS', 900, D)).toMatchObject({ kind: 'walk', departMin: 900, arriveMin: 906, segments: [{ kind: 'walk', minutes: 6 }] });
  });
  it('takes the first direct train', () => {
    const leg = planLeg(s, 'ELMHURST', 'WHEATON', 660, D);
    expect(leg.kind).toBe('train');
    expect(leg.segments).toHaveLength(1);
    expect(leg).toMatchObject({ departMin: 670, arriveMin: 690 });
  });
  it('transfers downtown between lines, walking between OTC and Union', () => {
    const leg = planLeg(s, 'ELMHURST', 'NAPERVILLE', 660, D);
    expect(leg.kind).toBe('train');
    expect(leg.segments.map((x) => (x.kind === 'train' ? x.tripId : `walk${x.minutes}`))).toEqual(['UW2', 'walk6', 'BN1']);
    expect(leg).toMatchObject({ departMin: 665, arriveMin: 800 });
    const back = planLeg(s, 'NAPERVILLE', 'ELMHURST', 600, D);
    expect(back.segments.map((x) => (x.kind === 'train' ? x.tripId : `walk${x.minutes}`))).toEqual(['BN2', 'walk6', 'UW5']);
    expect(back.arriveMin).toBe(905);
  });
  it('rides to the other downtown terminal and walks across when the destination is downtown', () => {
    const leg = planLeg(s, 'ELMHURST', 'CUS', 660, D);
    expect(leg.kind).toBe('train');
    expect(leg.segments.map((x) => (x.kind === 'train' ? x.tripId : `walk${x.minutes}`))).toEqual(['UW2', 'walk6']);
    expect(leg.segments[0]).toMatchObject({ kind: 'train', dep: 665, arr: 695, to: 'OTC' });
    expect(leg.segments[1]).toMatchObject({ kind: 'walk', from: 'OTC', to: 'CUS' });
    expect(leg).toMatchObject({ departMin: 665, arriveMin: 701 });
    const back = planLeg(s, 'NAPERVILLE', 'OTC', 600, D);
    expect(back.segments.map((x) => (x.kind === 'train' ? x.tripId : `walk${x.minutes}`))).toEqual(['BN2', 'walk6']);
    expect(back).toMatchObject({ kind: 'train', departMin: 725, arriveMin: 781 });
  });

  it('walks across downtown first to catch a train from the other terminal', () => {
    // departMin is the moment the walk starts, i.e. the at-station time passed in.
    const leg = planLeg(s, 'CUS', 'GENEVA', 600, D);
    expect(leg.kind).toBe('train');
    expect(leg.segments.map((x) => (x.kind === 'train' ? x.tripId : `walk${x.minutes}`))).toEqual(['walk6', 'UW1']);
    expect(leg.segments[0]).toMatchObject({ kind: 'walk', from: 'CUS', to: 'OTC' });
    expect(leg.segments[1]).toMatchObject({ kind: 'train', dep: 640, arr: 710 });
    expect(leg).toMatchObject({ departMin: 600, arriveMin: 710 });
    expect(planLeg(s, 'OTC', 'NAPERVILLE', 600, D)).toMatchObject({ kind: 'train', departMin: 600, arriveMin: 800 });
  });

  it('is impossible after the last train', () => {
    expect(planLeg(s, 'GENEVA', 'ELMHURST', 1400, D)).toEqual({ kind: 'impossible', segments: [], departMin: 1400, arriveMin: 1400 });
  });
});

describe('recomputeLegs', () => {
  it('chains stops with dwell and walk times', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 660 }, [
      { id: 'c', order: 3, station_id: 'WHEATON', dwell_min: 30, walk_min: 3 },
      { id: 'a', order: 1, station_id: 'ELMHURST', dwell_min: 60, walk_min: 5 },
      { id: 'd', order: 4, station_id: 'GENEVA', dwell_min: 30, walk_min: 4 },
      { id: 'b', order: 2, station_id: 'WHEATON', dwell_min: 90, walk_min: 8 }
    ]);
    // a: target 660+60+5 = 725 snaps to UW1 at 670 (55 away) over UW3 at 790 (65). b+c (Wheaton):
    // arrive 698, target 698+120+11+3 = 832 snaps to UW3 at 810; V = 810-698-11-3 = 98, b keeps its own 90.
    expect(legs.map((l) => [l.fromStopId, l.toStopId, l.kind, l.readyMin, l.departMin, l.arriveMin])).toEqual([
      ['a', 'b', 'train', 665, 670, 698],
      ['b', 'c', 'walk', 788, 796, 799],
      ['c', 'd', 'train', 807, 810, 834]
    ]);
    expect(legs[0].segments[0]).toMatchObject({ kind: 'train', tripId: 'UW1' });
    expect(legs[2].segments[0]).toMatchObject({ kind: 'train', tripId: 'UW3' });
  });
  it('marks impossible legs and keeps going', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 1380 }, [
      { id: 'a', order: 1, station_id: 'GENEVA', dwell_min: 60, walk_min: 2 },
      { id: 'b', order: 2, station_id: 'ELMHURST', dwell_min: 10, walk_min: 2 },
      { id: 'c', order: 3, station_id: 'ELMHURST', dwell_min: 10, walk_min: 1 }
    ]);
    expect(legs[0]).toMatchObject({ kind: 'impossible', readyMin: 1440, departMin: 1442, arriveMin: 1444, segments: [] });
    expect(legs[1]).toMatchObject({ kind: 'walk', readyMin: 1454, arriveMin: 1457 });
  });
  it('returns no legs for fewer than two stops', () => {
    expect(recomputeLegs(s, { date: D, startMin: 660 }, [{ id: 'a', order: 1, station_id: 'OTC', dwell_min: 60, walk_min: 1 }])).toEqual([]);
  });
});

describe('recomputeLegs from the start time', () => {
  // NAPERVILLE -> LAGRANGE -> CUS, the crawl starting at 11:00. There are no check-in anchors
  // (spec 2026-12-05-station-stay, Part A): the plan is always from the start time.
  const stops = [
    { id: 's1', order: 1, station_id: 'NAPERVILLE', dwell_min: 30, walk_min: 5 },
    { id: 's2', order: 2, station_id: 'LAGRANGE', dwell_min: 60, walk_min: 5 },
    { id: 's3', order: 3, station_id: 'CUS', dwell_min: 60, walk_min: 4 }
  ];

  it('plans from the start time', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 660 }, stops);
    // leg 1 snaps to BN2 out of Naperville at 12:05 (the 30 min layover stretches to 60), reaching
    // La Grange at 12:30 plus a 5 min walk.
    expect(legs[0]).toMatchObject({ kind: 'train', readyMin: 720, departMin: 725, arriveMin: 755 });
    // leg 2 is then too late for BN2 at La Grange (12:30): BN4 at 14:30 is the only train.
    expect(legs[1]).toMatchObject({ kind: 'train', readyMin: 865, departMin: 870, arriveMin: 899 });
  });
});

describe('recomputeLegs with a start station', () => {
  const stops = [
    { id: 's1', order: 1, station_id: 'LAGRANGE', dwell_min: 60, walk_min: 5 },
    { id: 's2', order: 2, station_id: 'CUS', dwell_min: 60, walk_min: 4 }
  ];

  it('rides from the start station to stop 1 before anything else', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 660, startStation: 'NAPERVILLE' }, stops);
    // BN2 leaves Naperville 12:05, La Grange 12:30, plus the 5 min walk.
    expect(legs[0]).toMatchObject({ fromStopId: '', toStopId: 's1', kind: 'train', readyMin: 660, departMin: 725, arriveMin: 755 });
    expect(legs[0].segments[0]).toMatchObject({ kind: 'train', tripId: 'BN2', from: 'NAPERVILLE' });
    // Stop 1 then targets the platform at 13:40; BN4 at 14:30 is the only train, CUS 14:55 (+4).
    expect(legs[1]).toMatchObject({ fromStopId: 's1', toStopId: 's2', readyMin: 865, departMin: 870, arriveMin: 899 });
  });

  it('is a walk when stop 1 is at the start station', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 660, startStation: 'LAGRANGE' }, stops);
    expect(legs[0]).toMatchObject({ fromStopId: '', toStopId: 's1', kind: 'walk', readyMin: 660, arriveMin: 665 });
  });

  it('is impossible with no train, and stop 1 is then reached at Start plus its walk', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 1380, startStation: 'NAPERVILLE' }, stops);
    expect(legs[0]).toMatchObject({ fromStopId: '', kind: 'impossible', arriveMin: 1385 });
  });

  it('plans an opening leg even for a single stop', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 660, startStation: 'NAPERVILLE' }, [stops[0]]);
    expect(legs).toHaveLength(2); // the opening leg and the run home
    expect(legs[0]).toMatchObject({ fromStopId: '', toStopId: 's1', arriveMin: 755 });
    expect(legs[1]).toMatchObject({ fromStopId: 's1', toStopId: '' });
  });

  it('adds nothing without a start station', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 660 }, stops);
    expect(legs.map((l) => l.fromStopId)).toEqual(['s1']);
  });
});

describe('recomputeLegs: the run home', () => {
  const stops = [
    { id: 's1', order: 1, station_id: 'ELMHURST', dwell_min: 30, walk_min: 5 },
    { id: 's2', order: 2, station_id: 'WHEATON', dwell_min: 20, walk_min: 4 }
  ];
  const run = (over: Partial<Parameters<typeof recomputeLegs>[1]>, st = stops) =>
    recomputeLegs(s, { date: D, startMin: 600, startStation: 'OTC', ...over }, st);

  it('adds a run home from the last stop to the start station', () => {
    const legs = run({});
    expect(legs).toHaveLength(3);
    // s1 reached at 11:14, s2 at 13:34 (UW3 810 + walk 4), so ready 834; UW6 leaves Wheaton 16:45, reaches OTC 17:35.
    expect(legs[2]).toMatchObject({ fromStopId: 's2', toStopId: '', kind: 'train', readyMin: 834, departMin: 1005, arriveMin: 1055 });
    expect(legs[2].arriveMin).toBe((legs[2].segments[0] as { arr: number }).arr);
    expect(legs[2].reason).toBeUndefined();
  });
  it('plans nothing home without a start station', () => {
    const legs = run({ startStation: null });
    expect(legs).toHaveLength(stops.length - 1);
  });
  it('has no legs for no stops', () => {
    expect(run({}, [])).toEqual([]);
  });
  it('is a walk when the last stop is at the start station', () => {
    const legs = run({ startStation: 'WHEATON' });
    expect(legs[legs.length - 1]).toMatchObject({ fromStopId: 's2', toStopId: '', kind: 'walk', readyMin: 834, arriveMin: 834 + 4 });
  });
  it('is impossible when no train is left, with no reason', () => {
    const late = [stops[0], { ...stops[1], dwell_min: 600 }];
    const leg = run({}, late).pop()!;
    expect(leg).toMatchObject({ kind: 'impossible', segments: [], readyMin: 1414, arriveMin: 1418 });
    expect(leg.departMin).toBe(leg.arriveMin);
    expect(leg.reason).toBeUndefined();
  });
  it('is impossible when the train home arrives after midnight', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 1300, startStation: 'GENEVA' }, [{ id: 'a', order: 1, station_id: 'OTC', dwell_min: 10, walk_min: 2 }]);
    expect(legs[1]).toMatchObject({ fromStopId: 'a', toStopId: '', kind: 'impossible', segments: [], reason: 'after_midnight', readyMin: 1427, arriveMin: 1429 });
  });
  it('walking home at midnight is impossible', () => {
    const at = (dwell: number) => recomputeLegs(s, { date: D, startMin: 1000, startStation: 'OTC' }, [{ id: 'a', order: 1, station_id: 'OTC', dwell_min: dwell, walk_min: 10 }]).pop()!;
    expect(at(420)).toMatchObject({ kind: 'impossible', reason: 'after_midnight' });
    expect(at(419)).toMatchObject({ kind: 'walk', arriveMin: 1439 });
    expect(at(419).reason).toBeUndefined();
  });
  it('takes a later express home that beats midnight when the first train home misses it', () => {
    // A synthetic late night: the local leaves first but arrives after midnight; the express leaves
    // ten minutes later and is home by 23:50. Only the closing leg looks past the first departure.
    const svc = { days: [true, true, true, true, true, true, true], start: '20260101', end: '20271231' };
    const late: typeof s = {
      ...s, services: new Map([['LATE', svc]]), exceptions: new Map(),
      trips: [
        { id: 'LOCAL', routeId: 'BNSF', serviceId: 'LATE', directionId: 0, headsign: 'Aurora',
          stops: [{ stopId: 'HOMEA', arr: 1380, dep: 1380, seq: 1 }, { stopId: 'HOMEB', arr: 1445, dep: 1445, seq: 2 }] },
        { id: 'EXPRESS', routeId: 'BNSF', serviceId: 'LATE', directionId: 0, headsign: 'Aurora',
          stops: [{ stopId: 'HOMEA', arr: 1390, dep: 1390, seq: 1 }, { stopId: 'HOMEB', arr: 1430, dep: 1430, seq: 2 }] }
      ]
    };
    const legs = recomputeLegs(late, { date: D, startMin: 1370, startStation: 'HOMEB' },
      [{ id: 'a', order: 1, station_id: 'HOMEA', dwell_min: 5, walk_min: 2 }]);
    expect(legs[legs.length - 1]).toMatchObject({ fromStopId: 'a', toStopId: '', kind: 'train', departMin: 1390, arriveMin: 1430 });
    expect(legs[legs.length - 1].reason).toBeUndefined();
    expect((legs[legs.length - 1].segments[0] as { tripId: string }).tripId).toBe('EXPRESS');
    // Other legs keep planLeg's first-departure rule.
    expect(planLeg(late, 'HOMEA', 'HOMEB', 1375, D)).toMatchObject({ departMin: 1380, arriveMin: 1445 });
  });
  it('stays impossible after midnight when no later train beats it either', () => {
    const svc = { days: [true, true, true, true, true, true, true], start: '20260101', end: '20271231' };
    const late: typeof s = {
      ...s, services: new Map([['LATE', svc]]), exceptions: new Map(),
      trips: [
        { id: 'LOCAL', routeId: 'BNSF', serviceId: 'LATE', directionId: 0, headsign: 'Aurora',
          stops: [{ stopId: 'HOMEA', arr: 1380, dep: 1380, seq: 1 }, { stopId: 'HOMEB', arr: 1445, dep: 1445, seq: 2 }] },
        { id: 'LATER', routeId: 'BNSF', serviceId: 'LATE', directionId: 0, headsign: 'Aurora',
          stops: [{ stopId: 'HOMEA', arr: 1400, dep: 1400, seq: 1 }, { stopId: 'HOMEB', arr: 1450, dep: 1450, seq: 2 }] }
      ]
    };
    const legs = recomputeLegs(late, { date: D, startMin: 1370, startStation: 'HOMEB' },
      [{ id: 'a', order: 1, station_id: 'HOMEA', dwell_min: 5, walk_min: 2 }]);
    expect(legs[legs.length - 1]).toMatchObject({ kind: 'impossible', reason: 'after_midnight' });
    // Neither train home is offered as a choice: both land after midnight.
    expect(legs[legs.length - 1].choices).toEqual([]);
  });
});

describe('the night always ends: the last train home', () => {
  const svc = { days: [true, true, true, true, true, true, true], start: '20260101', end: '20271231' };
  const trip = (id: string, ...stops: [string, number][]) =>
    ({ id, routeId: 'BNSF', serviceId: 'LATE', directionId: 0, headsign: 'Aurora', stops: stops.map(([stopId, t], i) => ({ stopId, arr: t, dep: t, seq: i + 1 })) });
  const sched = (...trips: ReturnType<typeof trip>[]): typeof s => ({ ...s, services: new Map([['LATE', svc]]), exceptions: new Map(), trips });
  const closingAt = (sc: typeof s, date: string, startMin: number, home: string, station: string, dwell = 5) =>
    recomputeLegs(sc, { date, startMin, startStation: home }, [{ id: 'a', order: 1, station_id: station, dwell_min: dwell, walk_min: 2 }]).pop()!;

  const wheaton = (dwell: number) => recomputeLegs(s, { date: D, startMin: 600, startStation: 'OTC' }, [
    { id: 's1', order: 1, station_id: 'ELMHURST', dwell_min: 30, walk_min: 5 },
    { id: 's2', order: 2, station_id: 'WHEATON', dwell_min: dwell, walk_min: 4 }
  ]).pop()!;
  it('records the last train home when none is left: UW8 reaches Ogilvie at 23:35', () => {
    // At Wheaton's platform at 23:28, after UW8 left (22:45) but before it gets in.
    const leg = wheaton(590);
    expect(leg).toMatchObject({ kind: 'impossible', arriveMin: 1408, lastHomeMin: 1415 });
    expect(leg.reason).toBeUndefined();
    expect(lastTrainHome(s, 'WHEATON', 'OTC', D)).toBe(1415);
  });
  it('never ends the night before the crew reaches the last stop\'s station', () => {
    // At the platform at 23:38: UW8 got home at 23:35, so the night ends on reaching the station.
    expect(wheaton(600)).toMatchObject({ kind: 'impossible', arriveMin: 1418, lastHomeMin: 1418 });
  });
  it('after midnight, the last train home is the latest one arriving before midnight (UW7, 23:50), not UW9', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 1300, startStation: 'GENEVA' }, [{ id: 'a', order: 1, station_id: 'OTC', dwell_min: 10, walk_min: 2 }]);
    expect(legs[1]).toMatchObject({ kind: 'impossible', reason: 'after_midnight', lastHomeMin: 1430 });
  });
  it('a day with no service ends when the crew reaches the station', () => {
    expect(lastTrainHome(s, 'WHEATON', 'OTC', '2026-12-27')).toBeNull();
    const leg = closingAt(s, '2026-12-27', 600, 'OTC', 'WHEATON', 30);
    expect(leg.kind).toBe('impossible');
    expect(leg.lastHomeMin).toBe(leg.arriveMin);
    expect(leg.lastHomeMin).toBe(634);
  });
  it('a slower local overtaken by an express still counts: the latest arrival wins', () => {
    const sc = sched(trip('LOCAL', ['HOMEA', 1290], ['HOMEB', 1380]), trip('EXPRESS', ['HOMEA', 1300], ['HOMEB', 1350]));
    // The dominance filter the train choices use would keep only the express.
    expect(journeysByBoard(sc, 'HOMEA', 'HOMEB', 0, 1440, D).map((j) => j.arriveMin)).toEqual([1350]);
    expect(lastTrainHome(sc, 'HOMEA', 'HOMEB', D)).toBe(1380);
    // At the platform at 1309: both trains have left, the local is still on its way.
    expect(closingAt(sc, D, 1300, 'HOMEB', 'HOMEA')).toMatchObject({ kind: 'impossible', arriveMin: 1309, lastHomeMin: 1380 });
  });
  it('a transfer downtown that lands later than any direct train wins', () => {
    const sc = sched(
      trip('DIRECT', ['FARA', 1200], ['HOMEB', 1260]),
      trip('IN', ['FARA', 1250], ['OTC', 1280]),
      trip('OUT1', ['CUS', 1300], ['HOMEB', 1350]),
      trip('OUT2', ['CUS', 1310], ['HOMEB', 1400]),
      trip('OWL', ['CUS', 1420], ['HOMEB', 1445])
    );
    // IN, the walk to Union, then OUT2: not the soonest connection, but the latest home before midnight.
    expect(lastTrainHome(sc, 'FARA', 'HOMEB', D)).toBe(1400);
    expect(closingAt(sc, D, 1300, 'HOMEB', 'FARA')).toMatchObject({ kind: 'impossible', lastHomeMin: 1400 });
    // Train then the walk across downtown: UW8 reaches Ogilvie at 23:35, Union six minutes later.
    expect(lastTrainHome(s, 'ELMHURST', 'CUS', D)).toBe(1421);
  });
  it('is never set on a run home that works', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 600, startStation: 'OTC' }, [{ id: 's1', order: 1, station_id: 'ELMHURST', dwell_min: 30, walk_min: 5 }]);
    expect(legs.pop()).not.toHaveProperty('lastHomeMin');
  });
  it('walking home: before midnight a walk, past it impossible and ending at the walk\'s arrival', () => {
    const at = (dwell: number) => recomputeLegs(s, { date: D, startMin: 1000, startStation: 'CUS' }, [{ id: 'a', order: 1, station_id: 'OTC', dwell_min: dwell, walk_min: 10 }]).pop()!;
    // Ogilvie at 1000 + 6 + 10, the venue walk back makes the station 1026 + dwell; the walk to Union adds 6.
    const ok = at(407);
    expect(ok).toMatchObject({ kind: 'walk', arriveMin: 1439 });
    expect(ok).not.toHaveProperty('lastHomeMin');
    expect(at(410)).toMatchObject({ kind: 'impossible', reason: 'after_midnight', lastHomeMin: 1442 });
  });
});

describe('journeysByBoard', () => {
  const boards = (from: string, to: string, a: number, b: number) => journeysByBoard(s, from, to, a, b, D).map((j) => j.boardMin);
  const shape = (j: { segments: { kind: string; minutes?: number; tripId?: string }[] }) =>
    j.segments.map((x) => (x.kind === 'train' ? x.tripId : `walk${x.minutes}`));

  it('lists every train out by board minute', () => {
    expect(boards('ELMHURST', 'WHEATON', 600, 1000)).toEqual([670, 790, 905]);
  });
  it('drops a journey a later-boarding one arrives no later than', () => {
    // UW2 to OTC at 665 then UW3 reaches Wheaton at 810, as UW3 boarded at 790 does; UW4 at 785
    // then UW5 reaches it at 922, as UW5 boarded at 905 does.
    const b = boards('ELMHURST', 'WHEATON', 600, 1000);
    expect(b).not.toContain(665);
    expect(b).not.toContain(785);
  });
  it('boards a walk-then-train at the walk start', () => {
    const first = journeysByBoard(s, 'CUS', 'GENEVA', 600, 700, D)[0];
    expect(first).toMatchObject({ kind: 'train', boardMin: 634, departMin: 634, arriveMin: 710 });
    expect(shape(first)).toEqual(['walk6', 'UW1']);
  });
  it('keeps the first train out even when its plan is a transfer', () => {
    const [j] = journeysByBoard(s, 'ELMHURST', 'NAPERVILLE', 600, 700, D);
    expect(j).toMatchObject({ boardMin: 665, departMin: 665, arriveMin: 800 });
    expect(shape(j)).toEqual(['UW2', 'walk6', 'BN1']);
  });
  it('a transfer takes the earliest-arriving connection, not the first one', () => {
    const svc = { days: [true, true, true, true, true, true, true], start: '20260101', end: '20271231' };
    const trip = (id: string, a: string, dep: number, b: string, arr: number) => ({ id, routeId: id, serviceId: 'X', directionId: 0, headsign: b,
      stops: [{ stopId: a, arr: dep, dep, seq: 1 }, { stopId: b, arr, dep: arr, seq: 2 }] });
    // In at 620; the local leaves at 630 and lands at 700, the express leaves at 640 and lands at 680.
    const tiny: typeof s = { ...s, services: new Map([['X', svc]]), exceptions: new Map(),
      trips: [trip('IN', 'A', 600, 'OTC', 620), trip('LOCAL', 'OTC', 630, 'B', 700), trip('EXPRESS', 'OTC', 640, 'B', 680)] };
    expect(planLeg(tiny, 'A', 'B', 590, D)).toMatchObject({ departMin: 600, arriveMin: 680 });
    expect(journeysByBoard(tiny, 'A', 'B', 590, 700, D)[0]).toMatchObject({ boardMin: 600, arriveMin: 680 });
  });
  it('is empty for walk-only pairs', () => {
    expect(journeysByBoard(s, 'WHEATON', 'WHEATON', 600, 1000, D)).toEqual([]);
    expect(journeysByBoard(s, 'OTC', 'CUS', 600, 1000, D)).toEqual([]);
    expect(journeysByBoard(s, 'CUS', 'OTC', 600, 1000, D)).toEqual([]);
  });
});

describe('recomputeLegs: one layover per station', () => {
  const two = (dwell: number): StopInput[] => [
    { id: 'a', order: 1, station_id: 'ELMHURST', dwell_min: dwell, walk_min: 0 },
    { id: 'b', order: 2, station_id: 'WHEATON', dwell_min: 60, walk_min: 0 }
  ];
  const pair: StopInput[] = [
    { id: 'a1', order: 1, station_id: 'ELMHURST', dwell_min: 30, walk_min: 0 },
    { id: 'a2', order: 2, station_id: 'ELMHURST', dwell_min: 90, walk_min: 0 },
    { id: 'b', order: 3, station_id: 'WHEATON', dwell_min: 60, walk_min: 0 }
  ];

  it('snaps to the nearest train', () => {
    expect(recomputeLegs(s, { date: D, startMin: 600 }, two(60))[0]).toMatchObject({ fromStopId: 'a', toStopId: 'b', departMin: 670, readyMin: 670 });
    expect(recomputeLegs(s, { date: D, startMin: 600 }, two(120))[0]).toMatchObject({ departMin: 670 }); // 50 vs 70
    expect(recomputeLegs(s, { date: D, startMin: 600 }, two(130))[0]).toMatchObject({ departMin: 790 }); // 60/60 -> later
  });
  it('choices carry the total that lands on each train', () => {
    // Window [600, 660 + 180 = 840].
    const [leg] = recomputeLegs(s, { date: D, startMin: 600 }, two(60));
    expect(leg.choices!.map((c) => [c.total, c.departMin])).toEqual([[70, 670], [190, 790]]);
    expect(leg.choices!.map((c) => c.boardMin)).toEqual([670, 790]);
  });
  it('the station total is the sum of its stops', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 600 }, pair);
    expect(legs.map((l) => [l.fromStopId, l.toStopId, l.kind, l.readyMin, l.departMin, l.arriveMin])).toEqual([
      ['a1', 'a2', 'walk', 630, 630, 630], // a1 keeps its own 30; a2 takes the rest
      ['a2', 'b', 'train', 670, 670, 690]
    ]);
    expect(legs[0].choices).toBeUndefined();
  });
  it('inner venues keep their own minutes, the last venue takes the rest', () => {
    // W = (2+3) + (3+5) = 13, walk_l 5: target 678 snaps to 670, V = 670 - 600 - 13 - 5 = 52 over
    // three venues: the inner two keep 10 each and the last takes 32.
    const legs = recomputeLegs(s, { date: D, startMin: 600 }, [
      { id: 'a1', order: 1, station_id: 'ELMHURST', dwell_min: 10, walk_min: 2 },
      { id: 'a2', order: 2, station_id: 'ELMHURST', dwell_min: 10, walk_min: 3 },
      { id: 'a3', order: 3, station_id: 'ELMHURST', dwell_min: 40, walk_min: 5 },
      { id: 'b', order: 4, station_id: 'WHEATON', dwell_min: 60, walk_min: 0 }
    ]);
    expect(legs.map((l) => [l.readyMin, l.departMin, l.arriveMin])).toEqual([[610, 612, 615], [625, 628, 633], [665, 670, 690]]);
  });
  it('inner legs leave each venue after its own dwell_min', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 600 }, [
      { id: 'a', order: 1, station_id: 'ELMHURST', dwell_min: 30, walk_min: 5 },
      { id: 'b', order: 2, station_id: 'ELMHURST', dwell_min: 50, walk_min: 5 },
      { id: 'c', order: 3, station_id: 'WHEATON', dwell_min: 60, walk_min: 0 }
    ]);
    expect(legs[0]).toMatchObject({ fromStopId: 'a', toStopId: 'b', readyMin: 600 + 30 }); // arrival at a is 600
  });
  it('inner venues are compressed from the latest backwards when the train leaves earlier than typed', () => {
    // S = 610, T = 90, target 700 snaps to the 670 train, 30 early: V = 60 for 80 typed inner minutes, so b gives up 20.
    const stops: StopInput[] = [
      { id: 'a', order: 1, station_id: 'ELMHURST', dwell_min: 40, walk_min: 0 },
      { id: 'b', order: 2, station_id: 'ELMHURST', dwell_min: 40, walk_min: 0 },
      { id: 'c', order: 3, station_id: 'ELMHURST', dwell_min: 10, walk_min: 0 },
      { id: 'd', order: 4, station_id: 'WHEATON', dwell_min: 60, walk_min: 0 }
    ];
    const legs = recomputeLegs(s, { date: D, startMin: 610 }, stops);
    expect(legs.map((l) => l.readyMin)).toEqual([650, 670, 670]); // a keeps 40; c (inner, 10) gives up all 10 and b, before it, the other 20; d is the last venue and takes the rest
    expect(legs[2]).toMatchObject({ fromStopId: 'c', departMin: 670 });
    for (let i = 1; i < legs.length; i++) expect(legs[i].readyMin).toBeGreaterThanOrEqual(legs[i - 1].readyMin);
    expect(stops.map((v) => v.dwell_min)).toEqual([40, 40, 10, 60]); // typed minutes are never rewritten
  });
  it('compression spills across several inner venues: a cut after b reaches 0 comes off a', () => {
    // S = 640, T = 60, target 700 snaps to the 670 train: V = 30 for 60 typed inner minutes, so c and b
    // give up their 10 each and a gives up the last 10 of the 30 excess (a keeps 30).
    const legs = recomputeLegs(s, { date: D, startMin: 640 }, [
      { id: 'a', order: 1, station_id: 'ELMHURST', dwell_min: 40, walk_min: 0 },
      { id: 'b', order: 2, station_id: 'ELMHURST', dwell_min: 10, walk_min: 0 },
      { id: 'c', order: 3, station_id: 'ELMHURST', dwell_min: 10, walk_min: 0 },
      { id: 'd', order: 4, station_id: 'ELMHURST', dwell_min: 0, walk_min: 0 },
      { id: 'e', order: 5, station_id: 'WHEATON', dwell_min: 60, walk_min: 0 }
    ]);
    expect(legs.map((l) => l.readyMin)).toEqual([670, 670, 670, 670]); // a keeps 30 of its 40; b and c keep nothing
    expect(legs[3]).toMatchObject({ fromStopId: 'd', toStopId: 'e', departMin: 670 });
  });
  it('a venue budget of 0 minutes cuts every inner venue to nothing', () => {
    // The 670 train is the earliest reachable (S = 670): V = 0, so the typed 30 minutes all go.
    // (The budget cannot go below 0: boards start at the earliest reachable minute.)
    const legs = recomputeLegs(s, { date: D, startMin: 670 }, [
      { id: 'a', order: 1, station_id: 'ELMHURST', dwell_min: 30, walk_min: 0 },
      { id: 'b', order: 2, station_id: 'ELMHURST', dwell_min: 0, walk_min: 0 },
      { id: 'c', order: 3, station_id: 'WHEATON', dwell_min: 60, walk_min: 0 }
    ]);
    expect(legs[0]).toMatchObject({ fromStopId: 'a', readyMin: 670, arriveMin: 670 });
    expect(legs[1]).toMatchObject({ fromStopId: 'b', departMin: 670 });
  });
  it('choice totals are linear: board - S - walks', () => {
    // Every choice's total is its board minute minus the station start S, the walks between the
    // venues W(0) and the last venue's walk to the station.
    const group = (n: number, walks: number[]): StopInput[] => [
      ...Array.from({ length: n }, (_, i) => ({ id: `a${i + 1}`, order: i + 1, station_id: 'ELMHURST', dwell_min: 30, walk_min: walks[i] })),
      { id: 'b', order: n + 1, station_id: 'WHEATON', dwell_min: 60, walk_min: 0 }
    ];
    for (const [n, walks] of [[1, [4]], [2, [2, 3]], [3, [2, 3, 5]]] as const) {
      const W0 = walks.slice(0, -1).reduce((sum, w, i) => sum + w + walks[i + 1], 0);
      const legs = recomputeLegs(s, { date: D, startMin: 600 }, group(n, [...walks]));
      const out = legs.find((l) => l.fromStopId === `a${n}`)!;
      expect(out.choices!.length).toBeGreaterThan(1);
      for (const c of out.choices!) expect(c.total).toBe(c.boardMin - 600 - W0 - walks[n - 1]);
    }
  });
  it('a zero-minute venue with a zero walk gives the next venue the same arrival', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 600 }, [
      { id: 'a', order: 1, station_id: 'ELMHURST', dwell_min: 0, walk_min: 0 },
      { id: 'b', order: 2, station_id: 'ELMHURST', dwell_min: 30, walk_min: 0 },
      { id: 'c', order: 3, station_id: 'WHEATON', dwell_min: 60, walk_min: 0 }
    ]);
    expect(legs[0]).toMatchObject({ fromStopId: 'a', toStopId: 'b', arriveMin: 600 });
  });
  it('groups by consecutive station regardless of direction', () => {
    const out = [
      { id: 'a1', order: 1, station_id: 'ELMHURST', dwell_min: 30, walk_min: 0, direction: 'out' },
      { id: 'a2', order: 2, station_id: 'ELMHURST', dwell_min: 90, walk_min: 0, direction: 'back' },
      { id: 'b', order: 3, station_id: 'WHEATON', dwell_min: 60, walk_min: 0, direction: 'back' }
    ];
    expect(recomputeLegs(s, { date: D, startMin: 600 }, out)).toEqual(recomputeLegs(s, { date: D, startMin: 600 }, pair));
  });
  it('walk-only next leg is not snapped', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 600 }, [
      { id: 'a', order: 1, station_id: 'OTC', dwell_min: 60, walk_min: 0 },
      { id: 'b', order: 2, station_id: 'CUS', dwell_min: 60, walk_min: 0 }
    ]);
    expect(legs[0]).toMatchObject({ kind: 'walk', readyMin: 660, departMin: 660, arriveMin: 666 });
    expect(legs[0].choices).toBeUndefined();
  });
  it('a walk-then-train boards at the walk start; its choice shows the train', () => {
    // Union Station 10:00 + 30, target 10:30: walk to OTC at 10:34 for UW1 at 10:40.
    const [leg] = recomputeLegs(s, { date: D, startMin: 600 }, [
      { id: 'a', order: 1, station_id: 'CUS', dwell_min: 30, walk_min: 0 },
      { id: 'b', order: 2, station_id: 'GENEVA', dwell_min: 60, walk_min: 0 }
    ]);
    expect(leg).toMatchObject({ kind: 'train', readyMin: 634, departMin: 634, arriveMin: 710 });
    expect(leg.choices![0]).toEqual({ total: 34, boardMin: 634, departMin: 640 });
  });
  it('tie goes to the later train', () => {
    const svc = { days: [true, true, true, true, true, true, true], start: '20260101', end: '20271231' };
    const trip = (id: string, dep: number) => ({ id, routeId: 'R', serviceId: 'X', directionId: 0, headsign: 'B',
      stops: [{ stopId: 'A', arr: dep, dep, seq: 1 }, { stopId: 'B', arr: dep + 20, dep: dep + 20, seq: 2 }] });
    const tiny: typeof s = { ...s, services: new Map([['X', svc]]), exceptions: new Map(), trips: [trip('EARLY', 630), trip('LATE', 690)] };
    const [leg] = recomputeLegs(tiny, { date: D, startMin: 600 }, [
      { id: 'a', order: 1, station_id: 'A', dwell_min: 60, walk_min: 0 },
      { id: 'b', order: 2, station_id: 'B', dwell_min: 60, walk_min: 0 }
    ]);
    expect(leg).toMatchObject({ departMin: 690 });
    expect(leg.choices!.map((c) => c.total)).toEqual([30, 90]);
  });
  it('run home lists choices toward the start station', () => {
    const legs = recomputeLegs(s, { date: D, startMin: 600, startStation: 'OTC' }, [
      { id: 's1', order: 1, station_id: 'ELMHURST', dwell_min: 30, walk_min: 5 },
      { id: 's2', order: 2, station_id: 'WHEATON', dwell_min: 20, walk_min: 4 }
    ]);
    // s2 reached at 814; UW6 boards Wheaton at 1005: total 1005 - 814 - 4.
    expect(legs[2]).toMatchObject({ fromStopId: 's2', toStopId: '', departMin: 1005 });
    expect(legs[2].choices!.map((c) => [c.total, c.departMin])).toEqual([[187, 1005]]);
  });
});
