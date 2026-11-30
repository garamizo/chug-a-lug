import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN_LOGIN_PASSWORD, get, loginToken, patch, post, superuserToken, truncate } from './setup';

// Every field clone.pb.js's STOP_FIELDS lists, so a copy of a fully populated stop can be checked
// field for field. `place` needs a real places row: places.createRule is null, so only a superuser
// can write one (see web/tests/hooks/places.test.ts for the collection's shape). The coordinates
// are nowhere near any real station fixture: places.test.ts's "nearby" lookup matches purely on a
// lat/lon box (see venuesAround in $lib/server/places/nearby.ts), so a place planted here at a real
// station's coordinates would leak into that other file's results.
const FULL_STOP = {
  order: 3, name: 'Full Fixture Bar', kind: 'bar', direction: 'out', station_id: 'LAGRANGE', station_name: 'La Grange Road',
  place_id: 'full-clone-place-1', osm_id: 'node/99', address: '123 Full St', lat: 45.0, lon: -100.0,
  hours: ['Saturday: 11:00 AM – 2:00 AM'], phone: '555-0100', website: 'https://hophaus.test',
  confirmed_open: true, dwell_min: 45, walk_min: 6, notes: 'full fixture', meet_point: 'door'
};

let owner: { token: string; id: string };
let cloner: { token: string; id: string };
let admin: { token: string; id: string };
let source: { id: string; title: string };
let n = 0;
const newId = () => `clonetest${String(++n).padStart(6, '0')}`;
const clone = (token: string, body: Record<string, unknown>) => post('/api/crawl/clone', body, token);
const list = async (collection: string, filter: string, token: string) =>
  (await (await get(`/api/collections/${collection}/records?perPage=200&filter=${encodeURIComponent(filter)}`, token)).json()).items;

beforeAll(async () => {
  owner = await loginToken('Clone Owner');
  cloner = await loginToken('Clone Taker');
  admin = await loginToken('Clone Boss', ADMIN_LOGIN_PASSWORD);
});

// places rows outlive this file otherwise and leak into places.test.ts's lookups.
afterAll(async () => { await truncate('places'); });

beforeEach(async () => {
  for (const c of ['comments', 'legs', 'stops', 'itineraries']) await truncate(c);
  const it = await (await post('/api/collections/itineraries/records', { title: 'Loop Crawl', event_date: '2026-12-26', start_time: '11:30', start_station: 'CUS', start_station_name: 'Union Station' }, owner.token)).json();
  await post('/api/collections/stops/records', { itinerary: it.id, order: 1, name: 'The Hop Haus', kind: 'bar', direction: 'out', station_id: 'LAGRANGE', station_name: 'La Grange Road', dwell_min: 75, walk_min: 4, notes: 'upstairs', meet_point: 'bar', osm_id: 'node/1' }, owner.token);
  await post('/api/collections/stops/records', { itinerary: it.id, order: 2, name: 'Berwyn Diner', kind: 'restaurant', direction: 'back', station_id: 'CUS', station_name: 'Union Station', dwell_min: 60, walk_min: 5 }, owner.token);
  await patch(`/api/collections/itineraries/records/${it.id}`, { status: 'locked' }, admin.token);
  source = { id: it.id, title: 'Loop Crawl' };
});

describe('POST /api/crawl/clone', () => {
  it('gives a copy of a route with no Board at station Aurora, and keeps a station that is set', async () => {
    const su = await superuserToken();
    const bare = await (await post('/api/collections/itineraries/records', { title: 'Bare Crawl' }, owner.token)).json();
    await patch(`/api/collections/itineraries/records/${bare.id}`, { status: 'locked' }, admin.token);
    const a = newId();
    expect((await clone(cloner.token, { source: bare.id, id: a, title: 'Copy of Bare Crawl' })).status).toBe(200);
    expect(await (await get(`/api/collections/itineraries/records/${a}`, su)).json()).toMatchObject({ start_station: 'AURORA', start_station_name: 'Aurora' });
    const b = newId();
    expect((await clone(cloner.token, { source: source.id, id: b, title: 'Copy of Loop Crawl' })).status).toBe(200);
    expect(await (await get(`/api/collections/itineraries/records/${b}`, su)).json()).toMatchObject({ start_station: 'CUS', start_station_name: 'Union Station' });
  });

  it('makes a draft of the caller\'s own with the stops and a note on both routes', async () => {
    const id = newId();
    const res = await clone(cloner.token, { source: source.id, id, title: 'Copy of Loop Crawl' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id, title: 'Copy of Loop Crawl' });
    const it = await (await get(`/api/collections/itineraries/records/${id}`, cloner.token)).json();
    expect(it).toMatchObject({ status: 'draft', created_by: cloner.id, vote_open: false, title_key: 'copy of loop crawl', event_date: '2026-12-26', start_time: '11:30', start_station: 'CUS', start_station_name: 'Union Station' });
    const stops = await list('stops', `itinerary="${id}"`, cloner.token);
    expect(stops.map((s: { name: string }) => s.name).sort()).toEqual(['Berwyn Diner', 'The Hop Haus']);
    expect(stops.find((s: { name: string }) => s.name === 'The Hop Haus')).toMatchObject({ order: 1, kind: 'bar', direction: 'out', dwell_min: 75, notes: 'upstairs', meet_point: 'bar', osm_id: 'node/1', photos_status: 'none' });
    const from = await list('comments', `target_id="${id}"`, cloner.token);
    expect(from).toHaveLength(1);
    expect(from[0]).toMatchObject({ kind: 'cloned_from', user: cloner.id, meta: { route: source.id, title: 'Loop Crawl' } });
    const to = await list('comments', `target_id="${source.id}"`, cloner.token);
    expect(to).toHaveLength(1);
    expect(to[0]).toMatchObject({ kind: 'cloned_to', user: cloner.id, meta: { route: id, title: 'Copy of Loop Crawl' } });
    // The source is untouched apart from its note.
    expect((await (await get(`/api/collections/itineraries/records/${source.id}`, cloner.token)).json()).status).toBe('locked');
  });

  it('copies every STOP_FIELDS entry of a fully populated stop, place link included, and keeps photos_status done', async () => {
    const su = await superuserToken();
    const place = await (await post('/api/collections/places/records', {
      ref: 'google:full-clone-place-1', source: 'google', place_id: FULL_STOP.place_id, name: 'The Hop Haus',
      kind: 'bar', lat: FULL_STOP.lat, lon: FULL_STOP.lon, address: FULL_STOP.address, hours: FULL_STOP.hours,
      phone: FULL_STOP.phone, website: FULL_STOP.website, station_id: FULL_STOP.station_id
    }, su)).json();
    // The source is already locked (beforeEach); admin can still add to it (stops' create rule is
    // draft-or-admin), which is exactly how a fully detailed, post-lock stop comes about for real.
    const full = await (await post('/api/collections/stops/records', { itinerary: source.id, place: place.id, ...FULL_STOP }, admin.token)).json();
    await patch(`/api/collections/stops/records/${full.id}`, { photos_status: 'done' }, admin.token);
    expect((await (await get(`/api/collections/stops/records/${full.id}`, admin.token)).json()).photos_status).toBe('done');

    const id = newId();
    expect((await clone(cloner.token, { source: source.id, id, title: 'Copy of Loop Crawl' })).status).toBe(200);
    const stops = await list('stops', `itinerary="${id}"`, cloner.token);
    const cloned = stops.find((s: { name: string }) => s.name === 'Full Fixture Bar');
    expect(cloned).toMatchObject({ ...FULL_STOP, place: place.id, photos_status: 'done' });
  });

  it('a retry, even overlapping, returns the one clone and writes nothing more', async () => {
    const id = newId();
    const body = { source: source.id, id, title: 'Copy of Loop Crawl' };
    const [a, b] = await Promise.all([clone(cloner.token, body), clone(cloner.token, body)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect((await clone(cloner.token, { ...body, title: 'Copy of Loop Crawl (2)' })).status).toBe(200);
    expect(await list('stops', `itinerary="${id}"`, cloner.token)).toHaveLength(2);
    expect(await list('comments', `target_id="${source.id}"`, cloner.token)).toHaveLength(1);
    expect(await list('itineraries', `title_key~"copy of"`, cloner.token)).toHaveLength(1);
  });

  it('a different user replaying the same clone gets a conflict, not the clone', async () => {
    const id = newId();
    const body = { source: source.id, id, title: 'Copy of Loop Crawl' };
    expect((await clone(cloner.token, body)).status).toBe(200);
    expect((await clone(owner.token, body)).status).toBe(409);
    expect(await list('stops', `itinerary="${id}"`, cloner.token)).toHaveLength(2);
    expect(await list('comments', `target_id="${source.id}"`, cloner.token)).toHaveLength(1);
  });

  it('never touches an existing route that is not this clone', async () => {
    const mine = await (await post('/api/collections/itineraries/records', { title: 'Mine locked' }, cloner.token)).json();
    await patch(`/api/collections/itineraries/records/${mine.id}`, { status: 'locked' }, admin.token);
    expect((await clone(cloner.token, { source: source.id, id: mine.id, title: 'Copy of Loop Crawl' })).status).toBe(409);
    expect((await (await get(`/api/collections/itineraries/records/${mine.id}`, cloner.token)).json()).status).toBe('locked');
    expect((await clone(cloner.token, { source: source.id, id: source.id, title: 'Copy of Loop Crawl' })).status).toBe(400);
    expect(await list('stops', `itinerary="${source.id}"`, cloner.token)).toHaveLength(2);
  });

  it('refuses a taken or invalid name, a missing source and no login, creating nothing', async () => {
    const id = newId();
    const taken = await clone(cloner.token, { source: source.id, id, title: 'LOOP  crawl' });
    expect(taken.status).toBe(400);
    // PocketBase sentence-cases the message on the wire ("Title_taken."); undo that to compare codes.
    const code = (message: string) => message.toLowerCase().replace(/\.$/, '');
    expect(code((await taken.json()).message)).toBe('title_taken');
    expect(code((await (await clone(cloner.token, { source: source.id, id, title: ' ' })).json()).message)).toBe('title_invalid');
    expect((await clone(cloner.token, { source: 'missingroute001', id, title: 'Copy of X' })).status).toBe(404);
    expect((await clone('', { source: source.id, id, title: 'Copy of X' })).status).toBe(401);
    expect((await get(`/api/collections/itineraries/records/${id}`, cloner.token)).status).toBe(404);
  });

  it('is all or nothing: a failing note leaves no clone behind', async () => {
    const su = await superuserToken();
    const col = await (await get('/api/collections/comments', su)).json();
    const id = newId();
    await patch('/api/collections/comments', { fields: [...col.fields, { name: 'zz_required', type: 'text', required: true }] }, su);
    try {
      expect((await clone(cloner.token, { source: source.id, id, title: 'Copy of Loop Crawl' })).status).toBeGreaterThanOrEqual(400);
    } finally {
      await patch('/api/collections/comments', { fields: col.fields }, su);
    }
    expect((await get(`/api/collections/itineraries/records/${id}`, cloner.token)).status).toBe(404);
    expect(await list('stops', `itinerary="${id}"`, su)).toHaveLength(0);
  });
});

describe('a muted rider', () => {
  it('cannot clone: refused before anything is written', async () => {
    const muted = await loginToken('Clone Muted');
    expect((await patch(`/api/collections/users/records/${muted.id}`, { muted: true }, await superuserToken())).status).toBe(200);
    const id = newId();
    const res = await clone(muted.token, { source: source.id, id, title: 'Copy of Loop Crawl' });
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe('Muted.');
    expect((await get(`/api/collections/itineraries/records/${id}`, await superuserToken())).status).toBe(404);
  });
});
