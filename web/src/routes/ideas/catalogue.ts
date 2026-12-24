import { ideaSections, ideaStations, type VenueType } from '../../lib/labels';
import type { MapPlace } from './stationView';
import directory from './directory.json' with { type: 'json' };

// The station is a way to reach a venue. Its feedback ID is shared by all walks.
export const catalogue = new Map<string, MapPlace[]>(Object.keys(ideaStations).map(name => [name, []]));

type Listing = Omit<MapPlace, 'venue'> & { venue: Omit<MapPlace['venue'], 'station' | 'walkMin'> };

function add(place: Listing, walks: Partial<Record<string, number>>) {
  for (const [station, walkMin] of Object.entries(walks)) {
    if (walkMin === undefined) continue;
    catalogue.get(station)!.push({ ...place, venue: { ...place.venue, station, walkMin } });
  }
}

const extra: Record<string, Record<string, number>> = directory.additionalWalks;
for (const { id: type, items } of ideaSections) {
  if (type === 'rules') continue;
  for (const item of items) {
    const venue = item.venue!;
    add({ ...item, type, venue }, { ...extra[item.id], [venue.station]: venue.walkMin });
  }
}

for (const { id, title, address, point, type, rating, walks } of directory.places) {
  add({ id, title, type: type as VenueType, text: '',
    venue: { address, point: [point[0], point[1]], rating }
  }, walks);
}

for (const places of catalogue.values()) {
  places.sort((a, b) => a.venue.walkMin - b.venue.walkMin || a.title.localeCompare(b.title));
}
