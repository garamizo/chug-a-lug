import { describe, expect, it } from 'vitest';
import { movedDeparture, visitDepartures, watchEdit, watchLegs, type Watch } from '../../src/lib/departures';

const stop = (id: string, order: number, station_id: string) => ({ id, order, station_id, name: `${id}-name` });
const leg = (from_stop: string, to_stop: string, depart_at: string) => ({ from_stop, to_stop, depart_at });

// A and B at La Grange, C at Naperville, D back at La Grange: three visits.
const stops = [stop('a', 1, 'LG'), stop('b', 2, 'LG'), stop('c', 3, 'NP'), stop('d', 4, 'LG')];
const legs = [leg('a', 'b', '12:10'), leg('b', 'c', '12:55'), leg('c', 'd', '14:05'), leg('d', '', '15:30')];

describe('visitDepartures', () => {
  it('one entry per station visit, with its last place and the leg out of it', () => {
    expect(visitDepartures(stops, legs)).toEqual([
      { ids: ['a', 'b'], last: { id: 'b', name: 'b-name' }, departAt: '12:55' },
      { ids: ['c'], last: { id: 'c', name: 'c-name' }, departAt: '14:05' },
      { ids: ['d'], last: { id: 'd', name: 'd-name' }, departAt: '15:30' }
    ]);
  });
  it('a visit whose leg out is not there yet has no departure', () => {
    expect(visitDepartures(stops, legs.slice(0, 2)).map((v) => v.departAt)).toEqual(['12:55', null, null]);
  });
});

describe('movedDeparture', () => {
  const before = visitDepartures(stops, legs);

  it('nothing moved, nothing to say', () => {
    expect(movedDeparture(before, visitDepartures(stops, legs), [])).toBeNull();
  });

  it('names the first visit whose departure moved and its new time', () => {
    // A place added last at La Grange: the visit leaves later, and so does everything after it.
    const added = [stop('a', 1, 'LG'), stop('b', 2, 'LG'), stop('n', 3, 'LG'), stop('c', 4, 'NP'), stop('d', 5, 'LG')];
    const after = visitDepartures(added, [leg('n', 'c', '13:55'), leg('c', 'd', '15:05'), leg('d', '', '16:30')]);
    expect(movedDeparture(before, after, [])).toEqual({ name: 'n-name', departAt: '13:55' });
  });

  it('a picked visit moves on purpose, and the visits after it follow', () => {
    const after = visitDepartures(stops, [leg('b', 'c', '13:55'), leg('c', 'd', '15:05'), leg('d', '', '16:30')]);
    expect(movedDeparture(before, after, ['b'])).toBeNull();
  });

  it('a visit before the picked one still counts', () => {
    const after = visitDepartures(stops, [leg('b', 'c', '13:55'), leg('c', 'd', '15:05'), leg('d', '', '16:30')]);
    expect(movedDeparture(before, after, ['c'])).toEqual({ name: 'b-name', departAt: '13:55' });
  });

  it('legs not reloaded yet are not a move', () => {
    // None at all, or only some: what cannot be compared is not a move.
    expect(movedDeparture(before, visitDepartures(stops, []), [])).toBeNull();
    expect(movedDeparture(before, visitDepartures(stops, legs.slice(0, 1)), [])).toBeNull();
    // B removed, legs still the old ones: A's walk over to B is not La Grange's leg out.
    const removed = [stop('a', 1, 'LG'), stop('c', 3, 'NP'), stop('d', 4, 'LG')];
    expect(visitDepartures(removed, legs)[0].departAt).toBeNull();
    expect(movedDeparture(before, visitDepartures(removed, legs), [])).toBeNull();
  });

  it('stops comparing where the visits stop lining up (a station added or removed)', () => {
    // C removed: La Grange's two visits merge, so nothing after the first can be compared.
    const merged = [stop('a', 1, 'LG'), stop('b', 2, 'LG'), stop('d', 3, 'LG')];
    expect(movedDeparture(before, visitDepartures(merged, [leg('d', '', '13:55')]), [])).toBeNull();
    // A new station first: everything after it rides later trains, none of them by surprise.
    const fresh = [stop('z', 1, 'AU'), ...stops.map((s) => ({ ...s, order: s.order + 1 }))];
    expect(movedDeparture(before, visitDepartures(fresh, [leg('z', 'a', '12:00'), leg('b', 'c', '13:55')]), [])).toBeNull();
    // A new station last: the visit before it now rides somewhere else, which is no surprise either.
    const longer = [...stops, stop('e', 5, 'AU')];
    expect(movedDeparture(before, visitDepartures(longer, [...legs.slice(0, 3), leg('d', 'e', '16:00')]), [])).toBeNull();
  });
});

describe('the departure watch across edits', () => {
  const now = 1_000_000;
  const before = visitDepartures(stops, legs);
  // B's train picked: La Grange leaves at 13:55, and everything after it follows.
  const pickedLegs = [leg('a', 'b', '12:10'), leg('b', 'c', '13:55'), leg('c', 'd', '15:05'), leg('d', '', '16:30')];
  const afterPick = visitDepartures(stops, pickedLegs);

  it('a pick moves its own train and the ones after it without a flash', () => {
    const w = watchEdit(null, before, 1, now, 'b');
    expect(watchLegs(w, afterPick, now + 1000).moved).toBeNull();
  });

  it('pick, then a far venue at the same station: the departure the add moved is flashed', () => {
    let w: Watch | null = watchEdit(null, before, 1, now, 'b');
    w = watchLegs(w, afterPick, now + 1000).watch;
    w = watchEdit(w, afterPick, 2, now + 2000);
    const added = [stop('a', 1, 'LG'), stop('b', 2, 'LG'), stop('n', 3, 'LG'), stop('c', 4, 'NP'), stop('d', 5, 'LG')];
    const after = visitDepartures(added, [leg('n', 'c', '14:55'), leg('c', 'd', '16:05'), leg('d', '', '17:30')]);
    expect(watchLegs(w, after, now + 3000).moved).toEqual({ name: 'n-name', departAt: '14:55', edit: 2 });
  });

  it('pick, then a far venue at a later visit: that visit\'s moved departure is flashed', () => {
    let w: Watch | null = watchEdit(null, before, 1, now, 'b');
    w = watchLegs(w, afterPick, now + 1000).watch;
    w = watchEdit(w, afterPick, 2, now + 2000);
    const added = [stop('a', 1, 'LG'), stop('b', 2, 'LG'), stop('c', 3, 'NP'), stop('n', 4, 'NP'), stop('d', 5, 'LG')];
    const after = visitDepartures(added, [leg('b', 'c', '13:55'), leg('n', 'd', '16:05'), leg('d', '', '17:30')]);
    expect(watchLegs(w, after, now + 3000).moved).toEqual({ name: 'n-name', departAt: '16:05', edit: 2 });
  });

  it('an edit before the pick\'s legs arrive keeps the pick exempt', () => {
    let w: Watch | null = watchEdit(null, before, 1, now, 'b');
    // The editor's preview clears its legs before the new ones land: nothing to compare yet.
    w = watchLegs(w, visitDepartures(stops, []), now + 100).watch;
    w = watchEdit(w, visitDepartures(stops, []), 2, now + 200);
    expect(watchLegs(w, afterPick, now + 1000).moved).toBeNull();
  });

  it('the watch ends a minute after the last edit', () => {
    const w = watchEdit(null, before, 1, now);
    const late = watchLegs(w, afterPick, now + 61_000);
    expect(late).toEqual({ watch: null, moved: null });
  });
});
