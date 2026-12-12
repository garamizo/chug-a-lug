// The one path from stops to leg times, shared by recompute, the preview endpoint and the commit
// endpoint: whatever the editor previews is exactly what a save writes.
import type { ClockContext } from './sim/service';
import { error } from '@sveltejs/kit';
import { metra } from './metra';
import { computeLegs as computeWithSchedule } from '$lib/metra/compute';
import type { DwellChoice, Segment } from '$lib/types';

export type PlanStop = { id: string; order: number; station_id: string; dwell_min: number; walk_min: number };
export type PlannedLeg = {
  fromStopId: string; toStopId: string; kind: 'train' | 'walk' | 'impossible';
  readyAt: string; departAt: string; arriveAt: string; segments: Segment[]; reason?: 'after_midnight';
  /** An impossible run home only: when the night ends anyway (the last train home's arrival). */
  lastHomeAt?: string;
  /** Trains out of a station-last stop, as station totals (not persisted). */
  choices?: DwellChoice[];
};

const VENUE_KINDS = new Set(['bar', 'restaurant', 'other']);

/**
 * The stop shape the planner needs, validated so a malformed editor state cannot reach the planner.
 * Shared by the preview endpoint (a dry run) and the commit endpoint (the real write).
 *
 * `checkVenueFields` additionally requires `name` and `kind` — fields the planner itself never reads,
 * but which the commit endpoint must persist. Checked here, before commit does anything else, so a
 * malformed stop is rejected before the first delete runs rather than partway through the write.
 */
export function readStops(value: unknown, opts?: { checkVenueFields?: boolean }): PlanStop[] {
  if (!Array.isArray(value) || value.length === 0) throw error(400, 'Send the stops to plan.');
  return value.map((raw) => {
    if (!raw || typeof raw !== 'object') throw error(400, 'Invalid stop.');
    const s = raw as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
    const stop = {
      id: String(s.id ?? ''), order: num(s.order), station_id: String(s.station_id ?? ''),
      dwell_min: num(s.dwell_min), walk_min: num(s.walk_min)
    };
    if (!stop.id || !stop.station_id || Number.isNaN(stop.order) || Number.isNaN(stop.dwell_min) || Number.isNaN(stop.walk_min)) {
      throw error(400, 'Each stop needs an id, a station and its minutes.');
    }
    if (opts?.checkVenueFields) {
      const limits = { name: 120, station_id: 32, station_name: 80, place_id: 200, osm_id: 40, address: 200, phone: 40, website: 300 };
      for (const [field, max] of Object.entries(limits)) {
        const text = s[field] ?? '';
        if (typeof text !== 'string' || [...text].length > max) throw error(400, 'Invalid stop details.');
      }
      if (!Number.isSafeInteger(stop.order) || !Number.isInteger(stop.dwell_min) || stop.dwell_min < 0 || stop.dwell_min > 600 ||
          !Number.isInteger(stop.walk_min) || stop.walk_min < 0 || stop.walk_min > 120 ||
          (s.direction !== undefined && !['out', 'back', ''].includes(String(s.direction))) ||
          !Number.isFinite(s.lat ?? 0) || !Number.isFinite(s.lon ?? 0)) throw error(400, 'Invalid stop details.');
      if (!String(s.name ?? '').trim()) throw error(400, 'Each stop needs a name.');
      if (!VENUE_KINDS.has(String(s.kind ?? ''))) throw error(400, 'Each stop needs a kind of bar, restaurant, or other.');
    }
    return stop;
  });
}

/** Leg times for a set of stops, in UTC. Pure apart from reading the cached GTFS schedule. */
export async function computeLegs(opts: {
  context?: ClockContext; date: string; startMin: number;
  startStation?: string | null; stops: PlanStop[];
}): Promise<PlannedLeg[]> {
  const schedule = await metra.getSchedule(opts.context);
  return computeWithSchedule(schedule, opts);
}
