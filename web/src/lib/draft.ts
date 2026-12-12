// Loading and following one itinerary with its stops and legs, shared by the draft's view and
// edit screens (and anything else that shows a draft).
import { pb, subscribe } from './pb';
import type { Itinerary, Leg, Stop } from './types';

export type Draft = { itinerary: Itinerary; stops: Stop[]; legs: Leg[] };

/**
 * `fresh`: the locked-route editor stages its edit from this snapshot, so it must skip the service
 * worker's record cache (old stops beside a current revision would let Save restore them) and its
 * stops and legs must belong to the revision it sends back. The draft view keeps the cache offline.
 */
export async function loadDraft(id: string, opts: { fresh?: boolean } = {}): Promise<Draft> {
  const filter = pb.filter('itinerary = {:id}', { id });
  const cache = opts.fresh ? { cache: 'no-store' as const } : {};
  for (let attempt = 1; ; attempt++) {
    const itinerary = await pb.collection('itineraries').getOne<Itinerary>(id, { expand: 'created_by', ...cache });
    const [stops, legs] = await Promise.all([
      pb.collection('stops').getFullList<Stop>({ filter, sort: 'order,created,id', expand: 'place', ...cache }),
      pb.collection('legs').getFullList<Leg>({ filter, ...cache })
    ]);
    if (!opts.fresh || itinerary.status !== 'locked') return { itinerary, stops, legs };
    const latest = await pb.collection('itineraries').getOne<Itinerary>(id, { fields: 'plan_revision,legs_pending,status', ...cache });
    if (!itinerary.legs_pending && !latest.legs_pending && latest.status === itinerary.status && latest.plan_revision === itinerary.plan_revision) {
      return { itinerary, stops, legs };
    }
    if (attempt === 3) throw new Error('The Route changed while it was loading.');
  }
}

/** A read started by the route's `load`, so it overlaps the page's own code loading (and starts
 *  on the tap itself when SvelteKit preloads). */
export type EarlyDraft = { id: string; at: number; read: Promise<Draft> };
const EARLY_MAX_AGE_MS = 5_000;

export function preloadDraft(id: string, opts: { fresh?: boolean } = {}): EarlyDraft {
  const read = loadDraft(id, opts);
  read.catch(() => {});
  return { id, at: Date.now(), read };
}

/** The early read if it is for this draft and recent — a preload from a hover long ago may be
 *  stale, and the page's realtime subscription only starts once it mounts. Otherwise a new read. */
export function draftFrom(early: EarlyDraft | undefined, id: string, opts: { fresh?: boolean } = {}): Promise<Draft> {
  return early && early.id === id && Date.now() - early.at < EARLY_MAX_AGE_MS ? early.read : loadDraft(id, opts);
}

/** Calls `onchange` whenever the itinerary, its stops, or its legs change. Returns the unsubscribe. */
export function watchDraft(id: string, onchange: () => void): () => void {
  const filter = pb.filter('itinerary = {:id}', { id });
  // The page's first read can predate the subscription: the planner writes the run home last, and a
  // leg created in that gap raises no event. Reading once more when all three are live closes it.
  let pending = 3;
  const ready = () => { if (--pending === 0) onchange(); };
  const unsubs = [subscribe('stops', filter, onchange, ready), subscribe('legs', filter, onchange, ready), subscribe('itineraries', pb.filter('id = {:id}', { id }), onchange, ready)];
  return () => unsubs.forEach((u) => u());
}
