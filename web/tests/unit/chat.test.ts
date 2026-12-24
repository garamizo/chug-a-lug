import { describe, expect, it } from 'vitest';
import { chatEntries, reactionSummary, spikeEntries } from '../../src/lib/live/chat';
import { muteEntries } from '../../src/lib/live/mutes';
import type { Broadcast, ChatMessage, DrinkEntry, Media, Reaction } from '../../src/lib/types';
it('merges bulletin and Tab activity in event order, including names and venue', () => {
  const drinks = [{ id: 'd', at: '2026-09-19T17:06:00Z', kind: 'beer', expand: { user: { name: 'Pat' }, stop: { name: 'Tap Room' } } }] as unknown as DrinkEntry[];
  const bulletins = [{ id: 'b', at: '2026-09-19T17:05:00Z', body: 'Meet here', expand: { created_by: { name: 'Conductor' } } }] as unknown as Broadcast[];
  const rows = chatEntries(drinks, bulletins);
  expect(rows.map(r => r.id)).toEqual(['bulletin:b', 'drink:d']);
  expect(rows[1]).toMatchObject({ author: 'Pat', stop: 'Tap Room', kind: 'beer' });
  expect(chatEntries([], bulletins)).toHaveLength(1);
});
it('breaks paused-clock ties by server action order, then creation time and ID', () => {
  const rows = [{ id: 'b', kind: 'shot', at: '2026-09-19T17:05:00Z', action_order: 2 }, { id: 'a', kind: 'beer', at: '2026-09-19T17:05:00Z', action_order: 1 }] as unknown as DrinkEntry[];
  expect(chatEntries(rows, []).map(r => r.id)).toEqual(['drink:a', 'drink:b']);
});
it('keeps a later Bulletin below a drink posted at the same paused event time', () => {
  const drinks = [{ id: 'd', kind: 'beer', at: '2026-09-19T17:05:00Z', created: '2026-09-22T10:00:00Z', action_order: 5 }] as unknown as DrinkEntry[];
  const bulletins = [{ id: 'b', body: 'Board now', at: '2026-09-19T17:05:00Z', created: '2026-09-22T10:01:00Z' }] as unknown as Broadcast[];
  expect(chatEntries(drinks, bulletins).map(r => r.id)).toEqual(['drink:d', 'bulletin:b']);
});

it('merges messages and photos with their authors and reaction targets', () => {
  const messages = [{ id: 'm', at: '2026-12-26T17:07:00Z', body: 'On my way', user: 'u1', expand: { user: { name: 'Ana' } } }] as unknown as ChatMessage[];
  const media = [{ id: 'p', at: '2026-12-26T17:08:00Z', kind: 'image', user: 'u2', stop: 's', expand: { user: { name: 'Ben' } } }] as unknown as Media[];
  const rows = chatEntries([], [], { messages, media });
  expect(rows.map(r => [r.id, r.kind, r.author, r.target?.kind])).toEqual([
    ['message:m', 'message', 'Ana', 'message'], ['photo:p', 'photo', 'Ben', 'media']
  ]);
  expect(rows[1].media?.id).toBe('p');
});
it('falls back to creation time for Freight saved before it had an event time', () => {
  const media = [{ id: 'old', created: '2026-12-26T17:00:00Z', kind: 'image', user: 'u' }] as unknown as Media[];
  expect(chatEntries([], [], { media })[0].at).toBe('2026-12-26T17:00:00Z');
});
it('counts Cheers per entry and remembers which one is mine', () => {
  const rows = [
    { id: 'r1', user: 'me', target_kind: 'drink', target_id: 'd' },
    { id: 'r2', user: 'you', emoji: 'heart', target_kind: 'drink', target_id: 'd' },
    { id: 'r3', user: 'you', target_kind: 'message', target_id: 'm' }
  ] as Reaction[];
  const summary = reactionSummary(rows, 'me');
  expect(summary.get('drink:d')).toEqual({ count: 2, mine: 'r1', reaction: 'cheers', counts: { cheers: 1, heart: 1 } });
  expect(summary.get('message:m')).toEqual({ count: 1, mine: null, reaction: '', counts: { cheers: 1 } });
  expect(summary.get('bulletin:x')).toBeUndefined();
});

it('shows a drink with a photo only as its photo entry; a legacy drink keeps its announcement', () => {
  const drinks = [
    { id: 'p', kind: 'beer', at: '2026-12-26T17:00:00Z', media: 'p' },
    { id: 'old', kind: 'shot', at: '2026-12-26T17:01:00Z' }
  ] as unknown as DrinkEntry[];
  const media = [{ id: 'p', at: '2026-12-26T17:00:00Z', kind: 'image', user: 'u', stop: 's', drink_kind: 'beer' }] as unknown as Media[];
  expect(chatEntries(drinks, [], { media }).map(r => r.id)).toEqual(['photo:p', 'drink:old']);
});

describe('spikeEntries', () => {
  const ev = (o: Record<string, unknown>) => ({ id: 'spike:x', kind: 'bigboy', user: 'u1', name: 'ANN', at: '2026-12-26T20:00:00Z', created: '', order: 1.5, ...o });
  it('formats Pathfinder with the first kind', () => {
    const [e] = spikeEntries([ev({ kind: 'pathfinder', detail: 'beer' }) as never]);
    expect(e).toMatchObject({ id: 'spike:x', kind: 'spike', author: 'Golden Spike', userId: '', target: null, order: 1.5 });
    expect(e.body).toBe('🏅 Pathfinder · ANN — first 🍺 Beer');
  });
  it('formats a held spike hand-over and its first holder', () => {
    const rows = spikeEntries([
      ev({ id: 'spike:bigboy:1' }), ev({ id: 'spike:bigboy:2', user: 'u2', name: 'BOB', from: 'u1' })
    ] as never);
    expect(rows[0].body).toBe('🏅 Big Boy · ANN');
    expect(rows[1].body).toBe('🏅 Big Boy · BOB takes it from ANN');
  });
  it('formats other spikes plainly', () => {
    expect(spikeEntries([ev({ kind: 'caboose' }) as never])[0].body).toBe('🏅 Caboose · ANN');
  });
});

describe('muteEntries', () => {
  const mute = { at: '2026-12-26T21:00:00Z', created: '2026-12-26 21:00:00.200Z' };
  it('muteEntries body', () => {
    const [e] = muteEntries([{ user: 'j', name: 'Joe', mute, passes: [
      { kind: 'pathfinder', detail: 'beer', to: { user: 'n', name: 'Ana' }, replaces: 'spike:x' },
      { kind: 'bigboy', to: null, replaces: null }
    ] }]);
    expect(e).toEqual({ id: `mute:j:${mute.at}:${mute.created}`, at: mute.at, created: mute.created, order: 0.5, kind: 'mute',
      author: 'Golden Spike', userId: '', stop: '', target: null,
      body: '🔇 Joe was muted by the Conductor · 🏅 Pathfinder (🍺 Beer) passes to Ana · 🏅 Big Boy is open again' });
    expect(muteEntries([{ user: 'j', name: 'Joe', mute, passes: [] }])[0].body).toBe('🔇 Joe was muted by the Conductor');
  });
});
