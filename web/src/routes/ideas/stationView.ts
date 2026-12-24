import type { Idea, Point, VenueType } from '$lib/labels';

// North-up Web Mercator. One fixed close-up lets people scroll the page over the
// map without accidentally panning it or losing the train station.
export function stationView(points: Point[], width: number, height: number, topInset = 0) {
  const projected = points.map(([lat, lon]) => ({
    x: (lon + 180) / 360,
    y: (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2
  }));
  const xs = projected.map(p => p.x), ys = projected.map(p => p.y);
  const west = Math.min(...xs), east = Math.max(...xs);
  const north = Math.min(...ys), south = Math.max(...ys);
  const tile = 256;
  // Fit markers between the floating filters and attribution, but draw tiles edge to edge.
  const bottomInset = 16;
  const usableHeight = height - topInset - bottomInset;
  let z = 18;
  while (z > 1 && ((east - west) * tile * 2 ** z > width - 64 ||
    (south - north) * tile * 2 ** z > usableHeight - 64)) z--;

  const world = tile * 2 ** z;
  const left = Math.round((west + east) * world / 2 - width / 2);
  const top = Math.round((north + south) * world / 2 - usableHeight / 2) - topInset;
  const targets = projected.map(p => ({ x: Math.round(p.x * world - left), y: Math.round(p.y * world - top) }));
  const tiles = [];
  for (let x = Math.floor(left / tile); x * tile < left + width; x++) {
    for (let y = Math.floor(top / tile); y * tile < top + height; y++) {
      tiles.push({ x: x * tile - left, y: y * tile - top, url: `https://tile.openstreetmap.org/${z}/${x}/${y}.png` });
    }
  }
  return { tiles, targets, pins: separate(targets, width, height, topInset) };
}

type Pixel = { x: number; y: number };

// Keep the station fixed. When markers would overlap, use the closest free
// position on an expanding ring and draw a connector to the original point.
function separate(targets: Pixel[], width: number, height: number, topInset: number) {
  const pins: Pixel[] = [];
  for (const target of targets) {
    const clear = (x: number, y: number) => pins.every(p => Math.hypot(x - p.x, y - p.y) >= 38);
    let pin = target;
    if (!clear(pin.x, pin.y)) {
      search: for (let radius = 4; radius <= Math.max(width, height); radius += 4) {
        const steps = Math.ceil(radius * Math.PI / 3);
        for (let i = 0; i < steps; i++) {
          const angle = i * Math.PI * 2 / steps;
          const x = target.x + Math.round(radius * Math.cos(angle));
          const y = target.y + Math.round(radius * Math.sin(angle));
          if (x >= 28 && x <= width - 28 && y >= topInset + 28 && y <= height - 44 && clear(x, y)) {
            pin = { x, y };
            break search;
          }
        }
      }
    }
    pins.push(pin);
  }
  return pins;
}

export type MapPlace = Idea & { type: VenueType; venue: NonNullable<Idea['venue']> };
