import { describe, expect, it } from 'vitest';
import { beforeMute, countingMutes, forfeited, latestCutoffs } from '../../src/lib/live/mutes';
import { spikes, spikeTally } from '../../src/lib/live/spikes';
import type { DrinkEntry } from '../../src/lib/types';

const DATE = '2026-12-26';
const at = (h: number, m = 0) => `2026-12-26T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`;
const mute = (a: string, created = '2026-12-26 21:00:00.200Z') => ({ at: a, created });

describe('beforeMute', () => {
  it('orders by at, then created', () => {
    expect(beforeMute({ at: at(21, 0) }, mute(at(21, 1)))).toBe(true);
    expect(beforeMute({ at: at(21, 1), created: '2026-12-26 21:00:00.100Z' }, mute(at(21, 1)))).toBe(true);
    expect(beforeMute({ at: at(21, 1), created: '2026-12-26 21:00:00.300Z' }, mute(at(21, 1)))).toBe(false);
    expect(beforeMute({ created: '2026-12-26 20:00:00.000Z' }, mute(at(21, 1)))).toBe(true);
  });
});

describe('countingMutes', () => {
  const roster = [{ id: 'a', mutes: [mute('2026-12-25T21:00:00Z'), mute(at(21)), mute(at(23))] }, { id: 'b', mutes: null }];
  it('keeps today\'s mutes before Closing Time', () => {
    expect(countingMutes(roster, DATE, at(22)).get('a')).toEqual([mute(at(21))]);
    expect(countingMutes(roster, DATE, null).get('a')).toEqual([mute(at(21)), mute(at(23))]);
    expect(countingMutes(roster, DATE, at(20)).has('a')).toBe(false);
    expect(countingMutes(roster, DATE, null).has('b')).toBe(false);
  });
});

describe('latestCutoffs', () => {
  const counting = new Map([['a', [mute(at(20)), mute(at(21)), mute(at(22))]]]);
  it('picks the latest, or the latest before a given mute', () => {
    expect(latestCutoffs(counting).get('a')).toEqual(mute(at(22)));
    expect(latestCutoffs(counting, mute(at(22))).get('a')).toEqual(mute(at(21)));
    expect(latestCutoffs(counting, mute(at(20))).has('a')).toBe(false);
  });
});

const drink = (user: string, a: string, created = '', id = `${user}${a}${created}`) => ({ id, user, kind: 'beer', stop: 's1', at: a, created, action_order: 1, expand: { user: { name: user } } }) as unknown as DrinkEntry;

describe('forfeited', () => {
  it('drops a person\'s rows before their cutoff only', () => {
    const rows = [drink('a', at(20)), drink('b', at(20)), drink('a', at(22))];
    const out = forfeited(rows, new Map([['a', mute(at(21))]]));
    expect(out.map((r) => [r.user, r.at])).toEqual([['b', at(20)], ['a', at(22)]]);
  });
  it('a mute after Closing Time forfeits nothing', () => {
    const rows = [drink('a', at(20)), drink('b', at(21))];
    const roster = [{ id: 'a', mutes: [mute(at(23))] }];
    const run = (r: DrinkEntry[]) => spikeTally(spikes({ drinks: r, media: [], messages: [], stops: [{ id: 's1', station_id: 'A' }] as never, date: DATE, closedAt: at(22) }));
    const kept = forfeited(rows, latestCutoffs(countingMutes(roster, DATE, at(22))));
    expect(run(kept)).toEqual(run(rows));
  });
  it('paused clock: post, mute, unmute, post', () => {
    const m = mute(at(21), '2026-12-26 21:00:00.200Z');
    const rows = [drink('a', at(21), '2026-12-26 21:00:00.100Z', 'x'), drink('a', at(21), '2026-12-26 21:00:00.300Z', 'y')];
    expect(forfeited(rows, new Map([['a', m]])).map((r) => r.id)).toEqual(['y']);
  });
});
