// Rebuild legs from the static schedule. Each itinerary publishes complete batches in queue order.
import { simulationClock } from './sim/clock';
import type { ClockContext } from './sim/service';
import { adminPb } from './pb';
import { localToUtc, parseHm } from '$lib/time';
import { stationGroups } from '$lib/dwell';
import { isEventDay } from '$lib/live/planClock';
import { computeLegs } from './plan';
import { impossibleAhead, savedPosition, type Position } from '$lib/live/cohesion';
import type { Itinerary, Leg, Stop } from '$lib/types';

const queues = new Map<string, Promise<unknown>>();

/**
 * Commits, recomputes and Closing Time share this queue. A seal waits for all earlier edits.
 */
export function withItineraryQueue<T>(itineraryId: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(itineraryId) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  queues.set(itineraryId, run);
  // The derived promise never rejects, so `.finally` cannot produce an unhandled rejection.
  void run.catch(() => undefined).finally(() => { if (queues.get(itineraryId) === run) queues.delete(itineraryId); });
  return run;
}

/**
 * Queues a recompute for one itinerary. The returned promise settles with the counts, but callers
 * may ignore it: the chain always carries its own catch, so a failure logs instead of surfacing as
 * an unhandled rejection (which would take the Node server down).
 */
export function recomputeItinerary(
  itineraryId: string, context?: ClockContext,
  /** The crew's position the caller already captured (the commit endpoint, before it changed anything). Omitted: worked out from the legs being replaced. */
  opts?: { position?: Position }
): Promise<{ legs: number; impossible: number; impossibleAhead: number }> {
  const run = withItineraryQueue(itineraryId, () => simulationClock.withEventWrite(context?.enabled ? context.revision : undefined,
    captured => doRecompute(itineraryId, context ?? captured, opts?.position)));
  // `run.catch(...)` marks `run` itself as handled, so a fire-and-forget caller is safe too.
  void run.catch((err) => { console.error('[recompute]', itineraryId, err); });
  return run;
}

async function doRecompute(itineraryId: string, context: ClockContext, given?: Position) {
  const pb = await adminPb();
  // A deleted draft still fires the stops after-delete hook for each cascaded stop, so a missing
  // itinerary is normal: resolve as a no-op instead of rejecting.
  let it: Itinerary;
  try {
    it = await pb.collection('itineraries').getOne<Itinerary>(itineraryId);
  } catch (err) {
    if ((err as { status?: number }).status === 404) return { legs: 0, impossible: 0, impossibleAhead: 0 };
    throw err;
  }
  const stops = await pb.collection('stops').getFullList<Stop>({ filter: pb.filter('itinerary = {:id}', { id: itineraryId }), sort: 'order,created,id' });
  const computed = await computeLegs({
    context, date: it.event_date, startMin: parseHm(it.start_time), startStation: it.start_station || null,
    stops: stops.map((s) => ({ id: s.id, order: s.order, station_id: s.station_id, dwell_min: s.dwell_min ?? 60, walk_min: s.walk_min ?? 5 }))
  });
  const old = await pb.collection('legs').getFullList<Leg>({ filter: pb.filter('itinerary = {:id}', { id: itineraryId }) });
  const batch = pb.createBatch();
  // Only the batch replacing this revision's legs can mark it ready for offline readers.
  if (it.legs_pending) await batch.collection('itineraries').update(itineraryId, { legs_base: it.plan_revision ?? '' });
  for (const leg of old) await batch.collection('legs').delete(leg.id);
  await appendLegs(batch, itineraryId, computed);
  const impossible = computed.filter((l) => l.kind === 'impossible').length;
  // A leg behind the crew is history and can look as broken as it likes (`$lib/live/cohesion`'s own
  // rule, shared with the Save gate): a Conductor cannot fix a train that already left. The count is
  // over the legs just persisted. The position is the caller's when it gave one (a Save, which read
  // the persisted plan before changing it); otherwise it is where the replaced legs' clock puts the
  // crew, over only the stops those legs actually reached (a stop no old leg touches is new, and
  // `stopTimings` would otherwise count it as arrived at the start). A draft has none: every
  // impossible leg counts. `impossible` stays the true total for logging.
  let position: Position = null;
  if (given !== undefined) position = given;
  else if (it.status === 'locked') {
    const touched = new Set(old.flatMap((l) => [l.from_stop, l.to_stop]).filter(Boolean));
    position = savedPosition({ stops: stops.filter((s) => touched.has(s.id)), legs: old, startAt: localToUtc(it.event_date, parseHm(it.start_time)) },
      stops.map((s) => s.id), new Date(context.eventNow), isEventDay(it.event_date, new Date(context.eventNow)));
  }
  const ahead = impossibleAhead({
    stops: stops.map((s) => ({ id: s.id, order: s.order, name: s.name })),
    legs: computed.map((l) => ({ fromStopId: l.fromStopId, toStopId: l.toStopId, kind: l.kind })),
    position, lastStationIds: (stationGroups(stops).at(-1) ?? []).map((s) => s.id)
  }).length;
  await batch.collection('event_log').create({ itinerary: itineraryId, kind: 'recompute', payload: { legs: computed.length, impossible }, at: context.eventNow });
  try {
    await batch.send();
  } catch (err) {
    // A deletion or a newer direct edit (with its own queued recompute) can win this race.
    // Suppress a failed batch only after confirming the work is obsolete.
    if ((err as { status?: number }).status === 400) {
      const obsolete = await pb.collection('itineraries').getOne<Itinerary>(itineraryId, { fields: 'plan_revision,status' })
        .then(latest => it.legs_pending && (latest.status !== 'locked' || latest.plan_revision !== it.plan_revision),
          cause => cause?.status === 404);
      if (obsolete) return { legs: 0, impossible: 0, impossibleAhead: 0 };
    }
    throw err;
  }
  return { legs: computed.length, impossible, impossibleAhead: ahead };
}

// Both publication paths persist exactly the legs they validated.
export async function appendLegs(batch: ReturnType<import('pocketbase').default['createBatch']>, itineraryId: string, computed: Awaited<ReturnType<typeof computeLegs>>) {
  const now = new Date().toISOString();
  for (const leg of computed) {
    await batch.collection('legs').create({
      itinerary: itineraryId, from_stop: leg.fromStopId, to_stop: leg.toStopId, kind: leg.kind, reason: leg.reason ?? '',
      ready_at: leg.readyAt, depart_at: leg.departAt, arrive_at: leg.arriveAt,
      segments: leg.segments, last_home_at: leg.lastHomeAt ?? '', computed_at: now
    });
  }
}
