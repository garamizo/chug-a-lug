// Spotting a station whose train an edit did not mean to move. Every station edit but a departure
// pick keeps the train the station leaves on; when the walks no longer fit before it, the planner
// takes the next one, and the planner screen says so. Pure: the screen feeds it the legs it has.
import { stationGroups } from './dwell';

type StopRef = { id: string; order: number; station_id: string; name: string };
type LegRef = { from_stop: string; to_stop: string; depart_at: string };

/** Where the planner screen leaves its departures (and an add its zeroed places) for the screen after the venue picker. */
export const departsKey = (itineraryId: string) => `departs:/plan/${itineraryId}`;
export const zeroedKey = (itineraryId: string) => `zeroed:/plan/${itineraryId}`;

/** One station visit: its places, its last place, and when its leg out departs (null: no leg yet). */
export type Visit = { ids: string[]; last: { id: string; name: string }; departAt: string | null };

/** The route's station visits in crawl order, each with the departure of the leg out of its last place. */
export function visitDepartures(stops: StopRef[], legs: LegRef[]): Visit[] {
  const groups = stationGroups(stops);
  return groups.map((g, k) => {
    const last = g[g.length - 1];
    // The leg out goes to the next visit's first place, or home: a stale leg from this place to one
    // that is no longer next (it was removed, or it was the next place here) is not it.
    const to = groups[k + 1]?.[0].id ?? '';
    const out = legs.find((l) => l.from_stop === last.id && (l.to_stop || '') === to);
    return { ids: g.map((s) => s.id), last: { id: last.id, name: last.name }, departAt: out?.depart_at ?? null };
  });
}

/** Two departures are the same minute, whichever way the timestamp is spelled (record or preview). */
const sameTime = (a: string, b: string) => {
  const x = Date.parse(a.replace(' ', 'T')), y = Date.parse(b.replace(' ', 'T'));
  return Number.isNaN(x) || Number.isNaN(y) ? a === b : x === y;
};
const same = (a: Visit | undefined, b: Visit | undefined) => (!a || !b ? a === b : a.ids.some((id) => b.ids.includes(id)));

/**
 * The first visit whose departure moved between `before` and `after` without being picked, or null.
 * Visits are compared in order while they line up (same places, and the same visit next, so the leg
 * out goes to the same place); a station added or removed ends the comparison, as does a picked
 * visit (`picked`: stop ids a departure pick was made on): every train after it follows it. A visit
 * with no leg on either side (legs not reloaded yet) is not compared.
 */
export function movedDeparture(before: Visit[], after: Visit[], picked: Iterable<string>): { name: string; departAt: string } | null {
  const chosen = new Set(picked);
  for (let k = 0; k < after.length; k++) {
    const a = after[k], b = before[k];
    if (!same(a, b) || !same(after[k + 1], before[k + 1])) return null;
    if (a.ids.some((id) => chosen.has(id))) return null;
    if (a.departAt && b.departAt && !sameTime(a.departAt, b.departAt)) return { name: a.last.name, departAt: a.departAt };
  }
  return null;
}
