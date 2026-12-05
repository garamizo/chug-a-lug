import { describe, expect, it, vi } from 'vitest';
import { aliasesFor, clockBack, rectInside, sanitize, scrubText, toImageRect, unionRect, withRestore } from '../../scripts/guide-shots-lib.mjs';

// The staging screenshot script's pure parts (web/scripts/guide-shots.mjs). Its output is public.
describe('sanitize', () => {
  const aliases = aliasesFor(['Test', 'Gui', 'Alice', 'Bertha']);
  it('gives every staging user an alias, the agreed ones included', () => {
    expect(aliases.Test).toBe('Sam');
    expect(aliases.Gui).toBe('Bob');
    expect(aliases.Alice).toBeTruthy();
    expect(new Set(Object.values(aliases)).size).toBe(4);
    for (const real of ['Test', 'Gui', 'Alice', 'Bertha']) expect(Object.values(aliases)).not.toContain(real);
  });
  it('replaces an unmapped author in an expanded record', () => {
    const body = { items: [{ title: 'Alice route', expand: { created_by: { collectionName: 'users', name: 'Alice' } } }] };
    expect(JSON.stringify(sanitize(body, aliases))).not.toContain('Alice"');
  });
  it('renames the agreed route titles and leaves venue names alone', () => {
    const out = sanitize({ items: [{ title: 'Test' }, { title: 'Example Route' }, { name: 'Lotus Banh Mi' }] }, aliases);
    expect(out.items.map((i: Record<string, string>) => i.title ?? i.name)).toEqual(['Naperville Noodles & Tacos', 'Downtown Classic', 'Lotus Banh Mi']);
  });
  it('renames a user called Test without calling them a route', () => {
    expect(sanitize({ record: { name: 'Test' } }, aliases).record.name).toBe('Sam');
  });
});

describe('scrubText', () => {
  it.each(['Sunset Grill', 'Friends Pub', 'Monarch Tap', 'Wedding Cake Bakery', 'Saturn Bar'])
    ('keeps the venue name %s', (s) => { expect(scrubText(s)).toBe(s); });
  it.each([['Sat, Dec 26', ''], ['Saturday 10:30 AM – 8:00 PM', '10:30 AM – 8:00 PM'], ['no trains Sat', 'no trains '], ['Dec 26', '']])
    ('removes the date in %s', (s, out) => { expect(scrubText(s)).toBe(out); });
});

describe('withRestore', () => {
  it('restores when the move fails after the server applied it', async () => {
    const restore = vi.fn(async () => {});
    await expect(withRestore(async () => { throw new Error('response lost'); }, async () => {}, restore)).rejects.toThrow('response lost');
    expect(restore).toHaveBeenCalledOnce();
  });
  it('restores after the body, and after a failing body', async () => {
    const restore = vi.fn(async () => {});
    await withRestore(async () => {}, async () => {}, restore);
    await expect(withRestore(async () => {}, async () => { throw new Error('shot'); }, restore)).rejects.toThrow('shot');
    expect(restore).toHaveBeenCalledTimes(2);
  });
});

describe('target rectangles', () => {
  it('toImageRect turns a viewport box into image pixels inside the crop', () => {
    expect(toImageRect({ x: 10, y: 20, width: 30, height: 40 }, { x: 4, y: 8, width: 100, height: 100 }, 2))
      .toEqual({ x: 16, y: 32, width: 60, height: 80 });
  });
  it('toImageRect without a crop only scales', () => {
    expect(toImageRect({ x: 10.4, y: 20, width: 30, height: 40 }, undefined, 2)).toEqual({ x: 21, y: 40, width: 60, height: 80 });
  });
  it('unionRect is the smallest rectangle round them all', () => {
    expect(unionRect({ x: 10, y: 20, width: 30, height: 10 }, { x: 0, y: 25, width: 5, height: 40 }))
      .toEqual({ x: 0, y: 20, width: 40, height: 45 });
  });
  it('rectInside allows the edges and nothing past them', () => {
    expect(rectInside({ x: 0, y: 0, width: 100, height: 50 }, 100, 50)).toBe(true);
    for (const r of [{ x: -1, y: 0, width: 10, height: 10 }, { x: 0, y: -1, width: 10, height: 10 },
      { x: 91, y: 0, width: 10, height: 10 }, { x: 0, y: 41, width: 10, height: 10 }])
      expect(rectInside(r, 100, 50)).toBe(false);
  });
});

describe('clockBack', () => {
  const readAt = Date.parse('2026-12-05T20:00:00Z');
  const now = readAt + 90_000;
  it('a clock that followed real time follows it again', () => {
    expect(clockBack({ eventNow: '2026-12-05T20:00:01Z', rate: 1 }, readAt, now)).toEqual([{ action: 'follow' }]);
  });
  it('a running rehearsal clock picks up where it would be now', () => {
    expect(clockBack({ eventNow: '2026-12-26T18:25:00.000Z', rate: 1 }, readAt, now))
      .toEqual([{ action: 'follow' }, { action: 'seek', at: '2026-12-26T18:26:30.000Z' }]);
  });
  it('a paused clock goes back to its instant and pauses', () => {
    expect(clockBack({ eventNow: '2026-12-26T16:00:00.000Z', rate: 0 }, readAt, now))
      .toEqual([{ action: 'follow' }, { action: 'seek', at: '2026-12-26T16:00:00.000Z' }, { action: 'pause' }]);
  });
  it('a fast clock keeps its speed', () => {
    expect(clockBack({ eventNow: '2026-12-26T16:00:00.000Z', rate: 10 }, readAt, now))
      .toEqual([{ action: 'follow' }, { action: 'seek', at: '2026-12-26T16:15:00.000Z' }, { action: 'rate', rate: 10 }]);
  });
});
