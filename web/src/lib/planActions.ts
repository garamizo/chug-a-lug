// How an itinerary screen changes a plan. The draft screens write records as they always have; the
// live editor passes a staging implementation of the same shape, so `ItineraryView` never knows
// which one it is driving.
import { goto } from '$app/navigation';
import { pb } from '$lib/pb';
import { track } from '$lib/sends';
import { copy, overCap } from '$lib/labels';
import { failText, titleError } from '$lib/routeTitle';
import { editStation, type StationIntent, type StationResult } from '$lib/dwell';
import type { Itinerary, Stop } from '$lib/types';

export type { StationIntent, StationResult };

export type PlanActions = {
  /** Absent on the live editor: The Route's start time is fixed once the crew is riding it. */
  setStartTime?: (hm: string) => void | Promise<void>;
  /** Absent on the live editor, like `setStartTime`. The station the crew boards at; null clears it. */
  setStartStation?: (station: { id: string; name: string }) => void | Promise<void>;
  setDwell: (stopId: string, dwellMin: number) => void | Promise<void>;
  /** One station edit, fitted against the latest plan and applied all or nothing. */
  applyStation: (intent: StationIntent) => Promise<StationResult>;
  move: (stopId: string, dir: -1 | 1) => void | Promise<void>;
  remove: (stopId: string) => void | Promise<void>;
  add: (stationId: string, side: 'left' | 'right') => void;
  /** Present where the name may change. Rejects with copy the name box shows under itself. */
  rename?: (title: string) => Promise<void>;
  /** Present alongside `rename`: called when the box reverts an in-progress rename without
   *  committing it — Escape, or a blur back to an empty/unchanged value — so a caller tracking a
   *  refusal separately from `rename`'s own promise (see the live editor's `renameRefused`) knows
   *  to clear it. `ItineraryView` still writes nothing itself; this is just a notification. */
  renameCancelled?: () => void;
};

// Station edits queue per route, across the action objects a screen builds on every reload: each
// one reads the stops only once the edit before it has landed, so two quick edits never fit against
// stale minutes and undo each other.
const stationQueues = new Map<string, Promise<unknown>>();

/** The draft behaviour: every change is a write, and the recompute hook follows it. */
export function recordActions(itineraryId: string, onerror: (message: string) => void): PlanActions {
  const fail = (err: unknown) => onerror(failText(err));

  /** Read, fit and write one edit as a single batch: PocketBase applies all of it or none. No retry:
   *  a failure (even one whose outcome is unknown) is reported, and the draft's watch re-reads. */
  async function writeStation(intent: StationIntent): Promise<StationResult> {
    try {
      const [stops, itinerary] = await Promise.all([
        pb.collection('stops').getFullList<Stop>({ filter: pb.filter('itinerary = {:id}', { id: itineraryId }), sort: 'order,created' }),
        pb.collection('itineraries').getOne<Itinerary>(itineraryId, { fields: 'id,start_station' })
      ]);
      const edit = editStation(stops, intent, { startStation: !!itinerary.start_station });
      if (!edit) return { ok: true, zeroed: [] };
      if (!edit.ok) return { ok: false, message: overCap(edit.name) };
      const was = new Map(stops.map((s) => [s.id, s]));
      const batch = pb.createBatch();
      let writes = 0;
      if (edit.deleted) { batch.collection('stops').delete(edit.deleted); writes++; }
      for (const row of edit.rows) {
        const old = was.get(row.id)!;
        const data: { order?: number; dwell_min?: number } = {};
        if (row.order !== old.order) data.order = row.order;
        if (row.dwell_min !== old.dwell_min) data.dwell_min = row.dwell_min;
        if (Object.keys(data).length) { batch.collection('stops').update(row.id, data); writes++; }
      }
      if (writes) await batch.send();
      return { ok: true, zeroed: edit.zeroed };
    } catch (err) {
      return { ok: false, message: failText(err) };
    }
  }

  function applyStation(intent: StationIntent): Promise<StationResult> {
    const next = (stationQueues.get(itineraryId) ?? Promise.resolve()).then(() => writeStation(intent));
    stationQueues.set(itineraryId, next);
    void next.then(() => { if (stationQueues.get(itineraryId) === next) stationQueues.delete(itineraryId); });
    // Counted as one send from the read to the batch: a full load in between would see half an edit.
    return track(next);
  }
  const report = (result: StationResult) => { if (!result.ok) onerror(result.message); };

  return {
    async setStartTime(hm) {
      try { await pb.collection('itineraries').update(itineraryId, { start_time: hm }); } catch (err) { fail(err); }
    },
    async setStartStation(station) {
      try { await pb.collection('itineraries').update(itineraryId, { start_station: station.id, start_station_name: station.name }); } catch (err) { fail(err); }
    },
    async setDwell(stopId, dwellMin) {
      try { await pb.collection('stops').update(stopId, { dwell_min: dwellMin }); } catch (err) { fail(err); }
    },
    applyStation,
    move: async (stopId, dir) => report(await applyStation({ kind: 'move', stopId, dir })),
    remove: async (stopId) => report(await applyStation({ kind: 'remove', stopId })),
    add(stationId, side) {
      void goto(`/plan/${itineraryId}/add?station=${encodeURIComponent(stationId)}&side=${side}`);
    },
    async rename(title) {
      try { await pb.collection('itineraries').update(itineraryId, { title }); }
      catch (err) { throw new Error(titleError(err) ?? ((err as Error).message || copy.genericError)); }
    }
  };
}
