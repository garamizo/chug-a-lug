import { describe, expect, it, vi } from 'vitest';
import { reelImages } from '../../src/lib/live/reelImages';

const settle = () => new Promise((r) => setTimeout(r, 0));

/**
 * Tokens that last `ttl` ms on a hand-wound clock; `load` fails a URL whose token has run out, and any
 * URL listed in `fails` (once per listing).
 */
function harness(names: (string | null)[], ttl = 120_000) {
  let now = 0, minted = 0;
  const issued = new Map<string, number>();
  const fails: string[] = [];
  const shown = new Map<number, string | null>();
  const broken: number[] = [];
  const mint = vi.fn(async (name: string) => {
    const token = `t${++minted}`;
    issued.set(token, now);
    return `/files/snap/${name}?token=${token}`;
  });
  const load = vi.fn(async (url: string) => {
    const token = new URL(url, 'http://x').searchParams.get('token')!;
    const name = url.split('/').pop()!.split('?')[0];
    const at = fails.indexOf(name);
    if (at >= 0) { fails.splice(at, 1); throw new Error('load failed'); }
    if (now - issued.get(token)! > ttl) throw new Error('token expired');
  });
  const images = reelImages(names, { mint, load, show: (i, url) => shown.set(i, url), broken: (i) => broken.push(i) });
  return { images, mint, load, shown, broken, fails, wait: (ms: number) => { now += ms; } };
}

describe('reelImages: the snapshot\'s protected pictures, each with a fresh token', () => {
  it('mints a token per picture as it is wanted, once, and skips slides with no picture', async () => {
    const h = harness(['title', 'place_aaaaaaaaaaaaaaa.jpg', 'media_bbbbbbbbbbbbbbb.jpg'].map((n) => (n === 'title' ? null : n)));
    h.images.want(0); h.images.want(1); h.images.want(1);
    await settle();
    expect(h.mint).toHaveBeenCalledOnce();
    expect(h.shown.get(1)).toBe('/files/snap/place_aaaaaaaaaaaaaaa.jpg?token=t1');
    h.images.want(2);
    await settle();
    expect(h.shown.get(2)).toBe('/files/snap/media_bbbbbbbbbbbbbbb.jpg?token=t2');
  });

  it('a picture failing once is retried with a fresh token before it counts as broken', async () => {
    const h = harness(['media_aaaaaaaaaaaaaaa.jpg']);
    h.fails.push('media_aaaaaaaaaaaaaaa.jpg');
    h.images.want(0);
    await settle(); await settle();
    expect(h.mint).toHaveBeenCalledTimes(2);
    expect(h.broken).toEqual([]);
    expect(h.shown.get(0)).toContain('token=t2');
  });

  it('a picture failing twice is broken, once', async () => {
    const h = harness(['media_aaaaaaaaaaaaaaa.jpg']);
    h.fails.push('media_aaaaaaaaaaaaaaa.jpg', 'media_aaaaaaaaaaaaaaa.jpg');
    h.images.want(0);
    await settle(); await settle();
    expect(h.broken).toEqual([0]);
    expect(h.shown.has(0)).toBe(false);
    h.images.failed(0); h.images.want(0);
    await settle();
    expect(h.mint).toHaveBeenCalledTimes(2);
    expect(h.broken).toEqual([0]);
  });

  it('paused past the token\'s life, the next picture still loads: its token is minted when it is wanted', async () => {
    const h = harness(['media_aaaaaaaaaaaaaaa.jpg', 'media_bbbbbbbbbbbbbbb.jpg']);
    h.images.want(0);
    await settle();
    h.wait(10 * 60_000);
    h.images.want(1);
    await settle();
    expect(h.shown.get(1)).toContain('token=t2');
    expect(h.broken).toEqual([]);
  });

  it('a preloaded picture whose token ran out while paused gets a fresh one when the slide fails to show it', async () => {
    const h = harness(['media_aaaaaaaaaaaaaaa.jpg']);
    h.images.want(0);
    await settle();
    expect(h.shown.get(0)).toContain('token=t1');
    h.wait(10 * 60_000);
    // The slide's <img> refetched with the old token and failed.
    h.images.failed(0);
    expect(h.shown.get(0)).toBeNull();
    await settle();
    expect(h.shown.get(0)).toContain('token=t2');
    expect(h.broken).toEqual([]);
  });

  it('after dispose nothing is shown or broken', async () => {
    const h = harness(['media_aaaaaaaaaaaaaaa.jpg', 'media_bbbbbbbbbbbbbbb.jpg']);
    h.fails.push('media_bbbbbbbbbbbbbbb.jpg', 'media_bbbbbbbbbbbbbbb.jpg');
    h.images.want(0); h.images.want(1);
    h.images.dispose();
    await settle(); await settle();
    expect(h.shown.size).toBe(0);
    expect(h.broken).toEqual([]);
  });
});
