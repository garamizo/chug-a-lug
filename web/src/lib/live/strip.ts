// The route strip: which stations are behind the crew, where it is now, and what is still ahead.
// One slot per station visit: consecutive places at a station share a slot.
import type { Current } from './current';
import { stationGroups } from '$lib/dwell';
import type { Leg, Stop } from '$lib/types';

export type StripState = 'done' | 'current' | 'next';
export type LinkKind = 'train' | 'walk';
export type StripStation = {
  stops: Stop[]; state: StripState; currentStopId: string | null;
  arriveAt: string | null; arriveBy: LinkKind | null; leaveBy: LinkKind | null;
};

export function stripStations(stops: Stop[], legs: Leg[], here: Current | null, startAt: Date): StripStation[] {
  const groups = stationGroups(stops);
  const count = groups.reduce((n, g) => n + g.length, 0);
  // The closing leg ends at the Board at station (`to_stop` ''), not at any stop. The opening leg's
  // empty end is its `from_stop`; its arrival at the first stop is real and stays.
  legs = legs.filter((l) => l.to_stop !== '');
  const arrive = new Map(legs.map((l) => [l.to_stop, l.arrive_at]));
  // Only a train leg is drawn as track; a walk, or a leg the planner could not make, is a plain line.
  const by = new Map(legs.map((l) => [l.to_stop, l.kind === 'train' ? 'train' as const : 'walk' as const]));
  const link = (stop: Stop | undefined, index: number): LinkKind | null => !stop || index <= 0 || index >= count ? null : by.get(stop.id) ?? 'walk';
  const underway = here?.source === 'clock';
  const at = underway ? groups.findIndex((g) => g.some((s) => s.id === here!.stop?.id)) : -1;
  let index = 0;
  return groups.map((group, g) => {
    const first = index, next = index + group.length;
    index = next;
    return {
      stops: group,
      state: here?.source === 'after' || g < at ? 'done' : g === at ? 'current' : 'next',
      currentStopId: g === at ? here!.stop!.id : null,
      arriveAt: arrive.get(group[0].id) ?? (first === 0 ? startAt.toISOString() : null),
      arriveBy: link(group[0], first),
      leaveBy: link(groups[g + 1]?.[0], next)
    };
  });
}
