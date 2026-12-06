// One layover per station: consecutive stops at one station share a total, and the last card at the
// station picks it. With trains to pick from (the planner's choices), each option is the total that
// lands the crawl on that train; otherwise plain half-hour steps. The group's current total is
// always one of the options so the select never shows something the database does not hold.
import type { DwellChoice } from '$lib/types';

export type DwellOption = { value: number; depart?: Date; current?: boolean };

export const GENERIC_DWELL = [0, 30, 60, 90, 120, 150, 180, 240];
/** The schema's cap on one stop's `dwell_min` (`1758400000_planning.js`). */
export const MAX_DWELL = 600;

/** Stops in crawl order, cut into runs of consecutive stops at one station. */
export function stationGroups<T extends { id: string; order: number; station_id: string }>(stops: T[]): T[][] {
  const groups: T[][] = [];
  for (const s of [...stops].sort((a, b) => a.order - b.order)) {
    const g = groups.at(-1);
    if (g && g[0].station_id === s.station_id) g.push(s); else groups.push([s]);
  }
  return groups;
}

export type Place = { id: string; name: string; dwell_min: number; walk_min: number };
export type Fit =
  | { ok: true; minutes: Map<string, number>; zeroed: string[] }
  | { ok: false; reason: 'over_cap'; name: string };

/**
 * Every place's `dwell_min` after a station edit. `places` is the group after the edit, in order;
 * inner places carry their intended minutes and the last takes `total` minus them. A shortfall
 * zeroes the last place first, then the latest inner places. `fresh` ids (just created) are never
 * reported in `zeroed`. A place that would exceed the schema cap refuses the whole edit.
 */
export function fitStation(places: Place[], total: number, opts: { fresh?: string[] } = {}): Fit {
  const minutes = new Map<string, number>();
  const n = places.length;
  places.forEach((p, i) => { if (i < n - 1) minutes.set(p.id, p.dwell_min); });
  const lastId = places[n - 1].id;
  let rest = total - [...minutes.values()].reduce((a, b) => a + b, 0);
  if (rest < 0) {
    let short = -rest;
    rest = 0;
    for (let i = n - 2; i >= 0 && short > 0; i--) {
      const cut = Math.min(short, minutes.get(places[i].id)!);
      minutes.set(places[i].id, minutes.get(places[i].id)! - cut);
      short -= cut;
    }
  }
  minutes.set(lastId, rest);
  for (const p of places) if (minutes.get(p.id)! > MAX_DWELL) return { ok: false, reason: 'over_cap', name: p.name };
  const fresh = new Set(opts.fresh ?? []);
  const zeroed = places.filter((p) => !fresh.has(p.id) && p.dwell_min > 0 && minutes.get(p.id) === 0).map((p) => p.name);
  return { ok: true, minutes, zeroed };
}

/**
 * The station total that keeps the planner's target when the group's places change. The walk budget
 * is twice the group's walks (to and from every place), less the first place's walk at the route's
 * opening station (`opening`: no ride in, so that walk is not inside the arrival).
 */
export function keepTarget(before: Place[], after: Place[], opts: { opening: boolean }): number {
  const budget = (g: Place[]) => 2 * g.reduce((n, p) => n + p.walk_min, 0) - (opts.opening && g.length ? g[0].walk_min : 0);
  const T = before.reduce((n, p) => n + p.dwell_min, 0);
  return Math.max(0, T + budget(before) - budget(after));
}

/** The writes an edit needs: only changed rows, in group order. */
export function changedRows(before: { id: string; dwell_min: number }[], fit: Extract<Fit, { ok: true }>): { id: string; dwell_min: number }[] {
  return before
    .filter((p) => fit.minutes.has(p.id) && fit.minutes.get(p.id) !== p.dwell_min)
    .map((p) => ({ id: p.id, dwell_min: fit.minutes.get(p.id)! }));
}

/** A station edit as the screen asks for it; the action fits it against the latest rows. */
export type StationIntent =
  | { kind: 'minutes'; stopId: string; minutes: number }   // typed time at an inner place
  | { kind: 'pick'; lastStopId: string; total: number }     // departure dropdown
  | { kind: 'remove'; stopId: string }
  | { kind: 'move'; stopId: string; dir: -1 | 1 };
export type StationResult =
  | { ok: true; zeroed: string[] }
  | { ok: false; message: string };

export type StationRow = Place & { order: number; station_id: string; direction?: string };
/** The whole route after a station edit, in crawl order, and the stop it deletes if any. */
export type StationEdit<T extends StationRow> =
  | { ok: true; rows: T[]; deleted: string | null; zeroed: string[] }
  | { ok: false; reason: 'over_cap'; name: string };

/** The station group holding `id` in `seq` (already in crawl order), and whether it is the first. */
function groupAt<T extends StationRow>(seq: T[], id: string): { group: T[]; first: boolean } | null {
  const groups = stationGroups(seq.map((r, i) => ({ id: r.id, station_id: r.station_id, order: i })));
  const gi = groups.findIndex((g) => g.some((r) => r.id === id));
  if (gi < 0) return null;
  const ids = new Set(groups[gi].map((r) => r.id));
  return { group: seq.filter((r) => ids.has(r.id)), first: gi === 0 };
}

function refit<T extends StationRow>(seq: T[], group: T[], total: number, deleted: string | null, fresh?: string[]): StationEdit<T> {
  const fit = fitStation(group, total, { fresh });
  if (!fit.ok) return fit;
  return { ok: true, rows: seq.map((r) => (fit.minutes.has(r.id) ? { ...r, dwell_min: fit.minutes.get(r.id)! } : r)), deleted, zeroed: fit.zeroed };
}

/**
 * Every row after a station edit, fitted so the station keeps its departure (a pick sets it).
 * `startStation`: the route has a Board at, so its first station is not the opening one. Null when
 * there is nothing to do (an unknown stop, a move off the end or across stations).
 * A move renumbers every order to 1…n; a remove leaves the other orders as they are.
 */
export function editStation<T extends StationRow>(rows: T[], intent: StationIntent, opts: { startStation: boolean }): StationEdit<T> | null {
  const seq = [...rows].sort((a, b) => a.order - b.order);
  const id = intent.kind === 'pick' ? intent.lastStopId : intent.stopId;
  const at = groupAt(seq, id);
  if (!at) return null;
  const opening = at.first && !opts.startStation;
  const stored = at.group.reduce((n, p) => n + p.dwell_min, 0);
  switch (intent.kind) {
    case 'minutes': {
      const minutes = Math.max(0, Math.round(intent.minutes));
      return refit(seq, at.group.map((p) => (p.id === id ? { ...p, dwell_min: minutes } : p)), stored, null);
    }
    case 'pick':
      return refit(seq, at.group, intent.total, null);
    case 'remove': {
      const rest = seq.filter((r) => r.id !== id);
      const after = at.group.filter((p) => p.id !== id);
      // A station's only place takes the station and its time with it.
      if (!after.length) return { ok: true, rows: rest, deleted: id, zeroed: [] };
      return refit(rest, after, keepTarget(at.group, after, { opening }), id);
    }
    case 'move': {
      const i = seq.findIndex((r) => r.id === id);
      const j = i + intent.dir;
      if (j < 0 || j >= seq.length || seq[i].station_id !== seq[j].station_id || (seq[i].direction ?? '') !== (seq[j].direction ?? '')) return null;
      const swapped = [...seq];
      [swapped[i], swapped[j]] = [swapped[j], swapped[i]];
      const next = swapped.map((r, k) => ({ ...r, order: k + 1 }));
      const after = groupAt(next, id)!.group;
      return refit(next, after, keepTarget(at.group, after, { opening }), null);
    }
  }
}

/**
 * The route with `newcomer` inserted at `index` of `seq` (crawl order; orders are the caller's), at
 * 0 minutes. Joining an existing station keeps its departure: the newcomer's walks come off the
 * total. A new station just starts at 0; its dropdown sets its stay.
 */
export function addToStation<T extends StationRow>(seq: T[], newcomer: T, index: number, opts: { startStation: boolean }): StationEdit<T> {
  const fresh = { ...newcomer, dwell_min: 0 };
  const next = [...seq];
  next.splice(Math.max(0, Math.min(index, next.length)), 0, fresh);
  const at = groupAt(next, fresh.id)!;
  const before = at.group.filter((p) => p.id !== fresh.id);
  if (!before.length) return { ok: true, rows: next, deleted: null, zeroed: [] };
  const total = keepTarget(before, at.group, { opening: at.first && !opts.startStation });
  return refit(next, at.group, total, null, [fresh.id]);
}

/** A group total spread evenly over its stops (floor, remainder on the last); only the changed ones. */
export function spreadTotal(group: { id: string; dwell_min: number }[], total: number): { id: string; dwell_min: number }[] {
  if (total < 0 || total > MAX_DWELL * group.length) throw new RangeError(`layover ${total} out of range`);
  const share = Math.floor(total / group.length);
  return group
    .map((s, i) => ({ id: s.id, dwell_min: i === group.length - 1 ? total - share * (group.length - 1) : share }))
    .filter((s, i) => s.dwell_min !== group[i].dwell_min);
}

/**
 * Group totals written one pick after another: each pick spreads over what the earlier picks wrote,
 * not over stops that have not reloaded yet (two quick picks would otherwise mix their spreads).
 */
export function groupWriter(setDwell: (id: string, dwellMin: number) => void | Promise<void>) {
  let chain: Promise<void> = Promise.resolve();
  let queued = 0;
  const wrote = new Map<string, number>();
  return (group: { id: string; dwell_min: number }[], total: number): Promise<void> => {
    queued++;
    chain = chain.catch(() => {}).then(async () => {
      for (const s of spreadTotal(group.map((s) => ({ id: s.id, dwell_min: wrote.get(s.id) ?? s.dwell_min })), total)) {
        await setDwell(s.id, s.dwell_min);
        wrote.set(s.id, s.dwell_min);
      }
    }).finally(() => { if (--queued === 0) wrote.clear(); });
    return chain;
  };
}

export function dwellOptions(choices: DwellChoice[], groupSize: number, current: number): DwellOption[] {
  const out: DwellOption[] = choices.length
    ? choices.filter((c) => c.total <= MAX_DWELL * groupSize).map((c) => ({ value: c.total, depart: new Date(c.departAt) }))
    : GENERIC_DWELL.map((value) => ({ value }));
  const hit = out.find((o) => o.value === current);
  if (hit) hit.current = true; else out.push({ value: current, current: true });
  return out.sort((a, b) => a.value - b.value);
}
