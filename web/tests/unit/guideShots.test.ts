import { describe, expect, it, vi } from 'vitest';
import { aliasesFor, badgeFits, clockBack, sanitize, scrubText, withRestore } from '../../scripts/guide-shots-lib.mjs';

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

describe('badgeFits', () => {
  it('needs the whole badge inside the image', () => {
    expect(badgeFits({ x: 100, y: 100 }, 780, 1688)).toBe(true);
    expect(badgeFits({ x: 770, y: 100 }, 780, 1688)).toBe(false);
    expect(badgeFits({ x: 100, y: 10 }, 780, 1688)).toBe(false);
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
