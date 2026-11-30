// One layover per station: consecutive stops at one station share a total, and the last card at the
// station picks it. With trains to pick from (the planner's choices), each option is the total that
// lands the crawl on that train; otherwise plain half-hour steps. The group's current total is
// always one of the options so the select never shows something the database does not hold.
import type { DwellChoice } from '$lib/types';

export type DwellOption = { value: number; depart?: Date; current?: boolean };

export const GENERIC_DWELL = [0, 30, 60, 90, 120, 150, 180, 240];
/** The schema's cap on one stop's `dwell_min` (`1758400000_planning.js`). */
const MAX_DWELL = 600;

/** Stops in crawl order, cut into runs of consecutive stops at one station. */
export function stationGroups<T extends { id: string; order: number; station_id: string }>(stops: T[]): T[][] {
  const groups: T[][] = [];
  for (const s of [...stops].sort((a, b) => a.order - b.order)) {
    const g = groups.at(-1);
    if (g && g[0].station_id === s.station_id) g.push(s); else groups.push([s]);
  }
  return groups;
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
