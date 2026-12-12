// What stops the Conductor saving. The rule is narrow on purpose: legs before the crawl's position
// are history and can look as broken as they like — the day already happened that way.
import { copy } from '$lib/labels';
import { currentStop } from '$lib/live/current';
import type { Leg, Stop } from '$lib/types';

export type CohesionStop = { id: string; order: number; name: string };
export type CohesionLeg = { fromStopId: string; toStopId: string; kind: 'train' | 'walk' | 'impossible'; reason?: string };
export type Blocker = { code: 'impossible_leg'; message: string };

/** Where the crew is on the event day, or null off it (no leg is history then). `stopId` is a
 *  candidate-plan stop id when `source` is 'clock'. */
export type Position = { stopId: string | null; source: 'before' | 'clock' | 'after' } | null;

/**
 * Where the saved plan's clock puts the crew, mapped onto the candidate stops. The saved plan is
 * what the crew is actually riding; the candidate is only a proposal, so it never sets the position.
 * If the crew's stop was removed, start at its first replacement between the surviving neighbors.
 * With no replacement use the next survivor, or the last candidate if nothing after it remains.
 *
 * A legacy plan missing an intermediate leg has no reliable clock. Block every impossible leg.
 */
export function savedPosition(saved: { stops: Stop[]; legs: Leg[]; startAt: Date }, candidateIds: string[], now: Date, eventDay: boolean): Position {
  if (!eventDay) return null;
  const leaves = new Set(saved.legs.map((l) => l.from_stop));
  const inner = [...saved.stops].sort((a, b) => a.order - b.order).slice(0, -1);
  if (inner.some((s) => !leaves.has(s.id))) return { stopId: null, source: 'before' };
  const here = currentStop(saved.stops, saved.legs, now, { startAt: saved.startAt });
  if (here.source === 'before' || !here.stop) return { stopId: null, source: 'before' };
  if (here.source === 'after') return { stopId: null, source: 'after' };
  const keep = new Set(candidateIds);
  const ordered = [...saved.stops].sort((a, b) => a.order - b.order);
  const from = ordered.findIndex((s) => s.id === here.stop!.id);
  if (keep.has(here.stop.id)) return { stopId: here.stop.id, source: 'clock' };
  const previous = ordered.slice(0, from).reverse().find(s => keep.has(s.id));
  const next = ordered.slice(from + 1).find(s => keep.has(s.id));
  const start = previous ? candidateIds.indexOf(previous.id) + 1 : 0;
  const end = next ? candidateIds.indexOf(next.id) : candidateIds.length;
  const savedIds = new Set(ordered.map(s => s.id));
  const replacement = candidateIds.slice(start, end).find(id => !savedIds.has(id));
  return { stopId: replacement ?? next?.id ?? candidateIds.at(-1) ?? null, source: 'clock' };
}

/**
 * Impossible legs the Conductor can still act on: every one before the crawl or off the event day,
 * none after it, and on the event day those from the position's stop on. A leg behind the crew is
 * history and can look as broken as it likes. Shared by the editor's Save gate, the commit
 * endpoint and recompute so a save cannot land "broken" by a looser definition than the gate's.
 *
 * The run home (`toStopId` '') does not count while the crew is at any stop of the last station:
 * nothing left on the route can change it.
 */
export function impossibleAhead(input: { stops: CohesionStop[]; legs: CohesionLeg[]; position: Position; lastStationIds: string[] }): CohesionLeg[] {
  const bad = input.legs.filter((leg) => leg.kind === 'impossible');
  const { position } = input;
  if (!position || position.source === 'before') return bad;
  if (position.source === 'after') return [];
  const ordered = [...input.stops].sort((a, b) => a.order - b.order);
  const index = new Map(ordered.map((s, i) => [s.id, i]));
  const at = position.stopId === null ? undefined : index.get(position.stopId);
  if (at === undefined) return bad;
  const atLastStation = input.lastStationIds.includes(position.stopId!);
  return bad.filter((leg) => (index.get(leg.fromStopId) ?? -1) >= at
    && !(atLastStation && leg.toStopId === '' && leg.fromStopId !== ''));
}

export function cohesionBlockers(input: {
  stops: CohesionStop[]; legs: CohesionLeg[]; position: Position; lastStationIds: string[];
  /** The station the run home ends at; names a leg whose `toStopId` is ''. */
  homeName?: string;
}): Blocker[] {
  const ordered = [...input.stops].sort((a, b) => a.order - b.order);
  // The opening leg's `fromStopId` is '': the ride starts before any stop on the route.
  const name = (id: string) => (id ? ordered.find((s) => s.id === id)?.name ?? id : copy.theStart);
  // The closing leg's `toStopId` is '': the ride ends at the Board at station, past the last stop.
  const toName = (id: string) => (id ? name(id) : input.homeName || copy.theStart);
  return impossibleAhead(input).map((leg) => ({
    code: 'impossible_leg' as const,
    // Trains home do run after midnight; saying "no train" would contradict the planner's reason.
    message: leg.reason === 'after_midnight'
      ? `${copy.runHomeMidnight} ${copy.blockHint}`
      : `${copy.blockNoTrain} ${name(leg.fromStopId)} ${copy.blockTo} ${toName(leg.toStopId)}. ${copy.blockHint}`
  }));
}
