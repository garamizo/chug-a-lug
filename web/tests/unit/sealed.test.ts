import { describe, expect, it } from 'vitest';
import { planImages, sealSlides } from '../../src/lib/live/sealed';
import type { Slide } from '../../src/lib/live/reel';
import type { Media, Stop } from '../../src/lib/types';

const stop = (id: string, photos: string[] | null): Stop => ({
  id, name: id, station_name: `st ${id}`,
  expand: photos ? { place: { id: `pl-${id}`, photos } } : undefined
} as unknown as Stop);
const media = (id: string, file: string, kind = 'image'): Media => ({ id, file, kind } as Media);

const slides: Slide[] = [
  { kind: 'title', title: 'T', date: '2026-12-26' },
  { kind: 'stop', stopId: 'A', name: 'Bar A', station: 'Aurora', at: '2026-12-26T18:00:00.000Z' },
  { kind: 'photo', mediaId: 'm1', cheers: 2, author: 'ANA', caption: 'Cap "1"' },
  { kind: 'stop', stopId: 'B', name: 'Bar B', station: 'Lagrange', at: '2026-12-26T19:00:00.000Z' },
  { kind: 'photo', mediaId: 'm2', cheers: 0, author: 'BO', caption: 'Cap 2' },
  { kind: 'finale', holders: [], caboose: [], total: 0 }
];
const stops = [stop('A', ['a.jpg']), stop('B', null)];
const medias = [media('m1', 'one.jpg'), media('m2', 'two.jpg'), media('v', 'v.mp4', 'video')];

describe('planImages', () => {
  it('lists one 1200x0 per photo slide and one 400x300 per stop with a place photo', () => {
    expect(planImages(slides, medias, stops)).toEqual([
      { key: 'place:A', source: 'place', recordId: 'pl-A', file: 'a.jpg', thumb: '400x300' },
      { key: 'media:m1', source: 'media', recordId: 'm1', file: 'one.jpg', thumb: '1200x0' },
      { key: 'media:m2', source: 'media', recordId: 'm2', file: 'two.jpg', thumb: '1200x0' }
    ]);
  });
  it('excludes video media', () => {
    const s: Slide[] = [{ kind: 'photo', mediaId: 'v', cheers: 0, author: 'x', caption: 'c' }];
    expect(planImages(s, medias, stops)).toEqual([]);
  });
});

describe('sealSlides', () => {
  it('drops a photo whose picture is gone, keeps a stop without one, copies text verbatim', () => {
    const stored = new Map<string, string | null>([['place:A', 'snapA.jpg'], ['media:m1', 'snap1.jpg'], ['media:m2', null]]);
    expect(sealSlides(slides, stored)).toEqual([
      slides[0],
      { kind: 'stop', stopId: 'A', name: 'Bar A', station: 'Aurora', at: '2026-12-26T18:00:00.000Z', image: 'snapA.jpg' },
      { kind: 'photo', image: 'snap1.jpg', cheers: 2, author: 'ANA', caption: 'Cap "1"' },
      { kind: 'stop', stopId: 'B', name: 'Bar B', station: 'Lagrange', at: '2026-12-26T19:00:00.000Z', image: null },
      slides[5]
    ]);
  });
});
