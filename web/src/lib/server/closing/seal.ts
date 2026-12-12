// Closing Time, sealed by the server: once the night is over, read it once from the database, build the
// reel with the same pure code the phones used, copy its pictures, and save one closing_snapshots record
// per (route, event date, run). Nothing chases changes that land while a build runs, and nothing
// rewrites a sealed record.
import type PocketBase from 'pocketbase';
import { closingPassed } from '$lib/live/closingTime';
import { countingMutes, forfeited, latestCutoffs } from '$lib/live/mutes';
import { buildReel, stopWindows } from '$lib/live/reel';
import { planImages, sealSlides, type ImageWant } from '$lib/live/sealed';
import { spikes } from '$lib/live/spikes';
import { ROSTER_FIELDS, riderFilter, ridersOnly } from '$lib/roles';
import { dayBounds, localToUtc, parseHm } from '$lib/time';
import type { ChatMessage, ClosingSnapshot, DrinkEntry, Itinerary, Leg, Media, Reaction, Stop, UserRecord } from '$lib/types';
import { withItineraryQueue } from '../recompute';
import { simulationClock } from '../sim/clock';
import type { ClockContext } from '../sim/service';

export type SealResult = { status: 'not_yet' } | { status: 'sealed'; snapshot: ClosingSnapshot } | { status: 'no_route' };

/** Per picture; a bigger one is left out of the snapshot. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** A seal later than this after the closing instant (the server was down at Closing Time) is marked late. */
const LATE_MS = 5 * 60_000;
const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif'
};

/**
 * Seals the night of `itineraryId` if Closing Time has passed by `context.eventNow`, or returns the
 * record already sealed. Runs in the itinerary's recompute queue, so it never reads legs mid-rewrite,
 * and under the clock's event-write lease, so a clock seek cannot land mid-seal. A failure (a picture
 * that answered 5xx, a network error) saves nothing; the next call starts over.
 */
export async function sealNight(pb: PocketBase, itineraryId: string, context: ClockContext): Promise<SealResult> {
  // Cheap answers first, outside the queue and the lease: the watcher asks every 30 s, and a quick
  // pass must not take the lease (it would fail a staging clock seek with simClockBusy).
  const early = await precheck(pb, itineraryId, context);
  if (early) return early;
  return withItineraryQueue(itineraryId, () =>
    simulationClock.withEventWrite(context.enabled ? context.revision : undefined, () => seal(pb, itineraryId, context)));
}

const status = (err: unknown) => (err as { status?: number }).status;

function findSnapshot(pb: PocketBase, itinerary: string, eventDate: string, runId: string): Promise<ClosingSnapshot | null> {
  return pb.collection('closing_snapshots')
    .getFirstListItem<ClosingSnapshot>(pb.filter('itinerary = {:itinerary} && event_date = {:eventDate} && run_id = {:runId}', { itinerary, eventDate, runId }))
    .catch((err) => { if (status(err) === 404) return null; throw err; });
}

/**
 * A sealed night, or not yet, answered without the queue or the lease. Not-yet is trusted only when
 * the route has legs: none at all may be a recompute between its delete and create passes, which the
 * queue exists to wait out. Anything else (including a half-written set read here) goes on to `seal`.
 */
async function precheck(pb: PocketBase, itineraryId: string, context: ClockContext): Promise<SealResult | null> {
  let it: Itinerary;
  try {
    it = await pb.collection('itineraries').getOne<Itinerary>(itineraryId);
  } catch (err) {
    if (status(err) === 404) return { status: 'no_route' };
    throw err;
  }
  const existing = await findSnapshot(pb, it.id, it.event_date, context.enabled ? context.runId : '');
  if (existing) return { status: 'sealed', snapshot: existing };
  if (it.legs_pending) return { status: 'not_yet' };
  const byRoute = pb.filter('itinerary = {:id}', { id: it.id });
  const [stops, legs] = await Promise.all([
    pb.collection('stops').getFullList<Stop>({ filter: byRoute, sort: 'order,created,id' }),
    pb.collection('legs').getFullList<Leg>({ filter: byRoute })
  ]);
  if (!legs.length) return null;
  const closedAt = closingPassed({ eventDate: it.event_date, startTime: it.start_time, stops, legs, now: new Date(context.eventNow) });
  return closedAt ? null : { status: 'not_yet' };
}

async function seal(pb: PocketBase, itineraryId: string, context: ClockContext): Promise<SealResult> {
  const eventNow = context.eventNow;
  let it: Itinerary;
  try {
    it = await pb.collection('itineraries').getOne<Itinerary>(itineraryId);
  } catch (err) {
    if (status(err) === 404) return { status: 'no_route' };
    throw err;
  }
  const runId = context.enabled ? context.runId : '';
  // Sealed is sealed: a later recompute that moves the run home does not hide the record.
  const existing = await findSnapshot(pb, it.id, it.event_date, runId);
  if (existing) return { status: 'sealed', snapshot: existing };
  if (it.legs_pending) return { status: 'not_yet' };

  const byRoute = pb.filter('itinerary = {:id}', { id: it.id });
  const [stops, legs] = await Promise.all([
    pb.collection('stops').getFullList<Stop>({ filter: byRoute, sort: 'order,created,id', expand: 'place' }),
    pb.collection('legs').getFullList<Leg>({ filter: byRoute })
  ]);
  // Stops without a run home (legs being written, or a legacy route) close never: not yet.
  const closedAt = closingPassed({ eventDate: it.event_date, startTime: it.start_time, stops, legs, now: new Date(eventNow) });
  if (!closedAt) return { status: 'not_yet' };

  // The night, read once, with the phone's own filters (LiveDay.loadFeed). Dates, not ISO strings:
  // pb.filter writes a Date in PocketBase's stored datetime form.
  const date = it.event_date;
  const bounds = dayBounds(date), w = { id: it.id, start: new Date(bounds.start), end: new Date(bounds.end) };
  const [drinks, media, messages, reactions, roster] = await Promise.all([
    pb.collection('drink_entries').getFullList<DrinkEntry>({ filter: pb.filter('stop.itinerary = {:id} && at >= {:start} && at < {:end}', w), expand: 'user,stop', sort: 'at,action_order,created,id' }),
    pb.collection('media').getFullList<Media>({ filter: pb.filter('(itinerary = {:id} || stop.itinerary = {:id}) && at >= {:start} && at < {:end}', w), expand: 'user', sort: 'at,created,id' }),
    pb.collection('chat_messages').getFullList<ChatMessage>({ filter: pb.filter('itinerary = {:id} && at >= {:start} && at < {:end}', w), expand: 'user', sort: 'at,created,id' }),
    pb.collection('reactions').getFullList<Reaction>({ filter: pb.filter('itinerary = {:id} && at >= {:start} && at < {:end}', w) }),
    pb.collection('users').getFullList<UserRecord>({ fields: ROSTER_FIELDS })
  ]);

  // LiveDay.riderRows / riderFeed / spikeEvents / closingReel, on the event date.
  const isRider = riderFilter(roster);
  const cut = latestCutoffs(countingMutes(roster, date, closedAt));
  const feed = {
    drinks: forfeited(ridersOnly(drinks, isRider), cut),
    media: forfeited(ridersOnly(media, isRider), cut),
    messages: forfeited(ridersOnly(messages, isRider), cut)
  };
  const startAt = localToUtc(date, parseHm(it.start_time));
  const slides = buildReel({
    itineraryTitle: it.title, eventDate: date, stops, windows: stopWindows(stops, legs, startAt, closedAt),
    ...feed, reactions, spikes: spikes({ ...feed, stops, date, closedAt }), date, closedAt
  });

  const files = await copyPictures(pb, planImages(slides, feed.media, stops), feed.media, stops);
  const stored = new Map([...files].map(([key, f]) => [key, f?.name ?? null]));
  const sealedSlides = sealSlides(slides, stored);
  const late = Date.parse(eventNow) - Date.parse(closedAt) > LATE_MS;

  const form = new FormData();
  form.set('itinerary', it.id);
  form.set('plan_base', it.plan_revision ?? '');
  form.set('event_date', date);
  form.set('run_id', runId);
  form.set('closed_at', closedAt);
  form.set('slides', JSON.stringify(sealedSlides));
  form.set('sealed_late', String(late));
  for (const f of files.values()) if (f) form.append('images', f);
  let snapshot: ClosingSnapshot;
  try {
    snapshot = await pb.collection('closing_snapshots').create<ClosingSnapshot>(form);
  } catch (err) {
    // Another seal (another server process, or a create retried after its answer was lost) won.
    const winner = await findSnapshot(pb, it.id, date, runId);
    if (winner) return { status: 'sealed', snapshot: winner };
    if (status(err) === 409) return { status: 'not_yet' };
    // A permanent failure repeats on every watcher tick: say why, once per attempt.
    console.error('[closing] seal failed', it.id, (err as { response?: unknown }).response ?? err);
    throw err;
  }
  const dropped = [...files.values()].filter((f) => !f).length;
  await pb.collection('event_log').create({
    itinerary: it.id, kind: 'closing_sealed', at: eventNow,
    payload: { snapshot: snapshot.id, closed_at: closedAt, late, run_id: runId, slides: sealedSlides.length, images: snapshot.images.length, dropped }
  }).catch((err) => { console.error('[closing] log', it.id, err); });
  return { status: 'sealed', snapshot };
}

/**
 * Downloads each wanted picture at the size the reel shows it. A 404, a picture over the cap or of a
 * type the snapshot cannot hold maps to null (left out for good); any other failure throws.
 */
async function copyPictures(pb: PocketBase, wants: ImageWant[], media: Media[], stops: Stop[]): Promise<Map<string, File | null>> {
  const out = new Map<string, File | null>();
  if (!wants.length) return out;
  const mediaById = new Map(media.map((m) => [m.id, m]));
  const placeById = new Map(stops.flatMap((s) => (s.expand?.place ? [[s.expand.place.id, s.expand.place] as const] : [])));
  for (const want of wants) {
    if (out.has(want.key)) continue;
    const record = want.source === 'media' ? mediaById.get(want.recordId) : placeById.get(want.recordId);
    if (!record) { out.set(want.key, null); continue; }
    // A fresh token per picture: one minted up front can expire partway through a slow copy.
    const got = await download(pb.files.getURL(record, want.file, { thumb: want.thumb, token: await pb.files.getToken() }));
    const ext = got && EXT[got.type];
    // `media_<id>.jpg` / `place_<stopId>.jpg`: kept as sent (pb_hooks/closing.pb.js), so the slides can name it now.
    out.set(want.key, got && ext ? new File([got.bytes as BlobPart], `${want.key.replace(':', '_')}.${ext}`, { type: got.type }) : null);
  }
  return out;
}

async function download(url: string): Promise<{ bytes: Uint8Array; type: string } | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (res.status === 404) { await res.body?.cancel(); return null; }
  if (!res.ok) { await res.body?.cancel(); throw new Error(`Picture download failed: ${res.status}`); }
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (Number(res.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES || !res.body) { await res.body?.cancel(); return null; }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_IMAGE_BYTES) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  if (!size) return null;
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) { bytes.set(c, offset); offset += c.byteLength; }
  return { bytes, type };
}
