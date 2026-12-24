import type { Idea, Point, VenueType } from '$lib/labels';

// Measure the remaining tenths below five on a log scale. A tenth takes up
// more of the ring near five stars, with a finite, full ring at exactly five.
export function ratingFraction(stars: number) {
  const gap = 5 - Math.max(0, Math.min(5, stars));
  return 1 - Math.log1p(10 * gap) / Math.log1p(50);
}

function project([lat, lon]: Point) {
  return {
    x: (lon + 180) / 360,
    y: (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2
  };
}

// North-up Web Mercator. Fit the station's full catalogue, then apply the
// gesture to that frame so a filter never changes the streets in view.
export function stationView(points: Point[], width: number, height: number, topInset = 0,
  transform = { k: 1, x: 0, y: 0 }, coverage = points, standalone: boolean[] = []) {
  const projected = coverage.map(project);
  const xs = projected.map(p => p.x), ys = projected.map(p => p.y);
  const west = Math.min(...xs), east = Math.max(...xs);
  const north = Math.min(...ys), south = Math.max(...ys);
  // Leave room at the bottom for attribution and zoom buttons.
  const usableHeight = height - topInset - 36;
  let fitZoom = 18;
  while (fitZoom > 1 && ((east - west) * 256 * 2 ** fitZoom > width - 64 ||
    (south - north) * 256 * 2 ** fitZoom > usableHeight - 64)) fitZoom--;

  const { k, x, y } = transform;
  const z = Math.min(19, Math.round(fitZoom + Math.log2(k)));
  const world = 256 * 2 ** fitZoom * k;
  const tile = world / 2 ** z;
  const cx = width / 2, cy = topInset + usableHeight / 2;
  const left = Math.round((west + east) * world / 2 - (cx * k + x));
  const top = Math.round((north + south) * world / 2 - (cy * k + y));
  const projectedPins = points.map(project).map(p => ({ x: Math.round(p.x * world - left), y: Math.round(p.y * world - top) }));
  const tiles = [];
  for (let tx = Math.floor(left / tile); tx * tile < left + width; tx++) {
    for (let ty = Math.floor(top / tile); ty * tile < top + height; ty++) {
      tiles.push({ x: Math.round(tx * tile) - left, y: Math.round(ty * tile) - top,
        url: `https://tile.openstreetmap.org/${z}/${tx}/${ty}.png` });
    }
  }
  // Move the collision bounds with the map. Otherwise pins would stick to
  // the edges when dragging a group of overlapping venues past them.
  const centerX = cx * k + x, centerY = cy * k + y;
  const halfWidth = cx * Math.max(1, k), halfHeight = usableHeight / 2 * Math.max(1, k);
  // The station stays independent. Dense neighbourhoods share a zoomable
  // marker until there is room to display individual numbered venues.
  const groups: number[][] = [[0]];
  const targets = [projectedPins[0]];
  for (let i = 1; i < projectedPins.length; i++) {
    const { x, y } = projectedPins[i];
    if (projectedPins.length > 21 && (x < -90 || x > width + 90 || y < -90 || y > height + 90)) continue;
    const group = !standalone[i] && projectedPins.length > 21 && fitZoom + Math.log2(k) < 18
      ? targets.findIndex((p, j) => j > 0 && !standalone[groups[j][0]] && Math.hypot(x - p.x, y - p.y) < 45)
      : -1;
    if (group < 0) {
      targets.push(projectedPins[i]);
      groups.push([i]);
    } else {
      groups[group].push(i);
      const n = groups[group].length;
      targets[group].x += (x - targets[group].x) / n;
      targets[group].y += (y - targets[group].y) / n;
    }
  }
  const pins = separate(targets, {
    left: centerX - halfWidth + 28, right: centerX + halfWidth - 28,
    top: centerY - halfHeight + 28, bottom: centerY + halfHeight - 28
  });
  return { tiles, tileSize: Math.ceil(tile), fitZoom, targets, pins, groups };
}

type Pixel = { x: number; y: number };

// Keep the station fixed. When markers would overlap, use the closest free
// position on an expanding ring and draw a connector to the original point.
function separate(targets: Pixel[], bounds: { left: number; right: number; top: number; bottom: number }) {
  const pins: Pixel[] = [];
  for (const target of targets) {
    const clear = (x: number, y: number) => pins.every(p => Math.hypot(x - p.x, y - p.y) >= 38);
    let pin = target;
    if (!clear(pin.x, pin.y)) {
      search: for (let radius = 4; radius <= 200; radius += 4) {
        const steps = Math.ceil(radius * Math.PI / 3);
        for (let i = 0; i < steps; i++) {
          const angle = i * Math.PI * 2 / steps;
          const x = target.x + Math.round(radius * Math.cos(angle));
          const y = target.y + Math.round(radius * Math.sin(angle));
          if (x >= bounds.left && x <= bounds.right && y >= bounds.top &&
              y <= bounds.bottom && clear(x, y)) {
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
