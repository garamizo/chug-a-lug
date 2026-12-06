// What changed in the plan, and the Bulletin that describes it. The Conductor edits the words before
// they go out, so this only has to be right enough to save typing in a loud bar.
import { sameTime } from '$lib/departures';
import { stationGroups } from '$lib/dwell';
import { copy } from '$lib/labels';
import { fmtTime } from '$lib/time';
import type { BulletinKind } from '$lib/types';
export type { BulletinKind };

export type DiffStop = { id: string; name: string; order: number; station_name: string; station_id: string; dwell_min: number };
export type DiffLeg = { from_stop: string; to_stop: string; depart_at: string };
/** `legs`: the planned legs; `picked`: last-stop ids of the station visits whose departure was picked. */
export type PlanSnapshot = { stops: DiffStop[]; legs: DiffLeg[]; picked: string[] };
export type Change =
  | { kind: 'hold'; stopName: string; departAt: string | null }
  | { kind: 'annul'; stopName: string }
  | { kind: 'extra'; stopName: string; stationName: string }
  | { kind: 'reroute'; stopName: string; beforeName: string };

/**
 * A Hold is one per station visit whose departure the Conductor picked in this edit and whose
 * out-leg departure differs from the saved one (compared as instants: a record and a preview spell
 * them differently). A baseline parked by an older editor, without legs, gives none. A train that moved only because of an earlier pick,
 * or typed minutes that kept the departure, give none.
 */
export function planDiff(before: PlanSnapshot, after: PlanSnapshot): Change[] {
  const changes: Change[] = [];
  const byId = new Map(before.stops.map((s) => [s.id, s]));
  const afterById = new Map(after.stops.map((s) => [s.id, s]));
  const ordered = [...after.stops].sort((a, b) => a.order - b.order);
  const departOf = (legs: DiffLeg[] | undefined, id: string) => (legs ?? []).find((l) => l.from_stop === id)?.depart_at ?? null;
  // The saved visits, in saved order: a visit's baseline is the train its saved last place left on.
  const beforeVisits = stationGroups(before.stops);

  for (const stop of before.stops) {
    if (!afterById.has(stop.id)) changes.push({ kind: 'annul', stopName: stop.name });
  }
  for (const stop of ordered) {
    if (!byId.has(stop.id)) changes.push({ kind: 'extra', stopName: stop.name, stationName: stop.station_name });
  }
  const picked = new Set(after.picked ?? []);
  for (const group of stationGroups(ordered)) {
    const last = group[group.length - 1];
    // Any stop of the visit counts: the pick was recorded on the last stop at the time, and an add
    // after it or a removal of it changes which stop is last. A picked stop moved into another visit
    // marks that visit picked; the Hold still needs a changed departure, so that is acceptable.
    if (!group.some((g) => picked.has(g.id))) continue;
    // The baseline is the saved visit this one grew from (the latest one sharing a place with it),
    // left from its saved last place: an inner walk out of a place that is last only now is not it.
    const ids = new Set(group.map((g) => g.id));
    const origin = beforeVisits.findLast((v) => v.some((s) => ids.has(s.id)));
    const was = origin ? departOf(before.legs, origin[origin.length - 1].id) : null;
    const now = departOf(after.legs, last.id);
    if (was && now && !sameTime(was, now)) changes.push({ kind: 'hold', stopName: last.name, departAt: now });
  }
  // A reorder is reported once, on the stop that moved earliest in the new plan.
  const kept = ordered.filter((s) => byId.has(s.id));
  const wasOrder = kept.map((s) => byId.get(s.id)!.order);
  const moved = kept.find((s, i) => wasOrder.slice(i + 1).some((o) => o < byId.get(s.id)!.order));
  if (moved) {
    const after = kept[kept.indexOf(moved) + 1];
    changes.push({ kind: 'reroute', stopName: moved.name, beforeName: after?.name ?? '' });
  }
  return changes;
}

const RANK: Record<Change['kind'], number> = { reroute: 5, extra: 4, annul: 3, hold: 2 };

export function bulletinKind(changes: Change[]): BulletinKind {
  const top = [...changes].sort((a, b) => RANK[b.kind] - RANK[a.kind])[0];
  return top?.kind ?? 'message';
}

export function bulletinText(changes: Change[]): string {
  return changes.map((c) => {
    switch (c.kind) {
      case 'hold': return c.departAt
        ? `${copy.bulletinHold} ${c.stopName} ${copy.bulletinUntil} ${fmtTime(c.departAt)}.`
        : `${copy.bulletinHoldPlain} ${c.stopName}.`;
      case 'annul': return `${c.stopName} ${copy.bulletinAnnul}`;
      case 'extra': return `${copy.bulletinExtra} ${c.stopName}, ${c.stationName}.`;
      case 'reroute': return `${copy.bulletinReroute} ${c.stopName} ${copy.bulletinBefore} ${c.beforeName}.`;
    }
  }).join(' ');
}
