import { describe, expect, it } from 'vitest';
import { dwellOptions, GENERIC_DWELL, groupWriter, spreadTotal, stationGroups } from '../../src/lib/dwell';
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
