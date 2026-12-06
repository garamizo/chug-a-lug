// Pure trip planning over the static schedule. Minutes are since the service day's midnight.
import { DOWNTOWN, servicesOn, type Schedule } from './gtfs.ts';

export type Connection = { tripId: string; routeId: string; headsign: string; from: string; to: string; dep: number; arr: number };
export type PlanSegment = ({ kind: 'train' } & Connection) | { kind: 'walk'; minutes: number; from: string; to: string };
/**
 * One station-to-station hop. `departMin` is when you leave `from`: the first train's departure,
 * or — when the hop starts with a walk between the downtown terminals — the minute the walk starts
 * (the at-station time the caller passed in). `arriveMin` is the arrival at the destination
 * station, after a trailing downtown walk if there is one.
 */
export type LegPlan = { kind: 'train' | 'walk' | 'impossible'; segments: PlanSegment[]; departMin: number; arriveMin: number };
export type StopInput = { id: string; order: number; station_id: string; dwell_min: number; walk_min: number };
/** A journey keyed by when the crew must be at the station: the first train's `dep`, or the walk start. */
export type Journey = LegPlan & { boardMin: number };
/** A station total `total` that lands exactly on the train boarded at `boardMin`; `departMin` is the first train's `dep`. */
export type Choice = { total: number; boardMin: number; departMin: number };
export type ComputedLeg = {
  fromStopId: string; toStopId: string; kind: LegPlan['kind']; readyMin: number; departMin: number; arriveMin: number;
  segments: PlanSegment[]; reason?: 'after_midnight'; choices?: Choice[];
  /** On an impossible run home only: when the night ends anyway, as the last train home's arrival (see `recomputeLegs`). */
  lastHomeMin?: number;
};

/** Where the crawl actually is, and when it got there: the tail of the day is planned from here. */
export type Anchor = { stopId: string; atMin: number };

export const DOWNTOWN_WALK_MIN = 6;
const MINUTES_PER_DAY = 1440;

/** Trips serving `from` then `to` (in that order) departing at or after `afterMin` on `date`. */
export function nextTrips(s: Schedule, from: string, to: string, afterMin: number, date: string, limit = 3): Connection[] {
  if (from === to) return [];
  const active = servicesOn(s, date);
  const out: Connection[] = [];
  for (const t of s.trips) {
    if (!active.has(t.serviceId)) continue;
    const a = t.stops.findIndex((x) => x.stopId === from);
    if (a < 0) continue;
    const b = t.stops.findIndex((x) => x.stopId === to);
    if (b <= a) continue;
    const dep = t.stops[a].dep;
    if (dep < afterMin) continue;
    out.push({ tripId: t.id, routeId: t.routeId, headsign: t.headsign, from, to, dep, arr: t.stops[b].arr });
  }
  out.sort((x, y) => x.dep - y.dep || x.arr - y.arr);
  return out.slice(0, limit);
}

/** The catchable connection that arrives first (a later express can beat the first local); a tie keeps the earlier train. */
function soonest(s: Schedule, from: string, to: string, afterMin: number, date: string): Connection | undefined {
  let best: Connection | undefined;
  for (const c of nextTrips(s, from, to, afterMin, date, Infinity)) if (!best || c.arr < best.arr) best = c;
  return best;
}

function walk(from: string, to: string, minutes: number, atStationMin: number): LegPlan {
  return { kind: 'walk', segments: [{ kind: 'walk', minutes, from, to }], departMin: atStationMin, arriveMin: atStationMin + minutes };
}

/**
 * Station to station. Five shapes, in the order they are considered; the earliest arrival wins and
 * a tie keeps the simpler plan:
 *  - a walk: the same station (0 min), or the downtown pair OTC <-> Union (6 min);
 *  - one direct train;
 *  - train then walk: no train reaches a downtown destination, so ride to the OTHER downtown
 *    terminal and walk the 6 minutes across;
 *  - walk then train: leaving one downtown terminal for a line that starts at the other one;
 *  - train, downtown walk, train: a transfer between two lines.
 * `atStationMin` is the minute you are physically at (or ready to leave from) `from` — callers
 * such as recomputeLegs pass the venue's ready time plus its walk-to-station time.
 * Keep these shapes in step with `journeysByBoard`'s.
 */
export function planLeg(s: Schedule, from: string, to: string, atStationMin: number, date: string): LegPlan {
  if (from === to) return walk(from, to, 0, atStationMin);
  if (DOWNTOWN.has(from) && DOWNTOWN.has(to)) return walk(from, to, DOWNTOWN_WALK_MIN, atStationMin);
  let best: LegPlan | null = null;
  const consider = (plan: LegPlan) => { if (!best || plan.arriveMin < best.arriveMin) best = plan; };

  const direct = nextTrips(s, from, to, atStationMin, date, 1)[0];
  if (direct) consider({ kind: 'train', segments: [{ kind: 'train', ...direct }], departMin: direct.dep, arriveMin: direct.arr });

  // Train to the other downtown terminal, then the 6-minute walk across.
  if (DOWNTOWN.has(to)) {
    for (const d of DOWNTOWN) {
      if (d === to || d === from) continue;
      const c = nextTrips(s, from, d, atStationMin, date, 1)[0];
      if (!c) continue;
      consider({
        kind: 'train',
        segments: [{ kind: 'train', ...c }, { kind: 'walk', minutes: DOWNTOWN_WALK_MIN, from: d, to }],
        departMin: c.dep, arriveMin: c.arr + DOWNTOWN_WALK_MIN
      });
    }
  }

  // Walk across downtown first, then ride out from the other terminal; departMin is the walk start.
  if (DOWNTOWN.has(from)) {
    for (const d of DOWNTOWN) {
      if (d === from || d === to) continue;
      const c = nextTrips(s, d, to, atStationMin + DOWNTOWN_WALK_MIN, date, 1)[0];
      if (!c) continue;
      consider({
        kind: 'train',
        segments: [{ kind: 'walk', minutes: DOWNTOWN_WALK_MIN, from, to: d }, { kind: 'train', ...c }],
        departMin: atStationMin, arriveMin: c.arr
      });
    }
  }

  for (const d1 of DOWNTOWN) {
    for (const d2 of DOWNTOWN) {
      if (d1 === from || d2 === to) continue;
      const c1 = nextTrips(s, from, d1, atStationMin, date, 1)[0];
      if (!c1) continue;
      const hop = d1 === d2 ? 0 : DOWNTOWN_WALK_MIN;
      const c2 = soonest(s, d2, to, c1.arr + hop, date);
      if (!c2) continue;
      const segments: PlanSegment[] = [{ kind: 'train', ...c1 }];
      if (hop) segments.push({ kind: 'walk', minutes: hop, from: d1, to: d2 });
      segments.push({ kind: 'train', ...c2 });
      consider({ kind: 'train', segments, departMin: c1.dep, arriveMin: c2.arr });
    }
  }
  return best ?? { kind: 'impossible', segments: [], departMin: atStationMin, arriveMin: atStationMin };
}

const walkOnly = (from: string, to: string) => from === to || (DOWNTOWN.has(from) && DOWNTOWN.has(to));

/**
 * The night's last train home: the latest arrival before midnight at `to` over every journey of
 * `planLeg`'s train shapes leaving `from` on `date`, null when there is none. Unlike
 * `journeysByBoard` nothing is dropped for being overtaken: a slow local that an express beats
 * still runs, and it may be the last one home. Keep these shapes in step with `planLeg`'s.
 */
export function lastTrainHome(s: Schedule, from: string, to: string, date: string): number | null {
  if (walkOnly(from, to)) return null;
  let last = -1;
  const consider = (arr: number) => { if (arr < MINUTES_PER_DAY && arr > last) last = arr; };
  const all = (a: string, b: string, after: number) => nextTrips(s, a, b, after, date, Infinity);
  for (const c of all(from, to, 0)) consider(c.arr);
  if (DOWNTOWN.has(to)) for (const d of DOWNTOWN) if (d !== to && d !== from) for (const c of all(from, d, 0)) consider(c.arr + DOWNTOWN_WALK_MIN);
  if (DOWNTOWN.has(from)) for (const d of DOWNTOWN) if (d !== from && d !== to) for (const c of all(d, to, DOWNTOWN_WALK_MIN)) consider(c.arr);
  for (const d1 of DOWNTOWN) {
    for (const d2 of DOWNTOWN) {
      if (d1 === from || d2 === to) continue;
      const hop = d1 === d2 ? 0 : DOWNTOWN_WALK_MIN;
      const inbound = all(from, d1, 0);
      if (!inbound.length) continue;
      // Any train out after the first arrival downtown makes a journey: waiting there is allowed.
      const first = Math.min(...inbound.map((c) => c.arr));
      for (const c2 of all(d2, to, first + hop)) consider(c2.arr);
    }
  }
  return last < 0 ? null : last;
}

/**
 * Every journey of `planLeg`'s train shapes boarding `from` in [fromMin, toMin], sorted by board
 * minute: one per board minute (earliest arrival, a tie keeps the simpler plan), minus any journey
 * a later-boarding one (inside the window or not) arrives no later than, such as a backtrack via
 * downtown. Walk-only pairs have none. Keep these shapes in step with `planLeg`'s.
 */
export function journeysByBoard(s: Schedule, from: string, to: string, fromMin: number, toMin: number, date: string): Journey[] {
  if (walkOnly(from, to)) return [];
  const byBoard = new Map<number, Journey>();
  const consider = (j: Journey) => { const o = byBoard.get(j.boardMin); if (!o || j.arriveMin < o.arriveMin) byBoard.set(j.boardMin, j); };
  const all = (a: string, b: string, after: number) => nextTrips(s, a, b, after, date, Infinity);

  for (const c of all(from, to, fromMin)) consider({ kind: 'train', segments: [{ kind: 'train', ...c }], departMin: c.dep, arriveMin: c.arr, boardMin: c.dep });
  if (DOWNTOWN.has(to)) {
    for (const d of DOWNTOWN) {
      if (d === to || d === from) continue;
      for (const c of all(from, d, fromMin)) consider({
        kind: 'train', segments: [{ kind: 'train', ...c }, { kind: 'walk', minutes: DOWNTOWN_WALK_MIN, from: d, to }],
        departMin: c.dep, arriveMin: c.arr + DOWNTOWN_WALK_MIN, boardMin: c.dep
      });
    }
  }
  if (DOWNTOWN.has(from)) {
    for (const d of DOWNTOWN) {
      if (d === from || d === to) continue;
      for (const c of all(d, to, fromMin + DOWNTOWN_WALK_MIN)) {
        const boardMin = c.dep - DOWNTOWN_WALK_MIN;
        consider({ kind: 'train', segments: [{ kind: 'walk', minutes: DOWNTOWN_WALK_MIN, from, to: d }, { kind: 'train', ...c }], departMin: boardMin, arriveMin: c.arr, boardMin });
      }
    }
  }
  for (const d1 of DOWNTOWN) {
    for (const d2 of DOWNTOWN) {
      if (d1 === from || d2 === to) continue;
      const hop = d1 === d2 ? 0 : DOWNTOWN_WALK_MIN;
      for (const c1 of all(from, d1, fromMin)) {
        const c2 = soonest(s, d2, to, c1.arr + hop, date);
        if (!c2) continue;
        const segments: PlanSegment[] = [{ kind: 'train', ...c1 }];
        if (hop) segments.push({ kind: 'walk', minutes: hop, from: d1, to: d2 });
        segments.push({ kind: 'train', ...c2 });
        consider({ kind: 'train', segments, departMin: c1.dep, arriveMin: c2.arr, boardMin: c1.dep });
      }
    }
  }
  const sorted = [...byBoard.values()].sort((a, b) => a.boardMin - b.boardMin);
  const kept: Journey[] = [];
  let bestLater = Infinity;
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i].arriveMin < bestLater) kept.push(sorted[i]);
    bestLater = Math.min(bestLater, sorted[i].arriveMin);
  }
  return kept.reverse().filter((j) => j.boardMin <= toMin);
}

/** Up to four boards before `target` and four at or after it, nearest first; the pick is the nearest, a tie the later. */
function nearTarget(cands: Journey[], target: number): { kept: Journey[]; pick: Journey | null } {
  const kept = [...cands.filter((c) => c.boardMin < target).slice(-4), ...cands.filter((c) => c.boardMin >= target).slice(0, 4)];
  let pick: Journey | null = null;
  for (const c of kept) if (!pick || Math.abs(c.boardMin - target) <= Math.abs(pick.boardMin - target)) pick = c;
  return { kept, pick };
}

const CHOICE_WINDOW_MIN = 180;

/**
 * Walk the itinerary one station group at a time: a maximal run of consecutive stops at the same
 * station. Its layover is the sum of its stops' `dwell_min`; the train out is the one boarding
 * nearest to the planned at-station minute (a tie takes the later), and the venues share whatever
 * time that leaves, evenly. The opening leg (start station -> stop 1) and the run home keep the
 * first-train rule. With an `anchor`, the day is re-planned from the anchored stop's check-in;
 * legs before it keep the times they always had: they are history, not a forecast.
 */
export function recomputeLegs(
  s: Schedule,
  opts: { date: string; startMin: number; anchor?: Anchor | null; startStation?: string | null },
  stops: StopInput[]
): ComputedLeg[] {
  const sorted = [...stops].sort((a, b) => a.order - b.order);
  const legs: ComputedLeg[] = [];
  let arrival = opts.startMin;
  const first = sorted[0];
  if (opts.startStation && first) {
    const plan = planLeg(s, opts.startStation, first.station_id, opts.startMin, opts.date);
    const arriveMin = (plan.kind === 'impossible' ? opts.startMin : plan.arriveMin) + first.walk_min;
    legs.push({ fromStopId: '', toStopId: first.id, kind: plan.kind, readyMin: opts.startMin, departMin: plan.departMin, arriveMin, segments: plan.segments });
    arrival = arriveMin;
  }
  const groups: StopInput[][] = [];
  for (const st of sorted) {
    const g = groups[groups.length - 1];
    if (g && g[0].station_id === st.station_id) g.push(st);
    else groups.push([st]);
  }
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    const k = opts.anchor ? g.findIndex((v) => v.id === opts.anchor!.stopId) : -1;
    const run = (anchorAt: number) => planGroup(s, opts, g, groups[gi + 1]?.[0] ?? null, arrival, anchorAt, k > 0 ? k : 0);
    const planned = run(k >= 0 ? opts.anchor!.atMin : NaN);
    // History before an inner anchor: the same group planned without it, its first k inner legs verbatim.
    if (k > 0) legs.push(...run(NaN).legs.slice(0, k));
    legs.push(...planned.legs);
    arrival = planned.arrival;
  }
  return legs;
}

/**
 * One station group: venue legs from venue `k` on, then the leg out (to `next`, or the run home).
 * `anchorAt` is the check-in minute at venue `k` (NaN: none). Returns the arrival at the next venue.
 */
function planGroup(
  s: Schedule, opts: { date: string; startStation?: string | null }, g: StopInput[], next: StopInput | null,
  arrival: number, anchorAt: number, k: number
): { legs: ComputedLeg[]; arrival: number } {
  const anchored = !Number.isNaN(anchorAt);
  const kk = anchored ? k : 0;
  const last = g[g.length - 1];
  const walkL = last.walk_min;
  const T = g.reduce((n, v) => n + v.dwell_min, 0);
  const W = (from: number) => { let w = 0; for (let j = from; j + 1 < g.length; j++) w += g[j].walk_min + g[j + 1].walk_min; return w; };
  // A check-in at venue k means the k venues before it had their even share and the walks between
  // them: the station start is counted back from the check-in, so a late crew keeps its later train.
  const S = anchored ? anchorAt - kk * Math.floor(T / g.length) - (W(0) - W(kk)) : arrival;
  const startAt = anchored ? anchorAt : S;
  const target = S + T + W(0) + walkL;
  const earliest = startAt + W(kk) + walkL;
  const base = Math.max(target, earliest);
  const toStation = next ? next.station_id : opts.startStation ?? null;
  // The station total that lands exactly on `board`. Anchored, writing total X also moves S by the
  // shares counted back (k·floor(X/n)), so solve X − k·floor(X/n) = R for the smallest X; it exists
  // and is ≥ R because that function never steps up by more than 1. Boards from `earliest` give R ≥ 0.
  const totalOf = (board: number) => {
    if (!anchored) return board - S - W(0) - walkL;
    const R = board - anchorAt - W(kk) - walkL;
    let X = R;
    while (X - kk * Math.floor(X / g.length) !== R) X++;
    return X;
  };
  const choose = (keep: (j: Journey) => boolean = () => true) => {
    const cands = journeysByBoard(s, last.station_id, toStation!, earliest, target + CHOICE_WINDOW_MIN, opts.date).filter(keep);
    const { kept, pick } = nearTarget(cands, target);
    // A choice shows the first train's departure, even when a downtown walk comes first.
    const firstDep = (c: Journey) => c.segments.find((seg) => seg.kind === 'train')!.dep;
    return { pick, choices: kept.map((c) => ({ total: totalOf(c.boardMin), boardMin: c.boardMin, departMin: firstDep(c) })) };
  };

  let leave = base;
  let out: ComputedLeg | null = null;
  let nextArrival = arrival;
  if (next && !walkOnly(last.station_id, next.station_id)) {
    const { pick, choices } = choose();
    // No train inside the window: ride the first train from `base` (today's rule), impossible only if
    // none is left, so a service gap longer than the window still rides the next train.
    const plan: LegPlan = pick ?? planLeg(s, last.station_id, next.station_id, base, opts.date);
    if (pick) leave = pick.boardMin;
    const arriveMin = (plan.kind === 'impossible' ? base : plan.arriveMin) + next.walk_min;
    out = { fromStopId: last.id, toStopId: next.id, kind: plan.kind, readyMin: leave - walkL, departMin: plan.departMin, arriveMin, segments: plan.segments, choices };
  } else if (next) {
    const plan = planLeg(s, last.station_id, next.station_id, base, opts.date);
    out = { fromStopId: last.id, toStopId: next.id, kind: plan.kind, readyMin: base - walkL, departMin: plan.departMin, arriveMin: plan.arriveMin + next.walk_min, segments: plan.segments };
  } else if (toStation) {
    // The run home: last stop back to the Board at station, first train from `base`. Arriving at the
    // station is arriving at the cars, so no venue walk is added. Nothing may arrive at or after
    // midnight: Live goes idle there and a crawl still riding home would never finish.
    const atStation = base;
    let plan = planLeg(s, last.station_id, toStation, atStation, opts.date);
    if (plan.kind !== 'impossible' && plan.arriveMin >= MINUTES_PER_DAY) {
      // `planLeg` rides the first train out, but a later express can still beat midnight: look at
      // every direct train leaving from here on and take the earliest arrival before it.
      const beat = nextTrips(s, last.station_id, toStation, atStation, opts.date, Infinity)
        .filter((c) => c.arr < MINUTES_PER_DAY)
        .sort((x, y) => x.arr - y.arr || x.dep - y.dep)[0];
      if (beat) plan = { kind: 'train', segments: [{ kind: 'train', ...beat }], departMin: beat.dep, arriveMin: beat.arr };
    }
    const readyMin = atStation - walkL;
    const walking = walkOnly(last.station_id, toStation);
    // A train home that lands after midnight is never offered: picking it would only make the leg impossible.
    const home = walking ? {} : { choices: choose((j) => j.arriveMin < MINUTES_PER_DAY).choices };
    // An impossible run home still ends the night: walking, at the walk's arrival; by train, when the
    // last train home gets in, but never before the crew reaches the station (with no service at all,
    // that is the end). The leg stays impossible: the crew still has no way home.
    const afterMidnight = plan.kind !== 'impossible' && plan.arriveMin >= MINUTES_PER_DAY;
    const end = plan.kind === 'impossible' || afterMidnight
      ? { lastHomeMin: walking ? plan.arriveMin : Math.max(lastTrainHome(s, last.station_id, toStation, opts.date) ?? atStation, atStation) }
      : {};
    out = afterMidnight
      ? { fromStopId: last.id, toStopId: '', kind: 'impossible', readyMin, departMin: atStation, arriveMin: atStation, segments: [], reason: 'after_midnight', ...end, ...home }
      : { fromStopId: last.id, toStopId: '', kind: plan.kind, readyMin, departMin: plan.departMin, arriveMin: plan.kind === 'impossible' ? atStation : plan.arriveMin, segments: plan.segments, ...end, ...home };
  }
  if (out) nextArrival = out.arriveMin;

  // Inner venues kk..n-2 stay their own dwell_min. When they do not fit before the chosen train, the
  // excess comes off the latest inner venues first, down to 0, in the leg times only.
  const legs: ComputedLeg[] = [];
  const V = leave - startAt - W(kk) - walkL;
  const stay: number[] = [];
  for (let j = kk; j + 1 < g.length; j++) stay.push(g[j].dwell_min);
  let excess = stay.reduce((n, m) => n + m, 0) - V;
  for (let i = stay.length - 1; i >= 0 && excess > 0; i--) {
    const cut = Math.min(stay[i], excess);
    stay[i] -= cut;
    excess -= cut;
  }
  let t = startAt;
  for (let j = kk; j + 1 < g.length; j++) {
    const readyMin = t + stay[j - kk];
    const plan = planLeg(s, g[j].station_id, g[j + 1].station_id, readyMin + g[j].walk_min, opts.date);
    const arriveMin = plan.arriveMin + g[j + 1].walk_min;
    legs.push({ fromStopId: g[j].id, toStopId: g[j + 1].id, kind: plan.kind, readyMin, departMin: plan.departMin, arriveMin, segments: plan.segments });
    t = arriveMin;
  }
  if (out) legs.push(out);
  return { legs, arrival: nextArrival };
}
