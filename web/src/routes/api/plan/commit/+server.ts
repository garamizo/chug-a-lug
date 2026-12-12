import { createHash } from 'node:crypto';
import { simulationClock } from '$lib/server/sim/clock';
import { ClockServiceError } from '$lib/server/sim/service';
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { adminPb, requireUser } from '$lib/server/pb';
import { computeLegs, readStops } from '$lib/server/plan';
import { appendLegs, withItineraryQueue } from '$lib/server/recompute';
import { cohesionBlockers, savedPosition } from '$lib/live/cohesion';
import { checkTitle } from '$lib/server/routeTitle';
import { titleError } from '$lib/routeTitle';
import { copy } from '$lib/labels';
import { localToUtc, parseHm } from '$lib/time';
import { stationGroups } from '$lib/dwell';
import { isEventDay } from '$lib/live/planClock';
import type { BulletinKind } from '$lib/live/diff';
import type { Itinerary, Leg, Stop } from '$lib/types';

// `isNew` is load-bearing, not a hint: a genuinely new stop sent without it is treated as an
// existing one the database doesn't have, and reconcile refuses it as stale rather than creating
// it. Task 9's staged-stop model always sets it on a new stop; this type does not make it required
// only because a kept/updated stop legitimately omits it.
type CommitStop = {
  id: string; isNew?: boolean; order: number; name: string; kind: string; station_id: string;
  station_name: string; dwell_min: number; walk_min: number; direction?: string; place?: string;
  place_id?: string; osm_id?: string; address?: string; lat?: number; lon?: number; phone?: string; website?: string;
};
type CommitBody = {
  revision?: string; clockRevision?: number;
  itinerary?: string; stops?: CommitStop[]; removed?: string[];
  bulletin?: { id: string; kind: BulletinKind; body: string } | null;
  title?: string;
};

// Every write this endpoint makes carries what the editor can actually change about a stop once it
// exists. The venue fields (place, place_id, osm_id, address, lat, lon, phone, website) are set only
// on create: the live editor cannot re-point an existing stop at a different venue, so an update never
// carries them. `direction` is not a venue field — it steers which side of the line the planner draws
// the stop on, and the editor can change it on an existing stop — so it belongs in both. If the editor
// ever grows the power to re-point a stop's venue, this is the line to change.
//
// `direction` is written only when the payload actually sent it: `CommitStop.direction` is optional,
// so an editor that echoes back only the fields it changed can omit it, and defaulting a missing key
// to `''` would silently clear a value nothing asked to clear. An explicit `''` from the client still
// means "clear it" and is written as sent.
const fields = (s: CommitStop) => ({
  order: s.order, name: s.name, kind: s.kind, station_id: s.station_id, station_name: s.station_name,
  dwell_min: s.dwell_min, walk_min: s.walk_min,
  ...(s.direction === undefined ? {} : { direction: s.direction })
});

// Every successful publication advances the revision. A lost reply can be recovered by
// resending the same edit against the same base revision, without repeating the transaction.
export const POST: RequestHandler = async ({ request }) => {
  const user = await requireUser(request, { fresh: true });
  if (!user.is_admin) throw error(403, 'Only the Conductor can change The Route.');

  const body = (await request.json()) as CommitBody;
  const id = String(body.itinerary ?? '');
  const stops = body.stops ?? [];
  const removed = body.removed ?? [];
  if (!/^[a-z0-9]{15}$/.test(id)) throw error(400, 'itinerary id required');
  if (!stops.length) throw error(400, 'Send the stops to save.');

  // Reject invalid persisted fields before building the transaction, including those the planner ignores.
  const planStops = readStops(stops, { checkVenueFields: true });

  if (!Array.isArray(removed) || removed.some(id => typeof id !== 'string')) throw error(400, 'Invalid removals.');
  // The edit's identity: what it changes and the revision it was made against. Not the Bulletin's
  // wording or the preview's clock revision, which a retry after a lost reply may legitimately differ in.
  const revision = createHash('sha256').update(JSON.stringify([
    user.id, id, body.revision ?? '', stops, removed, body.title ?? null, body.bulletin?.id ?? null
  ])).digest('hex');
  const broadcast = body.bulletin?.body ? body.bulletin.id : null;
  const conflict = () => json({ ok: false, stale: true, message: copy.routeMovedOn }, { status: 409 });
  return withItineraryQueue(id, async () => {
    try {
      const pb = await adminPb();
      const itinerary = await pb.collection('itineraries').getOne<Itinerary>(id);
      if (itinerary.status !== 'locked') throw error(409, 'This itinerary is not The Route.');

      // Already published: a retry after a lost reply. Checked before the clock, which may have moved since.
      const base = itinerary.plan_revision ?? '';
      if (itinerary.legs_pending) return conflict();
      if (base === revision) {
        const saved = await pb.collection('legs').getFullList({ filter: pb.filter('itinerary = {:id}', { id }) });
        return json({ ok: true, already: true, legs: saved.length, impossible: 0, broadcast });
      }
      const context = await simulationClock.readContext();
      if (context.enabled && body.clockRevision !== context.revision) throw new ClockServiceError(409, 'simClockConflict', context);
      if ((body.revision ?? '') !== base) return conflict();

      // A rename rides with Save. Checked before any write so a bad name changes nothing.
      let rename: string | null = null;
      if (body.title !== undefined) {
        const check = await checkTitle(pb, body.title, id);
        if (!check.ok) throw error(400, check.message);
        if (check.title !== itinerary.title) rename = check.title;
      }

      // Every persisted stop must be kept or removed exactly once.
      const filter = pb.filter('itinerary = {:id}', { id });
      const savedStops = await pb.collection('stops').getFullList<Stop>({ filter, sort: 'order,created,id' });
      const savedLegs = await pb.collection('legs').getFullList<Leg>({ filter });
      const persisted = new Map(savedStops.map((s) => [s.id, s]));
      const stopIds = stops.map((s) => s.id);
      const kept = stops.filter((s) => !s.isNew).map((s) => s.id);
      const accounted = new Set([...stopIds, ...removed]);
      const stale =
        kept.some((stopId) => !persisted.has(stopId)) ||
        [...persisted.keys()].some((stopId) => !accounted.has(stopId)) ||
        stopIds.length + removed.length !== accounted.size;
      if (stale) return conflict();
      // Only a delete already reflected in the database is skipped; everything else in `removed` is a
      // real delete this request has to make.
      const toRemove = removed.filter((stopId) => persisted.has(stopId));

      // Calculate the position from the saved route. Only the candidate legs ahead of it can block Save.
      const at = context.eventNow;
      const legs = await computeLegs({
        date: itinerary.event_date,
        startMin: parseHm(itinerary.start_time),
        startStation: itinerary.start_station || null,
        stops: planStops, context
      });
      const position = savedPosition(
        { stops: savedStops, legs: savedLegs, startAt: localToUtc(itinerary.event_date, parseHm(itinerary.start_time)) },
        stops.map((s) => s.id), new Date(at), isEventDay(itinerary.event_date, new Date(at))
      );
      const lastStationIds = (stationGroups(stops).at(-1) ?? []).map((s) => s.id);
      const candidateStops = stops.map((s) => ({ id: s.id, order: s.order, name: s.name }));
      const candidateLegs = legs.map((l) => ({ fromStopId: l.fromStopId, toStopId: l.toStopId, kind: l.kind, reason: l.reason }));
      const blockers = cohesionBlockers({
        stops: candidateStops, legs: candidateLegs, position, lastStationIds,
        homeName: itinerary.start_station_name || itinerary.start_station
      });
      // `message` is what `api()` on the client surfaces as the caught error's text; without it the
      // Conductor sees a bare "409 Conflict" instead of the reason (already user-facing copy).
      if (blockers.length) return json({ ok: false, blockers, message: blockers[0].message }, { status: 409 });

      return await simulationClock.withEventWrite(context.enabled ? context.revision : undefined, async () => {
        const batch = pb.createBatch();
        try {
          // Check the revision again under PocketBase's write transaction, including any rename note.
          await batch.collection('itineraries').update(id, {
            plan_base: base, plan_revision: revision, plan_actor: user.id, ...(rename ? { title: rename } : {})
          });
          for (const leg of savedLegs) await batch.collection('legs').delete(leg.id);
          // Identify the stop writes that publish matching legs in this same batch.
          const publication = { headers: { 'X-Plan-Revision': revision } };
          for (const stopId of toRemove) await batch.collection('stops').delete(stopId, publication);
          for (const s of stops) {
            const saved = persisted.get(s.id);
            if (saved) {
              // Each stop write consumes a batch slot and queues a recompute. Ignore omitted fields.
              const patch = fields(s);
              const keys = Object.keys(patch) as Array<keyof typeof patch>;
              if (keys.some(key => patch[key] !== saved[key])) await batch.collection('stops').update(s.id, patch, publication);
              continue;
            }
            await batch.collection('stops').create({
              id: s.id, itinerary: id, ...fields(s), place: s.place ?? '', place_id: s.place_id ?? '',
              osm_id: s.osm_id ?? '', address: s.address ?? '', lat: s.lat ?? 0, lon: s.lon ?? 0,
              phone: s.phone ?? '', website: s.website ?? ''
            }, publication);
          }
          await appendLegs(batch, id, legs);
          if (body.bulletin?.body) {
            const { id: bulletinId, kind, body: text } = body.bulletin;
            await batch.collection('broadcasts').create({ id: bulletinId, itinerary: id, kind, body: text, created_by: user.id });
          }
          await batch.collection('event_log').create({
            itinerary: id, kind: 'plan_edit', actor: user.id, at,
            payload: { stops: stops.length, added: stops.filter(s => s.isNew).length, removed: toRemove.length,
              broadcast, impossible: legs.filter(l => l.kind === 'impossible').length }
          });
          await batch.send();
        } catch (err) {
          const details = JSON.stringify((err as { response?: unknown }).response ?? {}).toLowerCase();
          if (details.includes('route_stale')) return conflict();
          const message = titleError(err) ?? (details.includes('title_taken') ? copy.titleTaken : null);
          if (message) throw error(400, message);
          if ((err as { status?: number }).status === 400) throw error(400, copy.saveFailed);
          throw err;
        }
        // cohesionBlockers already excluded all impossible legs ahead of the saved position.
        return json({ ok: true, legs: legs.length, impossible: 0, broadcast });
      });
    } catch (err) {
      if (err instanceof ClockServiceError) return json({ message: err.message, clock: err.current }, { status: err.status });
      throw err;
    }
  });
};
