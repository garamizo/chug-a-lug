import { describe, expect, it } from 'vitest';
import { changedRows, dwellOptions, fitStation, GENERIC_DWELL, groupWriter, keepTarget, spreadTotal, stationGroups, type Place } from '../../src/lib/dwell';
import { recomputeLegs } from '../../src/lib/metra/plan';
import { fixtureSchedule } from '../fixtures/loadFixture';
import { fmtDur } from '../../src/lib/time';

describe('fmtDur', () => {
  it('prints minutes, whole hours, and hours with minutes', () => {
    expect(fmtDur(0)).toBe('0 min');
    expect(fmtDur(45)).toBe('45 min');
    expect(fmtDur(60)).toBe('1 h');
    expect(fmtDur(173)).toBe('2 h 53 min');
  });
});

describe('stationGroups', () => {
  it('groups consecutive stops at one station only, in crawl order', () => {
    const s = (id: string, order: number, station_id: string) => ({ id, order, station_id });
    const groups = stationGroups([s('d', 4, 'A'), s('a', 1, 'A'), s('c', 3, 'B'), s('b', 2, 'A')]);
    expect(groups.map((g) => g.map((x) => x.id))).toEqual([['a', 'b'], ['c'], ['d']]);
    expect(stationGroups([])).toEqual([]);
  });
});

describe('spreadTotal', () => {
  it('splits a total evenly, remainder on the last, and returns only the stops that change', () => {
    expect(spreadTotal([{ id: 'a', dwell_min: 60 }, { id: 'b', dwell_min: 60 }], 30)).toEqual([{ id: 'a', dwell_min: 15 }, { id: 'b', dwell_min: 15 }]);
    expect(spreadTotal([{ id: 'a', dwell_min: 15 }, { id: 'b', dwell_min: 15 }], 30)).toEqual([]);
    expect(spreadTotal([{ id: 'a', dwell_min: 0 }, { id: 'b', dwell_min: 0 }, { id: 'c', dwell_min: 0 }], 100))
      .toEqual([{ id: 'a', dwell_min: 33 }, { id: 'b', dwell_min: 33 }, { id: 'c', dwell_min: 34 }]);
    expect(spreadTotal([{ id: 'a', dwell_min: 33 }, { id: 'b', dwell_min: 20 }], 66)).toEqual([{ id: 'b', dwell_min: 33 }]);
  });
  it('refuses a total no stop share can hold', () => {
    expect(() => spreadTotal([{ id: 'a', dwell_min: 60 }, { id: 'b', dwell_min: 60 }], 1300)).toThrow(RangeError);
    expect(() => spreadTotal([{ id: 'a', dwell_min: 60 }], -1)).toThrow(RangeError);
    expect(spreadTotal([{ id: 'a', dwell_min: 60 }, { id: 'b', dwell_min: 60 }], 1200)).toHaveLength(2);
  });
});

describe('dwellOptions', () => {
  const choice = (total: number, hm: string) => ({ total, boardAt: `2026-12-26T${hm}:00.000Z`, departAt: `2026-12-26T${hm}:00.000Z` });
  const three = [choice(53, '18:55'), choice(113, '19:55'), choice(173, '20:55')];

  it('offers one option per planner choice and marks the current one', () => {
    const out = dwellOptions(three, 1, 113);
    expect(out.map((o) => o.value)).toEqual([53, 113, 173]);
    expect(out.filter((o) => o.current)).toEqual([expect.objectContaining({ value: 113 })]);
    expect(out[0].depart?.toISOString()).toBe('2026-12-26T18:55:00.000Z');
  });
  it('appends a current total that matches no train', () => {
    const out = dwellOptions(three, 1, 60);
    expect(out.map((o) => o.value)).toEqual([53, 60, 113, 173]);
    expect(out.find((o) => o.value === 60)).toEqual({ value: 60, current: true });
  });
  it('falls back to half-hour steps plus the current total without choices', () => {
    expect(dwellOptions([], 1, 60).map((o) => o.value)).toEqual(GENERIC_DWELL);
    expect(dwellOptions([], 2, 75).map((o) => o.value)).toEqual([0, 30, 60, 75, 90, 120, 150, 180, 240]);
    expect(dwellOptions([], 2, 75).every((o) => !o.depart)).toBe(true);
  });
  it('drops choices whose total the stops cannot hold', () => {
    expect(dwellOptions([choice(590, '18:55'), choice(650, '19:55')], 1, 590).map((o) => o.value)).toEqual([590]);
    expect(dwellOptions([choice(590, '18:55'), choice(650, '19:55')], 2, 590).map((o) => o.value)).toEqual([590, 650]);
  });
});

describe('groupWriter', () => {
  it('a second quick pick spreads over what the first one wrote, not the stale stops', async () => {
    const db: Record<string, number> = { a: 60, b: 60 };
    const write = groupWriter((id, m) => new Promise<void>((r) => setTimeout(() => { db[id] = m; r(); }, 5)));
    const stale = [{ id: 'a', dwell_min: 60 }, { id: 'b', dwell_min: 60 }];
    await Promise.all([write(stale, 180), write(stale, 120)]);
    expect(db).toEqual({ a: 60, b: 60 });
  });
  it('keeps going after a failed write', async () => {
    const db: Record<string, number> = {};
    let fail = true;
    const write = groupWriter(async (id, m) => { if (fail) { fail = false; throw new Error('boom'); } db[id] = m; });
    await expect(write([{ id: 'a', dwell_min: 60 }], 30)).rejects.toThrow('boom');
    await write([{ id: 'a', dwell_min: 60 }], 90);
    expect(db).toEqual({ a: 90 });
  });
});

const pl = (id: string, dwell_min: number, walk_min = 3): Place => ({ id, name: `${id}-name`, dwell_min, walk_min });
const mins = (f: ReturnType<typeof fitStation>) => (f.ok ? Object.fromEntries(f.minutes) : f);

describe('fitStation', () => {
  it('typed inner time: the last place takes the remainder', () => {
    expect(mins(fitStation([pl('A', 45), pl('B', 60)], 105))).toEqual({ A: 45, B: 60 });
    const f = fitStation([pl('A', 80), pl('B', 60)], 105);
    expect(mins(f)).toEqual({ A: 80, B: 25 });
    expect(f.ok && f.zeroed).toEqual([]);
  });
  it('over the total: the last place goes first, then the latest inner', () => {
    const f = fitStation([pl('A', 50), pl('B', 70), pl('C', 30)], 100);
    expect(mins(f)).toEqual({ A: 50, B: 50, C: 0 });
    expect(f.ok && f.zeroed).toEqual(['C-name']);
  });
  it('a place typed as 0 is not reported as zeroed', () => {
    const f = fitStation([pl('A', 0), pl('B', 20)], 20);
    expect(f.ok && f.zeroed).toEqual([]);
  });
  it('a newcomer is never reported as zeroed', () => {
    const f = fitStation([pl('A', 60), pl('N', 0)], 50, { fresh: ['N'] });
    expect(mins(f)).toEqual({ A: 50, N: 0 });
    expect(f.ok && f.zeroed).toEqual([]);
  });
  it('over_cap refuses', () => {
    expect(fitStation([pl('B', 0)], 800)).toEqual({ ok: false, reason: 'over_cap', name: 'B-name' });
    expect(fitStation([pl('A', 700), pl('B', 0)], 800)).toEqual({ ok: false, reason: 'over_cap', name: 'A-name' });
  });
});

describe('keepTarget', () => {
  const g = () => [pl('A', 40, 5), pl('B', 60, 7)];
  it('reorder keeps T, add takes 2·walk, remove gives it back', () => {
    expect(keepTarget(g(), [g()[1], g()[0]], { opening: false })).toBe(100);
    expect(keepTarget(g(), [...g(), pl('N', 0, 4)], { opening: false })).toBe(92);
    expect(keepTarget(g(), [g()[0]], { opening: false })).toBe(114);
  });
  it("without Board at: the first place's walk counts once", () => {
    const walks = [pl('A', 40, 2), pl('B', 60, 5)];
    expect(keepTarget(walks, [walks[1], walks[0]], { opening: true })).toBe(100 + 5 - 2);
  });
  it('never goes below 0', () => {
    expect(keepTarget([pl('A', 10, 3)], [pl('A', 10, 3), pl('N', 0, 6)], { opening: false })).toBe(0);
  });
});

describe('keepTarget with the planner', () => {
  const s = fixtureSchedule();
  const D = '2026-12-26';
  // The group sits at ELMHURST; the next stop is at WHEATON (trains 670, 790, 905 ...).
  const outDepart = (group: Place[], startStation: string | null, startMin = 600) => {
    const stops = [...group.map((p, i) => ({ id: p.id, order: i + 1, station_id: 'ELMHURST', dwell_min: p.dwell_min, walk_min: p.walk_min })),
      { id: 'z', order: 99, station_id: 'WHEATON', dwell_min: 30, walk_min: 2 }];
    return recomputeLegs(s, { date: D, startMin, startStation }, stops).find((l) => l.toStopId === 'z')!.departMin;
  };
  const apply = (before: Place[], after: Place[], opening: boolean, fresh: string[] = []) => {
    const f = fitStation(after, keepTarget(before, after, { opening }), { fresh });
    if (!f.ok) throw new Error('cap');
    return after.map((p) => ({ ...p, dwell_min: f.minutes.get(p.id)! }));
  };
  for (const startStation of [null, 'GENEVA']) {
    it(`keeps the planner's pick (startStation ${startStation})`, () => {
      const g = [pl('p', 60, 5), pl('q', 40, 7)];
      const opening = !startStation;
      const base = outDepart(g, startStation);
      const [p, q] = g;
      const n = pl('n', 0, 4);
      expect(outDepart(apply(g, [p, q, n], opening, ['n']), startStation)).toBe(base);
      expect(outDepart(apply(g, [n, p, q], opening, ['n']), startStation)).toBe(base);
      expect(outDepart(apply(g, [q, p], opening), startStation)).toBe(base);
      expect(outDepart(apply(g, [p], opening), startStation)).toBe(base);
      expect(outDepart(apply(g, [q], opening), startStation)).toBe(base);
    });
  }
  it('an unreachable kept train moves to the next one', () => {
    const g = [pl('p', 30, 5)];
    expect(outDepart(g, null, 660)).toBe(670);
    const after = apply(g, [...g, pl('n', 0, 40)], true, ['n']);
    expect(outDepart(after, null, 660)).toBe(790);
  });
});

describe('stationGroups on a revisit', () => {
  it('a station visited twice stays two visits', () => {
    const s = (id: string, order: number, station_id: string) => ({ id, order, station_id });
    expect(stationGroups([s('a', 1, 'X'), s('b', 2, 'Y'), s('c', 3, 'X')])).toHaveLength(3);
  });
});

describe('changedRows', () => {
  it('returns only changed rows in group order', () => {
    const f = fitStation([pl('A', 50), pl('B', 70), pl('C', 30)], 100);
    if (!f.ok) throw new Error();
    expect(changedRows([{ id: 'A', dwell_min: 50 }, { id: 'B', dwell_min: 70 }, { id: 'C', dwell_min: 30 }], f))
      .toEqual([{ id: 'B', dwell_min: 50 }, { id: 'C', dwell_min: 0 }]);
  });
});
