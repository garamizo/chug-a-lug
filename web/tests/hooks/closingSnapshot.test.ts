// Closing Time sealed by the server against a live PocketBase: the night is read once, after Closing
// Time, into one closing_snapshots row with its own copies of the pictures, and nothing later touches it.
import { readFile, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PB, get, loginToken, setRole, superuserToken } from './setup';

vi.mock('$lib/server/env', () => ({
  serverEnv: {
    get pbUrl() { return process.env.PB_URL; },
    get pbAdminEmail() { return process.env.PB_ADMIN_EMAIL ?? ''; },
    get pbAdminPassword() { return process.env.PB_ADMIN_PASSWORD ?? ''; },
    clockEnabled: false,
    clockRunId: null
  }
}));
vi.mock('$lib/server/metra', () => ({ metra: {} }));
// The recompute test plans its legs here instead of from a timetable.
const planned = vi.hoisted(() => ({ legs: [] as unknown[] }));
vi.mock('$lib/server/plan', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/server/plan')>()),
  computeLegs: vi.fn(async () => planned.legs)
}));

import { sealNight } from '$lib/server/closing/seal';
import { recomputeItinerary } from '$lib/server/recompute';
import { adminPb } from '$lib/server/pb';
import { simulationClock } from '$lib/server/sim/clock';
import type { ClockContext } from '$lib/server/sim/service';
import type { ClosingSnapshot } from '$lib/types';
import type PocketBase from 'pocketbase';

const DATE = '2026-06-15'; // 18:00 in Chicago is 23:00Z; the train home arrives 03:10Z (22:10 local)
const DURING = '2026-06-16T02:00:00.000Z', JUST_AFTER = '2026-06-16T03:12:00.000Z', DAY_AFTER = '2026-06-17T12:00:00.000Z';
const at = (eventNow: string): ClockContext => ({ enabled: false, eventNow, serverWallNow: new Date().toISOString() });
const JPEG = readFile(new URL('../fixtures/proof.jpg', import.meta.url)).then((b) => new Uint8Array(b));

type Who = { token: string; id: string };
let su = '';
let pb: PocketBase;
let rider: Who, spotter: Who, quiet: Who, gone: Who;
let n = 0;
const tag = () => `${Date.now().toString(36)}${++n}`;

async function suSend<T = Record<string, any>>(method: string, path: string, body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  const res = await fetch(`${PB}${path}`, {
    method, headers: { Authorization: su, ...(form || body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return (res.status === 204 ? {} : await res.json()) as T;
}

async function photo(user: string, stop: string, itinerary: string, when: string) {
  const form = new FormData();
  form.set('user', user); form.set('kind', 'image'); form.set('taken_at', when);
  form.set('file', new Blob([await JPEG], { type: 'image/jpeg' }), 'p.jpg');
  const m = await suSend('POST', '/api/collections/media/records', form);
  // The create hook stamps the server's clock and route: put it back on the night.
  return suSend('PATCH', `/api/collections/media/records/${m.id}`, { at: when, stop, itinerary });
}

/** A two-stop night on DATE, the first stop at a venue with a photo; three photos and a message by `author`, all in the reel. */
async function seedNight(o: { closing?: 'train' | 'missed' | 'none'; author?: Who } = {}) {
  const author = o.author ?? rider, t = tag();
  const it = await suSend('POST', '/api/collections/itineraries/records', {
    title: `Seal ${t}`, event_date: DATE, start_time: '18:00', created_by: rider.id, status: 'draft', start_station: 'AURORA', start_station_name: 'Aurora'
  });
  const pf = new FormData();
  pf.set('ref', `google:seal${t}`); pf.set('source', 'google'); pf.set('name', `Venue ${t}`);
  pf.set('photos', new Blob([await JPEG], { type: 'image/jpeg' }), 'v.jpg');
  const place = await suSend('POST', '/api/collections/places/records', pf);
  const a = await suSend('POST', '/api/collections/stops/records', { itinerary: it.id, order: 0, name: 'First Tap', station_id: 'AURORA', station_name: 'Aurora', place: place.id });
  const b = await suSend('POST', '/api/collections/stops/records', { itinerary: it.id, order: 1, name: 'Last Call', station_id: 'NAPERVILLE', station_name: 'Naperville' });
  const leg = (body: Record<string, unknown>) => suSend('POST', '/api/collections/legs/records', { itinerary: it.id, segments: [], computed_at: new Date().toISOString(), ...body });
  await leg({ from_stop: a.id, to_stop: b.id, kind: 'train', ready_at: '2026-06-16T00:25:00Z', depart_at: '2026-06-16T00:30:00Z', arrive_at: '2026-06-16T00:50:00Z' });
  if (o.closing !== 'none') {
    await leg(o.closing === 'missed'
      ? { from_stop: b.id, kind: 'impossible', ready_at: '2026-06-16T04:30:00Z', last_home_at: '2026-06-16T04:05:00Z' }
      : { from_stop: b.id, kind: 'train', ready_at: '2026-06-16T02:25:00Z', depart_at: '2026-06-16T02:30:00Z', arrive_at: '2026-06-16T03:10:00Z' });
  }
  const media = [
    await photo(author.id, a.id, it.id, '2026-06-15T23:30:00.000Z'),
    await photo(author.id, a.id, it.id, '2026-06-15T23:40:00.000Z'),
    await photo(author.id, b.id, it.id, '2026-06-16T01:30:00.000Z')
  ];
  const message = await suSend('POST', '/api/collections/chat_messages/records', { itinerary: it.id, user: author.id, body: 'All aboard', at: '2026-06-16T01:00:00.000Z' });
  // Cheers put both photos at the first stop and the message in the reel (uncheered, a stop shows one photo).
  for (const [kind, target] of [['media', media[0].id], ['media', media[1].id], ['message', message.id]]) {
    const r = await suSend('POST', '/api/collections/reactions/records', { user: spotter.id, target_kind: kind, target_id: target, itinerary: it.id });
    await suSend('PATCH', `/api/collections/reactions/records/${r.id}`, { at: '2026-06-16T01:45:00.000Z' });
  }
  return { id: it.id as string, a: a.id as string, b: b.id as string, media: media.map((m) => m.id as string) };
}

const snapshotsOf = (id: string) => pb.collection('closing_snapshots').getFullList<ClosingSnapshot>({ filter: pb.filter('itinerary = {:id}', { id }) });
const sealed = (r: Awaited<ReturnType<typeof sealNight>>): ClosingSnapshot => {
  if (r.status !== 'sealed') throw new Error(`expected sealed, got ${r.status}`);
  return r.snapshot;
};
const photos = (s: ClosingSnapshot) => s.slides.filter((x) => x.kind === 'photo').map((x) => (x as { image: string }).image).sort();
const fileUrl = (s: ClosingSnapshot, name: string, token?: string) =>
  `${PB}/api/files/closing_snapshots/${s.id}/${name}${token ? `?token=${token}` : ''}`;
const fileToken = async (auth: string) => (await (await fetch(`${PB}/api/files/token`, { method: 'POST', headers: { Authorization: auth } })).json()).token as string;

/** Every fetch to PocketBase's file API goes through `files` first; anything it returns undefined for passes. */
function interceptFiles(files: (url: string) => Promise<Response | undefined> | Response | undefined) {
  const real = globalThis.fetch;
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/api/files/') && !url.endsWith('/api/files/token')) {
      const hit = await files(url);
      if (hit) return hit;
    }
    return real(input, init);
  });
}

beforeAll(async () => {
  su = await superuserToken();
  pb = await adminPb();
  rider = await loginToken('Seal Rider');
  spotter = await loginToken('Seal Spotter');
  quiet = await loginToken('Seal Quiet');
  gone = await loginToken('Seal Gone');
  await setRole(spotter.id, 'trainspotter');
  await setRole(gone.id, 'put_off');
  await suSend('PATCH', `/api/collections/users/records/${quiet.id}`, { muted: true });
});

afterEach(() => { vi.restoreAllMocks(); });

describe('sealing the night', () => {
  it('waits for the direct edit to be replanned before sealing the old run home', async () => {
    const night = await seedNight();
    await pb.collection('itineraries').update(night.id, { status: 'locked' });
    await pb.collection('stops').update(night.b, { dwell_min: 120 });
    expect(await sealNight(pb, night.id, at(JUST_AFTER))).toEqual({ status: 'not_yet' });
    expect(await snapshotsOf(night.id)).toHaveLength(0);
  });

  it('also defers a seal if a direct edit lands while the pictures are being copied', async () => {
    const night = await seedNight();
    await pb.collection('itineraries').update(night.id, { status: 'locked' });
    let edited = false;
    interceptFiles(async () => {
      if (!edited) {
        edited = true;
        await pb.collection('stops').update(night.b, { dwell_min: 120 });
      }
      return undefined;
    });
    expect(await sealNight(pb, night.id, at(JUST_AFTER))).toEqual({ status: 'not_yet' });
    expect(edited).toBe(true);
    expect(await snapshotsOf(night.id)).toHaveLength(0);
  });

  it('waits for Closing Time, then seals the slides with copies of their pictures', async () => {
    const night = await seedNight();
    expect(await sealNight(pb, night.id, at(DURING))).toEqual({ status: 'not_yet' });
    expect(await snapshotsOf(night.id)).toHaveLength(0);

    const snap = sealed(await sealNight(pb, night.id, at(JUST_AFTER)));
    expect(snap).toMatchObject({ itinerary: night.id, event_date: DATE, run_id: '', closed_at: '2026-06-16 03:10:00.000Z', sealed_late: false });
    expect(snap.slides.map((s) => s.kind)).toEqual(expect.arrayContaining(['title', 'stop', 'photo', 'message', 'finale']));
    const stops = snap.slides.filter((s) => s.kind === 'stop') as Array<{ stopId: string; image: string | null; name: string }>;
    expect(stops.map((s) => [s.name, s.image])).toEqual([['First Tap', `place_${night.a}.jpg`], ['Last Call', null]]);
    expect(photos(snap)).toEqual(night.media.map((id) => `media_${id}.jpg`).sort());
    expect([...snap.images].sort()).toEqual([`place_${night.a}.jpg`, ...night.media.map((id) => `media_${id}.jpg`)].sort());
    const author = snap.slides.find((s) => s.kind === 'photo') as { author: string };
    expect(author.author).toBe('Seal Rider');

    // The copies are served from the snapshot itself.
    const token = await fileToken(rider.token);
    for (const name of snap.images) expect((await fetch(fileUrl(snap, name, token))).status, name).toBe(200);

    const log = await pb.collection('event_log').getFullList({ filter: pb.filter('itinerary = {:id} && kind = "closing_sealed"', { id: night.id }) });
    expect(log).toHaveLength(1);
    expect(log[0].payload).toMatchObject({ snapshot: snap.id, late: false });
  });

  it('a pass that is not yet, or already sealed, takes neither the clock lease nor the queue', async () => {
    const night = await seedNight();
    const lease = vi.spyOn(simulationClock, 'withEventWrite');
    expect(await sealNight(pb, night.id, at(DURING))).toEqual({ status: 'not_yet' });
    expect(lease).not.toHaveBeenCalled();
    const snap = sealed(await sealNight(pb, night.id, at(JUST_AFTER)));
    expect(lease).toHaveBeenCalledTimes(1);
    expect(sealed(await sealNight(pb, night.id, at(DAY_AFTER))).id).toBe(snap.id);
    expect(lease).toHaveBeenCalledTimes(1);
  });

  it('a second call returns the same record, and two at once give one row', async () => {
    const night = await seedNight();
    const [one, two] = await Promise.all([sealNight(pb, night.id, at(DAY_AFTER)), sealNight(pb, night.id, at(DAY_AFTER))]);
    expect(sealed(one).id).toBe(sealed(two).id);
    expect(sealed(await sealNight(pb, night.id, at(DAY_AFTER))).id).toBe(sealed(one).id);
    expect(await snapshotsOf(night.id)).toHaveLength(1);
  });

  it('a seal that loses the create to another returns the winner', async () => {
    const night = await seedNight();
    let winner: ClosingSnapshot | null = null;
    interceptFiles(async () => {
      winner ??= await suSend<ClosingSnapshot>('POST', '/api/collections/closing_snapshots/records', {
        itinerary: night.id, event_date: DATE, run_id: '', closed_at: '2026-06-16T03:10:00Z', slides: []
      });
      return undefined;
    });
    expect(sealed(await sealNight(pb, night.id, at(DAY_AFTER))).id).toBe(winner!.id);
    expect(await snapshotsOf(night.id)).toHaveLength(1);
  });

  it('a seal the day after is marked late and logged so', async () => {
    const night = await seedNight();
    const snap = sealed(await sealNight(pb, night.id, at(DAY_AFTER)));
    expect(snap.sealed_late).toBe(true);
    const log = await pb.collection('event_log').getFullList({ filter: pb.filter('itinerary = {:id} && kind = "closing_sealed"', { id: night.id }) });
    expect(log.map((l) => l.payload.late)).toEqual([true]);
  });

  it('a missed last train seals at its arrival home', async () => {
    const night = await seedNight({ closing: 'missed' });
    expect(sealed(await sealNight(pb, night.id, at(DAY_AFTER))).closed_at).toBe('2026-06-16 04:05:00.000Z');
  });

  it('a route with stops but no run home never seals', async () => {
    const night = await seedNight({ closing: 'none' });
    expect(await sealNight(pb, night.id, at(DAY_AFTER))).toEqual({ status: 'not_yet' });
    expect(await sealNight(pb, 'nosuchroute0000', at(DAY_AFTER))).toEqual({ status: 'no_route' });
  });

  it('nothing after the seal changes it: a deleted photo, a rename, a put-off', async () => {
    const author = await loginToken(`Seal Author ${tag()}`);
    const night = await seedNight({ author });
    const snap = sealed(await sealNight(pb, night.id, at(DAY_AFTER)));
    await suSend('DELETE', `/api/collections/media/records/${night.media[0]}`);
    await suSend('PATCH', `/api/collections/users/records/${author.id}`, { name: `Renamed ${tag()}` });
    await setRole(author.id, 'put_off');
    const again = await pb.collection('closing_snapshots').getOne<ClosingSnapshot>(snap.id);
    expect({ slides: again.slides, images: again.images, closed_at: again.closed_at }).toEqual({ slides: snap.slides, images: snap.images, closed_at: snap.closed_at });
    expect(sealed(await sealNight(pb, night.id, at(DAY_AFTER))).slides).toEqual(snap.slides);
    // The deleted photo's copy is still there.
    expect((await fetch(fileUrl(snap, `media_${night.media[0]}.jpg`, await pb.files.getToken()))).status).toBe(200);
  });
});

describe('pictures that cannot be copied', () => {
  /** The test PocketBase's storage folder for one record: its data dir is a temp folder of its own. */
  async function storageOf(collection: string, recordId: string): Promise<string> {
    const collectionId = (await pb.collections.getOne(collection)).id;
    for (const entry of await readdir(tmpdir())) {
      const dir = join(tmpdir(), entry, 'storage', collectionId, recordId);
      if (entry.startsWith('chugalug-pb-test-') && existsSync(dir)) return dir;
    }
    throw new Error(`no storage for ${collection}/${recordId}`);
  }

  it('a photo missing on disk drops its slide and the seal goes on', async () => {
    const night = await seedNight();
    await rm(await storageOf('media', night.media[1]), { recursive: true, force: true });
    const snap = sealed(await sealNight(pb, night.id, at(DAY_AFTER)));
    expect(photos(snap)).toEqual([night.media[0], night.media[2]].map((id) => `media_${id}.jpg`).sort());
    expect(snap.images).not.toContain(`media_${night.media[1]}.jpg`);
  });

  it('a picture over 5 MB is left out, whether or not it says its size', async () => {
    const night = await seedNight();
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    interceptFiles((url) => {
      if (url.includes(night.media[0])) return new Response(big, { headers: { 'content-type': 'image/jpeg', 'content-length': String(big.length) } });
      if (url.includes(night.media[1])) {
        const chunk = new Uint8Array(1024 * 1024);
        let sent = 0;
        return new Response(new ReadableStream({
          pull(c) { if (sent++ < 6) c.enqueue(chunk); else c.close(); }
        }), { headers: { 'content-type': 'image/jpeg' } });
      }
      return undefined;
    });
    const snap = sealed(await sealNight(pb, night.id, at(DAY_AFTER)));
    expect(photos(snap)).toEqual([`media_${night.media[2]}.jpg`]);
  });

  it('a transient failure saves nothing, and the next call seals', async () => {
    const night = await seedNight();
    let failed = false;
    interceptFiles(() => { if (failed) return undefined; failed = true; return new Response('busy', { status: 503 }); });
    await expect(sealNight(pb, night.id, at(DAY_AFTER))).rejects.toThrow();
    expect(await snapshotsOf(night.id)).toHaveLength(0);
    vi.restoreAllMocks();
    expect(photos(sealed(await sealNight(pb, night.id, at(DAY_AFTER))))).toHaveLength(3);
  });
});

describe('a recompute in flight', () => {
  it('the seal waits for the new legs instead of reading half-written ones', async () => {
    const night = await seedNight();
    planned.legs = [
      { fromStopId: night.a, toStopId: night.b, kind: 'train', readyAt: '2026-06-16T00:25:00.000Z', departAt: '2026-06-16T00:30:00.000Z', arriveAt: '2026-06-16T00:50:00.000Z', segments: [] },
      { fromStopId: night.b, toStopId: '', kind: 'train', readyAt: '2026-06-16T02:55:00.000Z', departAt: '2026-06-16T03:00:00.000Z', arriveAt: '2026-06-16T03:40:00.000Z', segments: [] }
    ];
    // Pause just before publication. Ordinary readers still have the complete previous version.
    const batch = pb.createBatch();
    const send = batch.send.bind(batch);
    vi.spyOn(pb, 'createBatch').mockReturnValueOnce(batch);
    const readLegs = () => pb.collection('legs').getFullList({ filter: pb.filter('itinerary = {:id}', { id: night.id }) });
    const original = await readLegs();
    expect(original.length).toBeGreaterThan(0);
    let release!: () => void, paused!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const reached = new Promise<void>((r) => { paused = r; });
    vi.spyOn(batch, 'send').mockImplementation(async () => { paused(); await gate; return send(); });

    const recompute = recomputeItinerary(night.id, at(DAY_AFTER));
    await reached;
    expect(await readLegs()).toEqual(original);
    let done = false;
    const seal = sealNight(pb, night.id, at(DAY_AFTER)).finally(() => { done = true; });
    await new Promise((r) => setTimeout(r, 300));
    expect(done).toBe(false);
    release();
    await recompute;
    expect(sealed(await seal).closed_at).toBe('2026-06-16 03:40:00.000Z');
  });
});

describe('who can read a snapshot', () => {
  it('signed-in riders, Trainspotters and muted people do; nobody signed out or put off does, nor without a file token', async () => {
    const night = await seedNight();
    const snap = sealed(await sealNight(pb, night.id, at(DAY_AFTER)));
    const list = `/api/collections/closing_snapshots/records?filter=${encodeURIComponent(`itinerary="${night.id}"`)}`;
    const view = `/api/collections/closing_snapshots/records/${snap.id}`;
    const image = snap.images[0];

    // Signed out: an empty page (list rules filter), no record, no picture.
    expect((await (await get(list)).json()).items).toEqual([]);
    expect((await get(view)).status).toBe(404);
    expect((await fetch(fileUrl(snap, image))).status).not.toBe(200);
    // Signed in, but no file token: the picture stays shut.
    expect((await fetch(fileUrl(snap, image), { headers: { Authorization: rider.token } })).status).not.toBe(200);

    expect((await (await get(list, gone.token)).json()).items).toEqual([]);
    expect((await get(view, gone.token)).status).toBe(404);
    expect((await fetch(fileUrl(snap, image, await fileToken(gone.token)))).status).not.toBe(200);

    for (const who of [rider, spotter, quiet]) {
      expect((await (await get(list, who.token)).json()).items.map((r: { id: string }) => r.id)).toEqual([snap.id]);
      expect((await get(view, who.token)).status).toBe(200);
      expect((await fetch(fileUrl(snap, image, await fileToken(who.token)))).status).toBe(200);
    }
  });
});

it('requires an active crew file token for media originals and thumbnails', async () => {
  const who = await loginToken(`Files ${tag()}`);
  const night = await seedNight();
  const media = await pb.collection('media').getOne(night.media[0]);
  const token = await fileToken(who.token);
  for (const thumb of ['', '400x300']) {
    expect((await fetch(pb.files.getURL(media, media.file, { thumb }))).ok).toBe(false);
    expect((await fetch(pb.files.getURL(media, media.file, { thumb, token }))).ok).toBe(true);
  }
  await setRole(who.id, 'put_off');
  expect((await fetch(pb.files.getURL(media, media.file, { token }))).ok).toBe(false);
});
