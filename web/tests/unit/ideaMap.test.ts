import { expect, it } from 'vitest';
import { ideaSections, ideaStations } from '../../src/lib/labels';
import { venuePhotos } from '../../src/routes/ideas/venuePhotos';
import { stationView, ratingFraction } from '../../src/routes/ideas/stationView';

it('all station suggestions have a positive whole-minute walking estimate', () => {
  const venues = ideaSections.flatMap(s => s.items.flatMap(item => item.venue ?? []));
  expect(venues.every(v => Object.hasOwn(ideaStations, v.station))).toBe(true);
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

it('gives every curated venue a photo with a source and keeps them off the trip rules', () => {
  const venues = ideaSections.flatMap(s => s.items.filter(i => i.venue));
  expect(Object.keys(venuePhotos).sort()).toEqual(venues.map(i => i.id).sort());
  for (const item of venues) {
    const photo = venuePhotos[item.id];
    expect(photo.src, item.title).toMatch(/^https:\/\//);
    expect(photo.site, item.title).toMatch(/^https:\/\//);
  }
});

it('fills the yellow ring from zero to five with more resolution at the top', () => {
  expect(ratingFraction(0)).toBe(0);
  expect(ratingFraction(5)).toBe(1);
  const steps = Array.from({ length: 51 }, (_, i) => ratingFraction(i / 10));
  for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
  expect(steps[49] - steps[48]).toBeGreaterThan(steps[41] - steps[40]);
});

it('moves tiles, station, pins and connector targets together when panning', () => {
  const points = [ideaStations.Aurora, ideaStations.Aurora];
  const base = stationView(points, 360, 380, 50);
  const moved = stationView(points, 360, 380, 50, { k: 1, x: 34, y: -20 });
  for (const key of ['targets', 'pins'] as const) {
    expect(moved[key]).toEqual(base[key].map(p => ({ x: p.x + 34, y: p.y - 20 })));
  }
  const tile = moved.tiles.find(t => base.tiles.some(b => b.url === t.url))!;
  const original = base.tiles.find(t => t.url === tile.url)!;
  expect(tile.x).toBe(original.x + 34);
  expect(tile.y).toBe(original.y - 20);
});

it('keeps crowded pins near their actual location when zoomed in off-center', () => {
  const end: [number, number] = [ideaStations.Aurora[0], ideaStations.Aurora[1] + 0.019];
  const { pins, targets } = stationView([ideaStations.Aurora, end, end], 360, 380, 50,
    { k: 8, x: -2000, y: -1500 });
  expect(Math.abs(pins[2].x - targets[2].x)).toBeLessThan(50);
  expect(Math.hypot(pins[2].x - pins[1].x, pins[2].y - pins[1].y)).toBeGreaterThan(36);
});

it('includes all BNSF stops, one public identity per place and one walk per station', async () => {
  const { catalogue } = await import('../../src/routes/ideas/catalogue');
  expect(Object.keys(ideaStations)).toHaveLength(26);
  const ids = new Set<string>();
  for (const [station, items] of catalogue) {
    expect(items.length, station).toBeGreaterThan(0);
    expect(new Set(items.map(p => p.id)).size).toBe(items.length);
    for (const item of items) {
      expect(item.venue.station).toBe(station);
      expect(item.venue.walkMin).toBeGreaterThan(0);
      expect(item.venue.walkMin).toBeLessThanOrEqual(30);
      expect(Number.isInteger(item.venue.walkMin)).toBe(true);
      expect(item.venue.point.every(Number.isFinite)).toBe(true);
      if (item.id.startsWith('osm-')) expect(item.venue.rating).toBeNull();
      ids.add(item.id);
    }
  }
  expect(ids.size).toBeGreaterThan(99);
  expect([...catalogue.values()].flat().length).toBeGreaterThan(ids.size);
});

it('groups a dense map without losing places and splits groups when zoomed in', () => {
  const points = [ideaStations.Aurora, ...Array.from({ length: 100 }, (_, i) =>
    [41.761 + (i % 10) / 2000, -88.31 + Math.floor(i / 10) / 2000] as [number, number])];
  const base = stationView(points, 320, 380, 48);
  expect(base.groups.length).toBeLessThan(points.length);
  expect(base.groups[0]).toEqual([0]);
  expect(base.groups.flat().sort((a,b) => a-b)).toEqual(points.map((_, i) => i));
  const zoom = stationView(points, 320, 380, 48, { k: 4, x: -480, y: -570 });
  expect(zoom.groups.length).toBeGreaterThan(base.groups.length);
});

it('limits busy stations before delivery while keeping smaller directories complete', async () => {
  const { catalogue } = await import('../../src/routes/ideas/catalogue');
  for (const places of catalogue.values()) expect(places.length).toBeLessThanOrEqual(100);
  const chicago = catalogue.get('Chicago Union Station')!;
  for (const type of ['drinks', 'food', 'activity']) {
    expect(chicago.filter(p => p.type === type)).toHaveLength(33);
  }
  expect(catalogue.get('Naperville')!.filter(p => p.type === 'food')).toHaveLength(33);
  expect(catalogue.get('Route 59')!.filter(p => p.type === 'food').length).toBeGreaterThan(33);
});
