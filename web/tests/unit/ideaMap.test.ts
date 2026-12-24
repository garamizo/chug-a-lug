import { expect, it } from 'vitest';
import { ideaSections, ideaStations } from '../../src/lib/labels';
import { venuePhotos } from '../../src/routes/ideas/venuePhotos';
import { stationView } from '../../src/routes/ideas/stationView';

it('all station suggestions have a positive whole-minute walking estimate', () => {
  const venues = ideaSections.flatMap(s => s.items.flatMap(item => item.venue ?? []));
  expect(new Set(venues.map(v => v.station))).toEqual(new Set(Object.keys(ideaStations)));
  for (const v of venues) {
    expect(Number.isInteger(v.walkMin), v.address).toBe(true);
    expect(v.walkMin, v.address).toBeGreaterThan(0);
  }
});

it.each([0, 48, 96])('fits pins below %i px of controls and covers the entire map with tiles', topInset => {
  for (const [name, station] of Object.entries(ideaStations)) {
    const points = ideaSections.flatMap(s => s.items.flatMap(i => i.venue?.station === name ? [i.venue.point] : []));
    for (const width of [270, 320, 376, 710]) {
      const height = 288 + topInset;
      const { pins, tiles } = stationView([station, ...points], width, height, topInset);
      expect(pins).toHaveLength(1 + points.length);
      for (const [i, p] of pins.entries()) {
        expect(Math.min(p.x, p.y - topInset, width - p.x), name).toBeGreaterThanOrEqual(28);
        expect(height - p.y, name).toBeGreaterThanOrEqual(44); // pin radius + attribution
        for (const q of pins.slice(i + 1)) expect(Math.hypot(q.x - p.x, q.y - p.y), name).toBeGreaterThan(36);
      }
      for (const t of tiles) {
        expect(t.x < width && t.x + 256 > 0 && t.y < height && t.y + 256 > 0).toBe(true);
      }
      for (const x of [0, width - 1]) for (const y of [0, height - 1]) {
        expect(tiles.some(t => t.x <= x && x < t.x + 256 && t.y <= y && y < t.y + 256)).toBe(true);
      }
    }
  }
});

it('keeps crowded markers tappable and retains the street position for each connector', () => {
  const origin = ideaStations.Aurora;
  const { pins, targets } = stationView(Array(13).fill(origin), 270, 288);
  expect(pins[0]).toEqual(targets[0]);
  expect(targets.every(p => p.x === pins[0].x && p.y === pins[0].y)).toBe(true);
  for (const [i, p] of pins.entries()) {
    expect(Math.min(p.x, 270 - p.x, p.y, 288 - p.y)).toBeGreaterThanOrEqual(28);
    for (const q of pins.slice(i + 1)) expect(Math.hypot(q.x - p.x, q.y - p.y)).toBeGreaterThan(36);
  }
});

it('gives every venue a photo with a source and keeps them off the commandments', () => {
  const venues = ideaSections.flatMap(s => s.items.filter(i => i.venue));
  expect(Object.keys(venuePhotos).sort()).toEqual(venues.map(i => i.id).sort());
  for (const item of venues) {
    const photo = venuePhotos[item.id];
    expect(photo.src, item.title).toMatch(/^https:\/\//);
    expect(photo.site, item.title).toMatch(/^https:\/\//);
  }
});
