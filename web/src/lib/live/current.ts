// Which stop the crawl is at. Derived from the clock over the locked itinerary's legs. No check-ins, no GPS:
// browsers cannot track location with the screen off, and a clock is something everyone can check.
import type { Leg, Stop } from '$lib/types';
import { stationGroups } from '$lib/dwell';

export type CurrentSource = 'clock' | 'before' | 'after';
export type Current = {
  stop: Stop | null;
  /** The stop after this one, or null at the end of the crawl. */
  nextStop: Stop | null;
  /**
   * The next stop at a *different* station: where the train is actually headed. With several venues
   * at one station this is not `nextStop`, and asking the timetable for a trip from a station to
   * itself returns nothing, which would read as "no train left today" for the whole layover.
   */
  onwardStop: Stop | null;
  /** When the crawl leaves `stop`, or null when nothing follows. */
  departAt: string | null;
  source: CurrentSource;
};

export type CrawlEnd = { at: Date; reason?: undefined } | { at: null; reason: 'no_run_home' };

const lastStop = (stops: Stop[]): Stop | null =>
  stops.reduce<Stop | null>((m, s) => (m === null || s.order >= m.order ? s : m), null);

/** The run home: from the last stop, to nowhere (`to_stop` empty), heading for "Board at". */
export function closingLeg(stops: Stop[], legs: Leg[]): Leg | null {
  const last = lastStop(stops);
  return last ? legs.find((l) => l.from_stop === last.id && l.to_stop === '') ?? null : null;
}

/** When the crawl is over: the train home's arrival. An impossible run home ends when the night's
 *  last train home gets in (`last_home_at`); only an older row without it has no end. Without a
 *  closing leg (older data) it is the last stop's departure if it has one, else its arrival. */
export function crawlEnd(stops: Stop[], legs: Leg[], startAt: Date): CrawlEnd {
  const last = lastStop(stops);
  if (!last) return { at: startAt };
  const closing = closingLeg(stops, legs);
  if (closing) {
    if (closing.kind !== 'impossible') return { at: new Date(closing.arrive_at) };
    return closing.last_home_at ? { at: new Date(closing.last_home_at) } : { at: null, reason: 'no_run_home' };
  }
  const out = legs.find((l) => l.from_stop === last.id);
  if (out?.depart_at) return { at: new Date(out.depart_at) };
  const arrive = legs.find((l) => l.to_stop === last.id)?.arrive_at;
  return { at: arrive ? new Date(arrive) : startAt };
}

export type Timing = {
  stop: Stop; arriveAt: number; departAt: number | null; departIso: string | null;
  next: Stop | null; onward: Stop | null;
};

/** Arrival and departure per stop: the incoming leg's arrival (or the start) and the outgoing leg's departure. */
export function stopTimings(stops: Stop[], legs: Leg[], startAt: Date): Timing[] {
  const ordered = [...stops].sort((a, b) => a.order - b.order);
  const incoming = new Map(legs.filter((l) => l.to_stop !== '').map((l) => [l.to_stop, l]));
  const outgoing = new Map(legs.map((l) => [l.from_stop, l]));
  return ordered.map((stop, i) => {
    const inLeg = incoming.get(stop.id);
    const outLeg = outgoing.get(stop.id);
    const arriveIso = inLeg?.arrive_at ?? (i === 0 ? startAt.toISOString() : undefined);
    return {
      stop,
      arriveAt: arriveIso ? new Date(arriveIso).getTime() : startAt.getTime(),
      departAt: outLeg?.depart_at ? new Date(outLeg.depart_at).getTime() : null,
      departIso: outLeg?.depart_at ?? null,
      next: ordered[i + 1] ?? null,
      onward: ordered.slice(i + 1).find((s) => s.station_id !== stop.station_id) ?? null
    };
  });
}

const result = (t: Timing, source: CurrentSource): Current =>
  ({ stop: t.stop, nextStop: t.next, onwardStop: t.onward, departAt: t.departIso, source });

export function currentStop(
  stops: Stop[],
  legs: Leg[],
  now: Date,
  opts: { startAt: Date }
): Current {
  const ts = stopTimings(stops, legs, opts.startAt);
  if (ts.length === 0) return { stop: null, nextStop: null, onwardStop: null, departAt: null, source: 'before' };

  const at = now.getTime();
  const last = ts[ts.length - 1];
  // The crawl is over once the train home has arrived, or with no run home, once the last one has.
  const end = crawlEnd(stops, legs, opts.startAt);
  const finished = (t: Timing) => t === last && end.at !== null && at >= end.at.getTime();

  // Walk forward to the last stop the crawl has already arrived at.
  let picked = ts[0];
  let source: CurrentSource = 'before';
  for (const t of ts) {
    if (at < t.arriveAt) break;
    picked = t;
    source = 'clock';
  }
  if (finished(picked)) source = 'after';
  return result(picked, source);
}
