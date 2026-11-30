import { describe, expect, it } from 'vitest';
import { beforeMute, celebrationWithPasses, countingMutes, forfeited, latestCutoffs, mutePasses } from '../../src/lib/live/mutes';
import { spikes, spikeTally } from '../../src/lib/live/spikes';
import type { ChatMessage, DrinkEntry, Media, UserRecord } from '../../src/lib/types';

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

const STOPS = [{ id: 's1', station_id: 'A' }] as never;
const sip = (user: string, a: string, kind = 'beer') => ({ ...drink(user, a), kind, id: `${user}:${kind}:${a}` }) as unknown as DrinkEntry;
const say = (user: string, a: string) => ({ id: `m:${user}:${a}`, user, body: 'hi', at: a, created: '', expand: { user: { name: user } } }) as unknown as ChatMessage;
const snap = (user: string, a: string) => ({ id: `p:${user}:${a}`, user, kind: 'image', drink_kind: '', at: a, created: '', expand: { user: { name: user } } }) as unknown as Media;
const who = (id: string, ...mutes: string[]) => ({ id, name: id.toUpperCase(), mutes: mutes.map((a) => mute(a)) }) as unknown as UserRecord;
const input = (o: { drinks?: DrinkEntry[]; messages?: ChatMessage[]; media?: Media[] }, closedAt: string | null = null) =>
  ({ drinks: o.drinks ?? [], media: o.media ?? [], messages: o.messages ?? [], stops: STOPS, date: DATE, closedAt });
const passes = (r: ReturnType<typeof mutePasses>[number]) => r.passes.map((p) => [p.kind, p.detail ?? null, p.to?.user ?? null]);
const many = (n: number, user: string, h: number, row: (u: string, a: string) => unknown) => Array.from({ length: n }, (_, i) => row(user, at(h, i)));

describe('mutePasses', () => {
  it('Pathfinder passes to the second drinker of that kind', () => {
    const [r] = mutePasses(input({ drinks: [sip('a', at(20)), sip('b', at(20, 5))] }), [who('a', at(21)), who('b')]);
    expect(r).toMatchObject({ user: 'a', name: 'A', mute: mute(at(21)) });
    expect(passes(r)).toEqual([['pathfinder', 'beer', 'b']]);
    expect(r.passes[0].to).toEqual({ user: 'b', name: 'b' });
  });
  it('Pathfinder is open again when nobody else had one', () => {
    const [r] = mutePasses(input({ drinks: [sip('a', at(20)), sip('b', at(20, 5), 'shot')] }), [who('a', at(21)), who('b')]);
    expect(passes(r)).toEqual([['pathfinder', 'beer', null]]);
    expect(r.passes[0].replaces).toBeNull();
  });
  it('Big Boy passes to the next by count', () => {
    const drinks = [...many(5, 'a', 18, sip), ...many(4, 'b', 19, sip), ...many(3, 'c', 20, sip)] as DrinkEntry[];
    const [r] = mutePasses(input({ drinks }), [who('a', at(21)), who('b'), who('c')]);
    expect(passes(r)).toEqual([['pathfinder', 'beer', 'b'], ['bigboy', null, 'b']]);
  });
  it('Whistle Stop passes to the next by count', () => {
    const messages = [...many(7, 'a', 18, say), ...many(6, 'b', 19, say), ...many(5, 'c', 20, say)] as ChatMessage[];
    const [r] = mutePasses(input({ messages }), [who('a', at(21)), who('b'), who('c')]);
    expect(passes(r)).toEqual([['whistlestop', null, 'b']]);
  });
  it('Railfan passes to the next by count', () => {
    const media = [...many(5, 'a', 18, snap), ...many(4, 'b', 19, snap), ...many(3, 'c', 20, snap)] as Media[];
    const [r] = mutePasses(input({ media }), [who('a', at(21)), who('b'), who('c')]);
    expect(passes(r)).toEqual([['railfan', null, 'b']]);
  });
  it('a held spike someone else holds is not passed', () => {
    const drinks = [...many(3, 'a', 18, sip), ...many(4, 'b', 19, sip)] as DrinkEntry[];
    const [r] = mutePasses(input({ drinks }), [who('a', at(21)), who('b')]);
    expect(passes(r)).toEqual([['pathfinder', 'beer', 'b']]);
  });
  it('the same person muted twice: the second line names only what they won after unmute', () => {
    const drinks = [sip('a', at(20)), sip('b', at(20, 5)), sip('a', at(21, 30), 'shot')];
    const rs = mutePasses(input({ drinks }), [who('a', at(21), at(22)), who('b')]);
    expect(rs.map(passes)).toEqual([[['pathfinder', 'beer', 'b']], [['pathfinder', 'shot', null]]]);
  });
  it('A muted, then B who inherited: A\'s line still names B; B\'s passes it on', () => {
    const drinks = [sip('a', at(20)), sip('b', at(20, 5)), sip('c', at(20, 10))];
    const rs = mutePasses(input({ drinks }), [who('a', at(21)), who('b', at(22)), who('c')]);
    expect(rs.map((r) => [r.user, passes(r)])).toEqual([['a', [['pathfinder', 'beer', 'b']]], ['b', [['pathfinder', 'beer', 'c']]]]);
  });
  it('a Trainspotter muted: no passes', () => {
    const rs = mutePasses(input({ drinks: [sip('b', at(20))] }), [who('t', at(21)), who('b')]);
    expect(rs.map((r) => [r.user, r.passes])).toEqual([['t', []]]);
  });
  it('a mute after Closing Time gives no result', () => {
    expect(mutePasses(input({ drinks: [sip('a', at(20)), sip('b', at(20, 5))] }, at(22)), [who('a', at(23)), who('b')])).toEqual([]);
  });
  it('Triple Header, Full Consist and Caboose never pass', () => {
    const drinks = [...many(3, 'a', 18, sip), sip('b', at(19))] as DrinkEntry[];
    const [r] = mutePasses(input({ drinks }, at(23)), [who('a', at(21)), who('b')]);
    expect(passes(r)).toEqual([['pathfinder', 'beer', 'b'], ['bigboy', null, null]]);
  });
});

describe('celebrationWithPasses', () => {
  it('gives one card per pass', () => {
    const rows = input({ drinks: [sip('a', at(20)), sip('b', at(20, 1))] });
    const roster = [who('a', at(20, 30)), who('b')];
    const results = mutePasses(rows, roster);
    const live = spikes({ ...rows, drinks: forfeited(rows.drinks, latestCutoffs(countingMutes(roster, DATE, null))) });
    const out = celebrationWithPasses(live, results);
    expect(out).toEqual([{ id: `spike:passed:a:${at(20, 30)}:2026-12-26 21:00:00.200Z:pathfinder:beer`, kind: 'pathfinder', user: 'b', name: 'b',
      at: at(20, 30), created: '2026-12-26 21:00:00.200Z', order: 0.5, detail: 'beer' }]);
  });
});
