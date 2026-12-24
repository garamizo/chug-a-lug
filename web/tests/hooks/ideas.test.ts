import { expect, it } from 'vitest';
import { ADMIN_LOGIN_PASSWORD, PB, get, loginToken, patch, post, superuserToken } from './setup';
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
  for (const topic of ['unknown', 'constructor', 'toString', '', {}]) {
    expect((await send('comment', { topic, body: 'hi' }, '', '192.0.2.2')).status).toBe(400);
  }
  const user = await loginToken('Idea Writer');
  for (const token of ['', user.token]) {
    expect((await get('/api/collections/idea_feedback/records', token)).ok).toBe(false);
    expect((await post('/api/collections/idea_feedback/records', { topic: 'walk', body: 'no' }, token)).ok).toBe(false);
  }
  const topic = 'dinner';
  for (const body of ['', '   ', 'a'.repeat(2001), 1]) {
    expect((await send('comment', { topic, body }, '', '192.0.2.3')).status).toBe(400);
  }
  const saved = await send('comment', { topic, body: '  Early please  ', name: 'Imposter' }, user.token);
  expect(saved.status).toBe(200);
  const result = await (await send('thread', { topic })).json();
  expect(result.comments).toEqual([{ id: expect.any(String), body: 'Early please', name: 'Idea Writer', member: true, created: expect.any(String) }]);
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
  const topic = 'walk', user = await loginToken('Idea Voter');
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
    const res = await send('comment', { topic: 'other', body: 'suggestion ' + n }, '', '192.0.2.' + (10 + n));
    expect(res.status).toBe(200);
  }
  const one = await (await send('thread', { topic: 'other' })).json();
  expect(one.comments).toHaveLength(20);
  const two = await (await send('thread', { topic: 'other', before: one.next })).json();
  expect(two.comments).toHaveLength(2);
  expect(two.next).toBe('');
  expect(new Set([...one.comments, ...two.comments].map(c => c.id)).size).toBe(22);
});

it('throttles reads, comments and likes separately per IP, even with rotating guest IDs', async () => {
  for (const [action, limit] of [['read', 90], ['comment', 10], ['like', 40]] as const) {
    const request = () => send(action, { topic: 'walk', body: 'Hi', liked: true, guest: crypto.randomUUID() }, '', '192.0.2.100');
    for (let i = 0; i < limit; i++) expect((await request()).status, action).toBe(200);
    expect((await request()).status).toBe(429);
  }
  expect((await send('read')).status).toBe(200);
});
