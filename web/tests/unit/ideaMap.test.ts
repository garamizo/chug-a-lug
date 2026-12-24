import { expect, it } from 'vitest';
import { haversineM } from '../../src/lib/geo';
import { ideaSections, ideaStations } from '../../src/lib/labels';
import { stationView } from '../../src/routes/ideas/stationView';

it('every station and venue maps to the advertised distance', () => {
  const venues = ideaSections.flatMap(s => s.items.flatMap(item => item.venue ?? []));
  expect(new Set(venues.map(v => v.station))).toEqual(new Set(Object.keys(ideaStations)));
  for (const v of venues) {
    const distance = haversineM(...ideaStations[v.station], ...v.point);
    expect(Math.round(distance), v.address).toBe(v.meters);
  }
});

it('fits all pins and covers the viewport with just the visible street tiles', () => {
  for (const [name, station] of Object.entries(ideaStations)) {
    const points = ideaSections.flatMap(s => s.items.flatMap(i => i.venue?.station === name ? [i.venue.point] : []));
    for (const width of [270, 320, 376, 710]) {
      const height = 288;
      const { pins, tiles } = stationView([station, ...points], width, height);
      expect(pins).toHaveLength(1 + points.length);
      for (const [i, p] of pins.entries()) {
        expect(Math.min(p.x, p.y, width - p.x), name).toBeGreaterThanOrEqual(28);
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
