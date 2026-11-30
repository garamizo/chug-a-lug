// A muted rider's writes are refused on the server (spec 2026-11-29, "Server"): the request hooks
// refuse early, and the rows that count for spikes are checked again at save time.
import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_LOGIN_PASSWORD, PB, del, get, loginToken, patch, post, superuserToken, truncate } from './setup';

const uid = () => Math.floor(Math.random() * 1e6);
const JPEG = readFile(new URL('../fixtures/proof.jpg', import.meta.url)).then((bytes) => new Uint8Array(bytes));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const MUTED = 'Muted.';

let boss: { token: string; id: string };
let rider: { token: string; id: string };
let su = '';
let routeId = '', stopId = '', draftId = '', draftStop = '', openId = '';
let messageId = '', commentId = '', voteId = '', approvalId = '', drinkId = '';
let n = 0;
const newId = () => `mute${Date.now().toString(36).slice(-6)}${String(++n).padStart(5, '0')}`;

const photo = async (token: string, user: string, drink: boolean, id?: string) => {
  const form = new FormData();
  if (id) form.set('id', id);
  form.set('user', user);
  form.set('kind', 'image');
  form.set('taken_at', '2026-12-26T20:00:00.000Z');
  if (drink) { form.set('drink_kind', 'beer'); form.set('stop', stopId); }
  form.set('file', new Blob([await JPEG], { type: 'image/jpeg' }), 'p.jpg');
  const res = await fetch(`${PB}/api/collections/media/records`, { method: 'POST', headers: { Authorization: token }, body: form });
  return { status: res.status, body: await res.json() };
};
const exists = async (collection: string, id: string) => (await get(`/api/collections/${collection}/records/${id}`, su)).status === 200;
const refused = (r: { status: number; body?: { message?: string } }, label: string) => {
  expect(r.status, label).toBe(400);
  expect(r.body?.message, label).toBe(MUTED);
};
const run = async (p: Promise<Response>) => { const res = await p; return { status: res.status, body: res.status === 204 ? {} : await res.json() }; };

beforeAll(async () => {
  su = await superuserToken();
  for (const c of ['broadcast_acks', 'broadcasts', 'drink_entries', 'media', 'chat_messages', 'reactions', 'comments', 'votes', 'approval_votes', 'checkins']) await truncate(c);
  await patch('/api/collections/crawl_settings/records/crawlsettings', { current_itinerary: '' }, su);
  boss = await loginToken('Mute Boss', ADMIN_LOGIN_PASSWORD);
  rider = await loginToken(`Mute Rider ${uid()}`);
  routeId = (await (await post('/api/collections/itineraries/records', { title: `Mute live ${uid()}`, event_date: '2026-12-26', start_time: '12:00' }, boss.token)).json()).id;
  stopId = (await (await post('/api/collections/stops/records', { itinerary: routeId, order: 1, name: 'The Hop Haus', station_id: 'LAGRANGE', dwell_min: 60, walk_min: 5 }, boss.token)).json()).id;
  await patch(`/api/collections/itineraries/records/${routeId}`, { status: 'locked' }, boss.token);
  // The rider's own draft and an open vote on the Conductor's, so every refused write is otherwise valid.
  draftId = (await (await post('/api/collections/itineraries/records', { title: `Mute draft ${uid()}` }, rider.token)).json()).id;
  draftStop = (await (await post('/api/collections/stops/records', { itinerary: draftId, name: 'Draft Tavern', station_id: 'ELMHURST', station_name: 'Elmhurst' }, rider.token)).json()).id;
  openId = (await (await post('/api/collections/itineraries/records', { title: `Mute open ${uid()}` }, boss.token)).json()).id;
  await patch(`/api/collections/itineraries/records/${draftId}`, { vote_open: true }, boss.token);
  await patch(`/api/collections/itineraries/records/${openId}`, { vote_open: true }, boss.token);
  // What the rider did before being muted: each of these is theirs to update or delete.
  messageId = (await (await post('/api/collections/chat_messages/records', { itinerary: routeId, user: rider.id, body: 'before' }, rider.token)).json()).id;
  commentId = (await (await post('/api/collections/comments/records', { user: rider.id, target_collection: 'itineraries', target_id: draftId, body: 'before' }, rider.token)).json()).id;
  voteId = (await (await post('/api/collections/votes/records', { user: rider.id, target_collection: 'itineraries', target_id: draftId, value: 'up' }, rider.token)).json()).id;
  approvalId = (await (await post('/api/collections/approval_votes/records', { itinerary: draftId, user: rider.id, value: 'go' }, rider.token)).json()).id;
  drinkId = newId();
  expect((await photo(rider.token, rider.id, true, drinkId)).status).toBe(200);
});

const mute = async (id: string, on = true) => {
  const res = await patch(`/api/collections/users/records/${id}`, { muted: on }, su);
  if (!res.ok) throw new Error(`mute failed ${res.status}`);
};

describe('a muted rider', () => {
  beforeAll(async () => { await mute(rider.id); });

  it('cannot post', async () => {
    const as = (p: Promise<Response>) => run(p);
    const creates: Array<[string, Promise<{ status: number; body: { message?: string } }>]> = [
      ['chat_messages', as(post('/api/collections/chat_messages/records', { itinerary: routeId, user: rider.id, body: 'hi' }, rider.token))],
      ['media', photo(rider.token, rider.id, false)],
      ['media drink', photo(rider.token, rider.id, true, newId())],
      ['reactions', as(post('/api/collections/reactions/records', { user: rider.id, target_kind: 'message', target_id: messageId, itinerary: routeId }, rider.token))],
      ['comments', as(post('/api/collections/comments/records', { user: rider.id, target_collection: 'itineraries', target_id: openId, body: 'hi' }, rider.token))],
      ['votes', as(post('/api/collections/votes/records', { user: rider.id, target_collection: 'itineraries', target_id: openId, value: 'up' }, rider.token))],
      ['approval_votes', as(post('/api/collections/approval_votes/records', { itinerary: openId, user: rider.id, value: 'go' }, rider.token))],
      ['itineraries', as(post('/api/collections/itineraries/records', { title: `Muted ${uid()}` }, rider.token))],
      ['stops', as(post('/api/collections/stops/records', { itinerary: draftId, name: 'Muted Bar', station_id: 'ELMHURST', station_name: 'Elmhurst' }, rider.token))]
    ];
    const form = new FormData();
    form.set('stop', draftStop); form.set('source', 'user'); form.set('attribution', 'test');
    form.set('file', new Blob([PNG], { type: 'image/png' }), 'p.png');
    creates.push(['stop_photos', run(fetch(`${PB}/api/collections/stop_photos/records`, { method: 'POST', headers: { Authorization: rider.token }, body: form }))]);
    for (const [label, p] of creates) refused(await p, label);
  });

  it('cannot update', async () => {
    refused(await run(patch(`/api/collections/comments/records/${commentId}`, { body: 'after' }, rider.token)), 'comments');
    refused(await run(patch(`/api/collections/votes/records/${voteId}`, { value: 'down' }, rider.token)), 'votes');
    refused(await run(patch(`/api/collections/approval_votes/records/${approvalId}`, { value: 'nogo' }, rider.token)), 'approval_votes');
    const notes = async () => (await (await get(`/api/collections/comments/records?filter=${encodeURIComponent(`target_id = "${draftId}" && kind = "renamed"`)}`, su)).json()).totalItems;
    const before = await notes();
    refused(await run(patch(`/api/collections/itineraries/records/${draftId}`, { title: `Renamed ${uid()}` }, rider.token)), 'itineraries');
    expect(await notes()).toBe(before);
    refused(await run(patch(`/api/collections/stops/records/${draftStop}`, { name: 'Renamed Bar' }, rider.token)), 'stops');
  });

  it('can still check in, acknowledge, and delete what is theirs', async () => {
    const bulletin = await (await post('/api/collections/broadcasts/records', { itinerary: routeId, kind: 'message', body: 'Hold.', created_by: boss.id }, boss.token)).json();
    expect((await post('/api/collections/broadcast_acks/records', { broadcast: bulletin.id, user: rider.id }, rider.token)).status).toBe(200);
    expect((await post('/api/collections/checkins/records', { user: rider.id, stop: stopId, kind: 'at_stop', at: '2026-12-26 20:00:00.000Z' }, rider.token)).status).toBe(200);
    expect((await del(`/api/collections/chat_messages/records/${messageId}`, rider.token)).status).toBe(204);
    expect((await del(`/api/collections/drink_entries/records/${drinkId}`, rider.token)).status).toBe(204);
    expect((await del(`/api/collections/stops/records/${draftStop}`, rider.token)).status).toBe(204);
    expect((await del(`/api/collections/itineraries/records/${draftId}`, rider.token)).status).toBe(204);
  });

  it('is checked again at save time, whoever sends the request', async () => {
    // A superuser request skips the request hook, so only the save-time check can refuse these:
    // the same check that closes the window between a request being admitted and the mute landing.
    const said = await run(post('/api/collections/chat_messages/records', { id: newId(), itinerary: routeId, user: rider.id, body: 'late' }, su));
    refused(said, 'chat_messages');
    const plain = newId();
    refused(await photo(su, rider.id, false, plain), 'media');
    expect(await exists('media', plain)).toBe(false);
    const proof = newId();
    refused(await photo(su, rider.id, true, proof), 'proof');
    expect(await exists('media', proof)).toBe(false);
    expect(await exists('drink_entries', proof)).toBe(false);
  });
});

describe('an unmuted person', () => {
  it('posts as before: the Conductor, a superuser and an unmuted rider', async () => {
    expect((await post('/api/collections/chat_messages/records', { itinerary: routeId, user: boss.id, body: 'Conductor here' }, boss.token)).status).toBe(200);
    expect((await post('/api/collections/broadcasts/records', { itinerary: routeId, kind: 'message', body: 'Bulletin', created_by: boss.id }, boss.token)).status).toBe(200);
    expect((await post('/api/collections/stops/records', { itinerary: openId, name: 'Su Stop', station_id: 'ELMHURST', station_name: 'Elmhurst' }, su)).status).toBe(200);
    const other = await loginToken(`Mute Other ${uid()}`);
    expect((await post('/api/collections/chat_messages/records', { itinerary: routeId, user: other.id, body: 'ok' }, other.token)).status).toBe(200);
  });

  it('can post again once unmuted', async () => {
    await mute(rider.id, false);
    expect((await post('/api/collections/chat_messages/records', { itinerary: routeId, user: rider.id, body: 'back' }, rider.token)).status).toBe(200);
  });
});
