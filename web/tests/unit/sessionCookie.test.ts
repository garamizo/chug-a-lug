import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pb } from '../../src/lib/pb';

// A cookie jar shared by "tabs": this module's store is one tab, writes to `jar` are the others.
let jar = '';
const nowS = () => Math.floor(Date.now() / 1000);
const token = () => 'h.' + btoa(JSON.stringify({ exp: nowS() + 3600, type: 'auth' })) + '.' + Math.random().toString(36).slice(2);
const user = (id: string, name = id) => ({ id, name, collectionId: '_pb_users_auth_', collectionName: 'users' }) as never;

beforeEach(() => {
  jar = '';
  vi.stubGlobal('location', { protocol: 'http:' });
  vi.stubGlobal('document', {
    get cookie() { return jar; },
    set cookie(value: string) { jar = /Max-Age=0/i.test(value) ? '' : value.split(';')[0]; }
  });
});
afterEach(() => { pb.authStore.clear(); vi.unstubAllGlobals(); });

it('a late record update cannot restore a session another tab signed out', () => {
  const t = token();
  pb.authStore.save(t, user('u'));
  expect(jar).toContain('pb_auth=');
  jar = ''; // the other tab logged out
  // What the SDK's users.update() does with the response for the signed-in record.
  pb.authStore.save(t, user('u', 'Renamed'));
  expect(jar).toBe('');
  expect(pb.authStore.token).toBe('');
});

it('a late record update cannot overwrite a different account another tab signed in', () => {
  const mine = token(), theirs = token();
  pb.authStore.save(mine, user('a'));
  const other = jar.replace(/^pb_auth=/, '');
  pb.authStore.save(theirs, user('b'));
  const switched = jar;
  // Back to A in memory only, as a tab that has not reconciled yet would hold it.
  jar = 'pb_auth=' + other;
  pb.authStore.save(mine, user('a'));
  jar = switched;
  pb.authStore.save(mine, user('a', 'Renamed'));
  expect(jar).toBe(switched);
  expect(pb.authStore.token).toBe(theirs);
});

it('a renewal for the current session still saves', () => {
  const t = token();
  pb.authStore.save(t, user('u'));
  pb.authStore.save(t, user('u', 'Renamed'));
  expect(pb.authStore.record).toMatchObject({ name: 'Renamed' });
  expect(jar).toContain('pb_auth=');
});
