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

/**
 * Runs `job` once every station edit queued before it on this route has landed, and holds the next
 * ones until it settles. The add page reads, fits and sends its batch through it, so an add never
 * fits against rows a pending remove or move is about to change. A failed job rejects for its caller
 * only; the queue goes on.
 */
export function enqueueStation<T>(itineraryId: string, job: () => Promise<T>): Promise<T> {
  const next = (stationQueues.get(itineraryId) ?? Promise.resolve()).catch(() => undefined).then(job);
  const settled = next.catch(() => undefined);
  stationQueues.set(itineraryId, settled);
  void settled.then(() => { if (stationQueues.get(itineraryId) === settled) stationQueues.delete(itineraryId); });
  return next;
}

/** The draft behaviour: every change is a write, and the recompute hook follows it. */
export function recordActions(itineraryId: string, onerror: (message: string) => void): PlanActions {
  const fail = (err: unknown) => onerror(failText(err));

  /** Read, fit and write one edit as a single batch: PocketBase applies all of it or none. No retry:
   *  a failure (even one whose outcome is unknown) is reported, and the draft's watch re-reads. */
  async function writeStation(intent: StationIntent): Promise<StationResult> {
    try {
      const [stops, itinerary] = await Promise.all([
        pb.collection('stops').getFullList<Stop>({ filter: pb.filter('itinerary = {:id}', { id: itineraryId }), sort: 'order,created,id' }),
        pb.collection('itineraries').getOne<Itinerary>(itineraryId, { fields: 'id,start_station' })
      ]);
      const edit = editStation(stops, intent, { startStation: !!itinerary.start_station });
      if (!edit) return { ok: true, zeroed: [] };
      if (!edit.ok) return { ok: false, message: overCap(edit.name), refused: true };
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
    // Counted as one send from the read to the batch: a full load in between would see half an edit.
    return track(enqueueStation(itineraryId, () => writeStation(intent)));
  }
  const report = (result: StationResult) => { if (!result.ok) onerror(result.message); };

  return {
    async setStartTime(hm) {
      try { await pb.collection('itineraries').update(itineraryId, { start_time: hm }); } catch (err) { fail(err); }
    },
    async setStartStation(station) {
      try { await pb.collection('itineraries').update(itineraryId, { start_station: station.id, start_station_name: station.name }); } catch (err) { fail(err); }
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
