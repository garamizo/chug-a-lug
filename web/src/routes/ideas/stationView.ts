import type { Point } from '$lib/labels';

// North-up Web Mercator. One fixed close-up lets people scroll the page over the
// map without accidentally panning it or losing the train station.
export function stationView(points: Point[], width: number, height: number) {
  const projected = points.map(([lat, lon]) => ({
    x: (lon + 180) / 360,
    y: (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2
  }));
  const xs = projected.map(p => p.x), ys = projected.map(p => p.y);
  const west = Math.min(...xs), east = Math.max(...xs);
  const north = Math.min(...ys), south = Math.max(...ys);
  const tile = 256;
  // Reserve enough space below the bottom pin for the attribution link.
  const bottomInset = 16;
  let z = 18;
  while (z > 1 && ((east - west) * tile * 2 ** z > width - 64 ||
    (south - north) * tile * 2 ** z > height - 64 - bottomInset)) z--;

  const world = tile * 2 ** z;
  const left = Math.round((west + east) * world / 2 - width / 2);
  const top = Math.round((north + south) * world / 2 - (height - bottomInset) / 2);
  const pins = projected.map(p => ({ x: Math.round(p.x * world - left), y: Math.round(p.y * world - top) }));
  const tiles = [];
  for (let x = Math.floor(left / tile); x * tile < left + width; x++) {
    for (let y = Math.floor(top / tile); y * tile < top + height; y++) {
      tiles.push({ x: x * tile - left, y: y * tile - top, url: `https://tile.openstreetmap.org/${z}/${x}/${y}.png` });
    }
  }
  return { tiles, pins };
}

export type MapPlace = {
  id: string; title: string; type: string;
  station: string; point: Point; rating: number; walkMin: number;
};
export type Filters = { maxWalk: number; rating: number; type: string };
