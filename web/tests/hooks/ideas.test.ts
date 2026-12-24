import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { ADMIN_LOGIN_PASSWORD, PB, get, loginToken, patch, post, superuserToken } from './setup';
import directory from '../../src/routes/ideas/directory.json';
import { ideaSections } from '../../src/lib/labels';

const base = '/api/crawl/ideas/';
const guest = crypto.randomUUID();
function send(action: string, body: object = {}, token = '', ip = '192.0.2.1') {
  return fetch(PB + base + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, Authorization: token },
    body: JSON.stringify({ guest, ...body })
  });
}

it('accepts exactly the published topics and keeps private records out of the public response', async () => {
  const topics = ideaSections.flatMap(s => s.items.map(item => item.id));
  expect(new Set(topics).size).toBe(topics.length);
  // Check every published ID without exhausting a single reader's rolling budget.
  for (const [index, topic] of topics.entries()) {
    const ip = '192.0.2.' + (120 + Math.floor(index / 60));
    expect((await send('thread', { topic }, '', ip)).status, topic).toBe(200);
  }
  // Compare the whole generated allowlist without spending one API call per place.
  const generated = await readFile('../pocketbase/pb_hooks/ideaDirectory.js', 'utf8');
  const ids = directory.places.map(place => place.id).sort();
  expect(JSON.parse(generated.split('module.exports = ')[1])).toEqual(ids);
  for (const topic of [ids[0], ids.at(-1)]) {
    expect((await send('thread', { topic })).status).toBe(200);
  }
  expect((await send('thread', { topic: 'osm-n0000' })).status).toBe(400);
  const retired = ['start-time', 'aurora-9', 'dinner-30', 'seating', 'walk', 'rating', 'buffer', 'sightseeing', 'other'];
  for (const topic of retired) {
    expect((await send('thread', { topic }, '', '192.0.2.2')).status, topic).toBe(400);
  }
  for (const topic of ['unknown', 'constructor', 'toString', '', {}]) {
    expect((await send('comment', { topic, body: 'hi' }, '', '192.0.2.2')).status).toBe(400);
  }
  const user = await loginToken('Idea Writer');
  for (const token of ['', user.token]) {
    expect((await get('/api/collections/idea_feedback/records', token)).ok).toBe(false);
    expect((await post('/api/collections/idea_feedback/records', { topic: 'venue-picks', body: 'no' }, token)).ok).toBe(false);
  }
  const topic = 'dinner';
  for (const body of ['', '   ', 'a'.repeat(2001), 1]) {
    expect((await send('comment', { topic, body }, '', '192.0.2.3')).status).toBe(400);
  }
  const saved = await send('comment', { topic, body: '  Early please  ', name: 'Imposter' }, user.token);
  expect(saved.status).toBe(200);
  const result = await (await send('thread', { topic })).json();
  expect(result.comments).toEqual([{ id: expect.any(String), body: 'Early please', name: 'Idea Writer', member: true, photo: '', likes: 0, liked: false, reaction: '', counts: {}, mine: false, created: expect.any(String) }]);
  expect(JSON.stringify(result)).not.toContain(user.id);
  expect(JSON.stringify(result)).not.toContain(guest);
  const id = result.comments[0].id;
  expect((await send('remove', { topic, id })).status).toBe(403);
  expect((await send('remove', { topic, id }, user.token)).status).toBe(403);
  const boss = await loginToken('Idea Boss', ADMIN_LOGIN_PASSWORD);
  expect((await send('remove', { topic, id }, boss.token)).status).toBe(200);
  expect((await (await send('thread', { topic })).json()).comments).toHaveLength(0);
  await patch('/api/collections/users/records/' + user.id, { muted: true }, await superuserToken());
  expect((await send('like', { topic, liked: true }, user.token)).status).toBe(403);
  expect((await send('comment', { topic, body: 'later' }, user.token)).status).toBe(403);
});

it('counts one like per browser or account, independent of guest names and other topics', async () => {
  const topic = 'venue-picks', user = await loginToken('Idea Voter');
  for (const token of ['', '', user.token, user.token]) {
    expect((await send('like', { topic, liked: true, guest: token ? crypto.randomUUID() : guest }, token)).status).toBe(200);
  }
  const summary = async (body = {}) => (await (await send('read', body)).json()).totals.find((x: { topic: string }) => x.topic === topic);
  expect(await summary()).toEqual({ topic, likes: 2, liked: true, comments: 0 });
  expect((await summary({ guest: crypto.randomUUID() })).liked).toBe(false);
  await send('like', { topic, liked: false });
  expect(await summary()).toMatchObject({ likes: 1, liked: false });
});

it('paginates long discussions without leaking a different topic', async () => {
  for (let n = 0; n < 22; n++) {
    const res = await send('comment', { topic: 'important-stops', body: 'suggestion ' + n }, '', '192.0.2.' + (10 + n));
    expect(res.status).toBe(200);
  }
  const one = await (await send('thread', { topic: 'important-stops' })).json();
  expect(one.comments).toHaveLength(20);
  const two = await (await send('thread', { topic: 'important-stops', before: one.next })).json();
  expect(two.comments).toHaveLength(2);
  expect(two.next).toBe('');
  expect(new Set([...one.comments, ...two.comments].map(c => c.id)).size).toBe(22);
});

it('throttles reads, comments and likes separately per IP, even with rotating guest IDs', async () => {
  for (const [action, limit] of [['read', 90], ['comment', 10], ['like', 40]] as const) {
    const request = () => send(action, { topic: 'venue-picks', body: 'Hi', liked: true, guest: crypto.randomUUID() }, '', '192.0.2.100');
    for (let i = 0; i < limit; i++) expect((await request()).status, action).toBe(200);
    expect((await request()).status).toBe(429);
  }
  expect((await send('read')).status).toBe(200);
});

it('keeps comment likes private, idempotent, tied to a comment and separate from votes', async () => {
  const topic = 'meetup', user = await loginToken('Reader One');
  const entry = await (await send('comment', { topic, body: 'Six seats', member: true, photo: 'private.jpg' })).json();
  const { id } = entry.comments[0];
  expect(entry.comments[0]).toMatchObject({ name: '', mine: true, photo: '', member: false });
  const data = { topic, id, liked: true };
  for (const token of ['', '', user.token]) {
    expect((await send('cheer', data, token)).status).toBe(200);
    expect((await get('/api/collections/idea_cheers/records', token)).ok).toBe(false);
  }
  expect((await send('cheer', { ...data, topic: 'venue-picks' })).status).toBe(400);
  // Signing in on this browser retains its guest bubbles. Another browser
  // sees the account's cheers without gaining ownership of guest comments.
  const local = await (await send('thread', { topic }, user.token)).json();
  expect(local.comments[0].mine).toBe(true);
  const thread = await (await send('thread', { topic, guest: crypto.randomUUID() }, user.token)).json();
  expect(thread.comments[0]).toMatchObject({ likes: 2, liked: true, mine: false });
  expect(thread.totals[0]).toMatchObject({ likes: 0, comments: 1 });
  expect((await send('cheer', { ...data, emoji: 'invalid' })).status).toBe(400);
  const changed = await send('cheer', { ...data, emoji: 'heart' });
  expect(await changed.json()).toEqual({ likes: 2, liked: true, reaction: 'heart', counts: { cheers: 1, heart: 1 } });
  expect((await (await send('cheer', { ...data, liked: false })).json())).toEqual({ likes: 1, liked: false, counts: { cheers: 1 }, reaction: '' });
  const boss = await loginToken('Idea Boss', ADMIN_LOGIN_PASSWORD);
  expect((await send('remove', { topic, id }, boss.token)).status).toBe(200);
  expect((await send('cheer', data)).status).toBe(400);
});

it('only accepts real account photos, never promotes a guest name, and respects mutes', async () => {
  const topic = 'trip-hours', user = await loginToken('Photo Rider');
  const bytes = new Uint8Array(await readFile(new URL('../fixtures/proof.jpg', import.meta.url)));
  const photo = (token: string, file = bytes) => {
    const body = new FormData();
    body.set('topic', topic);
    body.set('photo', new Blob([file], { type: 'image/jpeg' }), 'photo.jpg');
    return fetch(PB + base + 'photo', { method: 'POST', headers: { Authorization: token }, body });
  };
  expect((await photo('')).status).toBe(401);
  expect((await photo(user.token, new Uint8Array([1, 2, 3]))).status).toBe(400);
  const saved = await photo(user.token);
  expect(saved.status).toBe(200);
  const [item] = (await saved.json()).comments;
  expect(item).toMatchObject({ name: 'Photo Rider', member: true, mine: true, photo: expect.stringMatching(/\.jpg$/) });
  expect((await fetch(PB + '/api/files/idea_feedback/' + item.id + '/' + item.photo)).ok).toBe(true);
  const hidden = await send('comment', { topic, body: 'Sounds good', asGuest: true }, user.token, '192.0.2.99');
  expect((await hidden.json()).comments[0]).toMatchObject({ member: false, name: '', mine: true });
  const elsewhere = await send('thread', { topic, guest: crypto.randomUUID() }, user.token);
  expect((await elsewhere.json()).comments[0].mine).toBe(false);
  await patch('/api/collections/users/records/' + user.id, { muted: true }, await superuserToken());
  expect((await photo(user.token)).status).toBe(403);
  expect((await send('comment', { topic, body: 'oops', asGuest: true }, user.token, '192.0.2.99')).status).toBe(403);
});
