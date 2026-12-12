// The live editor's model. Every change is a new plan object rather than a write, so the Crew's
// boards keep showing the route as it stands until the Conductor saves the whole thing at once.
import type { Stop, VenueKind } from '$lib/types';
import { addToStation, editStation, stationGroups, type StationEdit, type StationIntent, type StationResult } from '$lib/dwell';
import { overCap } from '$lib/labels';
import type { DiffLeg, PlanSnapshot } from '$lib/live/diff';

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/**
 * A PocketBase record id, generated here rather than by the server. A staged stop therefore has its
 * final id from the moment it is invented, which is what makes the save idempotent: a retry after a
 * half-finished commit collides with its own id instead of creating the bar twice.
 */
export function newRecordId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(15));
  return Array.from(bytes, (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join('');
}

export type StagedStop = {
  id: string;
  /**
   * Staged in this session: the commit creates it rather than updating it. The flag is load-bearing
   * on the way out — /api/plan/commit uses it to tell "a stop I am adding" from "a stop that should
   * already exist", and refuses the save as stale if a non-new stop is missing from the database.
   */
  isNew?: boolean;
  order: number; name: string; kind: VenueKind; station_id: string; station_name: string;
  dwell_min: number; walk_min: number; direction: 'out' | 'back' | '';
  /**
   * Venue details, flattened to the field names /api/plan/commit writes on create. A stop that
   * already exists carries none of them: the commit never updates venue fields, because the live
   * editor cannot re-point a stop at a different bar.
   */
  place?: string; place_id?: string; osm_id?: string; address?: string; lat?: number; lon?: number;
  phone?: string; website?: string;
};
/** `picked`: the stops whose departure dropdown was used in this session (the edits that move a train). */
export type StagedPlan = { revision?: string; stops: StagedStop[]; removed: string[]; picked: string[]; title?: string };
/** `startStation`: the route's Board at, if any. Without one the first station is the opening one. */
export type StationOpts = { startStation?: string };

const renumber = (stops: StagedStop[]): StagedStop[] => stops.map((s, i) => ({ ...s, order: i + 1 }));
const sorted = (stops: StagedStop[]) => [...stops].sort((a, b) => a.order - b.order);

export function stagePlan(stops: Stop[]): StagedPlan {
  return {
    stops: renumber(sorted(stops.map((s) => ({
      id: s.id, order: s.order, name: s.name, kind: s.kind ?? 'bar', station_id: s.station_id,
      station_name: s.station_name, dwell_min: s.dwell_min ?? 60, walk_min: s.walk_min ?? 5,
      direction: s.direction ?? ''
    })))),
    removed: [], picked: []
  };
}

/**
 * One station edit applied to the staged plan, fitted as the draft fits its rows, so the station
 * keeps its departure. A refused edit (a place over the cap) returns the plan unchanged.
 */
export function applyStationIntent(plan: StagedPlan, intent: StationIntent, opts: StationOpts = {}): { plan: StagedPlan; result: StationResult } {
  const edit = editStation(plan.stops, intent, { startStation: !!opts.startStation });
  if (!edit) return { plan, result: { ok: true, zeroed: [] } };
  if (!edit.ok) return { plan, result: { ok: false, message: overCap(edit.name), refused: true } };
  let picked = plan.picked ?? [];
  if (intent.kind === 'pick' && !picked.includes(intent.lastStopId)) picked = [...picked, intent.lastStopId];
  // A removed stop's pick moves to what is left of its visit, so the Bulletin still sees it.
  if (edit.deleted && picked.includes(edit.deleted)) {
    const gone = edit.deleted;
    const visit = stationGroups(plan.stops).find((g) => g.some((s) => s.id === gone))?.filter((s) => s.id !== gone) ?? [];
    picked = picked.filter((id) => id !== gone);
    const heir = visit.at(-1)?.id;
    if (heir && !picked.includes(heir)) picked = [...picked, heir];
  }
  return {
    plan: { ...withEdit(plan, edit), picked },
    result: { ok: true, zeroed: edit.zeroed }
  };
}

function withEdit(plan: StagedPlan, edit: Extract<StationEdit<StagedStop>, { ok: true }>): StagedPlan {
  const going = edit.deleted ? plan.stops.find((s) => s.id === edit.deleted) : undefined;
  return {
    ...plan,
    stops: renumber(edit.rows),
    // A staged stop was never written, so there is nothing for the server to delete.
    removed: going && !going.isNew ? [...plan.removed, going.id] : plan.removed
  };
}

/** Only stops at the same station swap places; the line decides everything else, as in the planner. */
export function moveStop(plan: StagedPlan, stopId: string, dir: -1 | 1, opts: StationOpts = {}): StagedPlan {
  return applyStationIntent(plan, { kind: 'move', stopId, dir }, opts).plan;
}

export function removeStop(plan: StagedPlan, stopId: string, opts: StationOpts = {}): StagedPlan {
  return applyStationIntent(plan, { kind: 'remove', stopId }, opts).plan;
}

/** A new stop starts at 0 minutes; joining a station, it keeps that station's departure. */
export function addStop(plan: StagedPlan, stop: Omit<StagedStop, 'id' | 'order' | 'isNew'>, index: number, opts: StationOpts = {}): StagedPlan {
  return addStopIntent(plan, stop, index, opts).plan;
}

/** `addStop`, with what it did: the places it left with no time, or the refusal. */
export function addStopIntent(plan: StagedPlan, stop: Omit<StagedStop, 'id' | 'order' | 'isNew'>, index: number, opts: StationOpts = {}): { plan: StagedPlan; result: StationResult } {
  const edit = addToStation(sorted(plan.stops), { ...stop, id: newRecordId(), isNew: true, order: 0 }, index, { startStation: !!opts.startStation });
  if (!edit.ok) return { plan, result: { ok: false, message: overCap(edit.name), refused: true } };
  return { plan: withEdit(plan, edit), result: { ok: true, zeroed: edit.zeroed } };
}

/**
 * A staged plan parked before the venue picker, read back: null when it is unreadable, empty or
 * older than `maxAgeMs`. A park written by an older editor has no picks and no legs in its baseline;
 * the baseline then takes the saved legs (`savedLegs`, read from the records again), which are what
 * it would have held, so the Bulletin can still diff against it.
 */
export function restoreParked(raw: string, savedLegs: DiffLeg[], now: number, maxAgeMs: number): { plan: StagedPlan; before: PlanSnapshot } | null {
  try {
    const parked = JSON.parse(raw) as { plan?: StagedPlan; before?: Partial<PlanSnapshot>; parkedAt?: number };
    if (!parked.plan?.stops?.length || !parked.before?.stops) return null;
    if (typeof parked.parkedAt !== 'number' || now - parked.parkedAt > maxAgeMs) return null;
    return {
      plan: { ...parked.plan, picked: parked.plan.picked ?? [] },
      before: { stops: parked.before.stops, legs: parked.before.legs ?? savedLegs, picked: parked.before.picked ?? [] }
    };
  } catch { return null; }
}

export function commitPayload(plan: StagedPlan, itineraryId: string) {
  return {
    itinerary: itineraryId, revision: plan.revision, stops: plan.stops, removed: plan.removed,
    ...(plan.title !== undefined ? { title: plan.title } : {})
  };
}

/** A rename waits for Save like every other edit to The Route. */
export function setTitle(plan: StagedPlan, title: string): StagedPlan {
  return { ...plan, title };
}
