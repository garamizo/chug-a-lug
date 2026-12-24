"""Build the public BNSF directory offline from a Geofabrik Illinois OSM extract."""
from collections import defaultdict
import heapq
import json
import math
from pathlib import Path
import re
import subprocess
import sys
import unicodedata

ROOT = Path(__file__).resolve().parents[1]
MAX_WALK = 2400  # metres at 80 m/min for 30 minutes
RESTRICTED = {'no', 'private', 'customers', 'permit', 'delivery'}


def category(tags):
    if tags.get('access') in {'no', 'private'} or tags.get('disused') == 'yes':
        return None
    kind = tags.get('amenity')
    if kind in {'pub', 'bar', 'biergarten', 'nightclub'} or tags.get('microbrewery') == 'yes':
        return 'drinks'
    if kind in {'restaurant', 'cafe', 'fast_food', 'food_court', 'ice_cream'}:
        return 'food'
    if (kind in {'cinema', 'theatre', 'arts_centre', 'music_venue', 'planetarium', 'casino'}
            or tags.get('tourism') in {'attraction', 'gallery', 'museum', 'zoo', 'aquarium', 'viewpoint', 'theme_park'}
            or tags.get('leisure') in {'amusement_arcade', 'bowling_alley', 'escape_game', 'miniature_golf',
                                       'ice_rink', 'park', 'trampoline_park', 'adult_gaming_centre', 'water_park'}):
        return 'activity'
    return None


def walkable(tags):
    if tags.get('foot', tags.get('access')) in RESTRICTED or tags.get('area') == 'yes':
        return False
    if tags.get('foot') in {'yes', 'designated', 'permissive'}:
        return True
    return tags.get('highway') in {
        'footway', 'path', 'steps', 'pedestrian', 'living_street', 'residential', 'service',
        'unclassified', 'track', 'tertiary', 'secondary', 'primary', 'tertiary_link',
        'secondary_link', 'primary_link', 'crossing', 'corridor'
    }


def minutes(distance):
    return max(1, math.ceil(distance / 80)) if distance <= MAX_WALK else None


def walking_distances(graph, start):
    best = {start: 0}
    todo = [(0, str(start), start)]
    while todo:
        cost, _, node = heapq.heappop(todo)
        if cost > best[node]:
            continue
        for other, length in graph[node].items():
            new = cost + length
            if new <= MAX_WALK and new < best.get(other, math.inf):
                best[other] = new
                heapq.heappush(todo, (new, str(other), other))
    return best


def normal(name):
    text = unicodedata.normalize('NFKD', name.lower()).removeprefix('the ')
    text = text.replace('&', 'and').replace('theater', 'theatre')
    # Alternate spellings and names used at the same sites in this corridor.
    aliases = {
        'petit vie': 'petite vie', 'paramount arts center': 'paramount theatre',
        'kama indian bistro': 'kama', 'museums at lisle station park': 'museum at lisle station park',
        'pilsen arts and community house': 'pilsen arts community house',
        'bongiorno’s italian deli and pizzeria': "bongiorno's cucina italiana and pizzeria",
    }
    return re.sub('[^a-z0-9]', '', aliases.get(text, text))


def duplicate(a, b, distance):
    if distance > 90:
        return False
    a, b = sorted((normal(a), normal(b)), key=len)
    return a == b or (distance < 60 and len(a) >= 6 and b.startswith(a))


def xy(point):
    # Local equirectangular projection around the Chicago corridor, in metres.
    lat, lon = point
    return ((lon + 88) * 83000, (lat - 41.8) * 111100)


def extract(source):
    import osmium
    data = osmium.FileProcessor(source).with_locations('sparse_mem_array')
    venue_keys = ('amenity', 'tourism', 'leisure', 'microbrewery')
    data.with_areas(osmium.filter.KeyFilter(*venue_keys))
    data.with_filter(osmium.filter.KeyFilter('highway', *venue_keys))
    edges = {}
    venues = []
    for obj in data:
        if obj.is_area() and not obj.from_way():
            points = [(n.lat, n.lon) for ring in obj.outer_rings() for n in ring if n.location.valid()]
            if not points:
                continue
            point = tuple((min(axis) + max(axis)) / 2 for axis in zip(*points))
        elif obj.is_node():
            point = (obj.location.lat, obj.location.lon)
        elif obj.is_way() and obj.nodes and obj.nodes[0].location.valid():
            point = (obj.nodes[0].lat, obj.nodes[0].lon)
        else:
            continue
        if not (41.725 < point[0] < 41.915 and -88.36 < point[1] < -87.59):
            continue
        tags = dict(obj.tags)
        if obj.is_way() and tags.get('highway') and walkable(tags):
            prev = None
            for node in obj.nodes:
                if not node.location.valid():
                    prev = None
                    continue
                spot = xy((node.lat, node.lon))
                if prev and prev[1] != spot:
                    edges[prev[0], node.ref] = (prev[1], spot)
                prev = node.ref, spot

        kind = category(tags)
        if not kind or not tags.get('name', '').strip():
            continue
        if obj.is_way():
            points = [(n.lat, n.lon) for n in obj.nodes if n.location.valid()]
            point = tuple((min(axis) + max(axis)) / 2 for axis in zip(*points))
        address = ' '.join(tags[k] for k in ('addr:housenumber', 'addr:street') if k in tags)
        if address and tags.get('addr:city'):
            address += ', ' + tags['addr:city']
        ref = f'r{obj.orig_id()}' if obj.is_area() else f'{obj.type_str()}{obj.id}'
        venues.append(dict(id=f'osm-{ref}', title=tags['name'].strip(),
                           point=[round(v, 7) for v in point], address=address, type=kind))
    return data.header.get('osmosis_replication_timestamp'), edges, venues


def connect(edges, locations):
    """Snap to edges of the connected network. Split at projections, including the last metres."""
    import shapely
    graph = defaultdict(dict)
    for a, b in edges:
        graph[a][b] = graph[b][a] = 0
    # Avoid attaching a venue to an isolated driveway or indoor corridor.
    remaining = set(graph)
    main = set()
    while remaining:
        queue = [remaining.pop()]
        for a in queue:
            for b in graph[a]:
                if b in remaining:
                    remaining.remove(b)
                    queue.append(b)
        if len(queue) > len(main):
            main = set(queue)
    graph.clear()
    keys = [pair for pair in edges if pair[0] in main]
    lines = shapely.linestrings([edges[k] for k in keys])
    tree = shapely.STRtree(lines)
    split = defaultdict(list)
    for i, (key, point) in enumerate(locations.items(), 1):
        pin = shapely.Point(xy(point))
        segment = tree.nearest(pin)
        line = lines[segment]
        gap = line.distance(pin)
        if gap > 160:
            continue
        split[segment].append((line.project(pin), -i))
        graph[-i][key] = graph[key][-i] = gap
    for i, ((a, b), length) in enumerate(zip(keys, shapely.length(lines))):
        last = 0
        for offset, node in sorted(split.get(i, [])) + [(length, b)]:
            graph[a][node] = graph[node][a] = offset - last
            last, a = offset, node
    return graph


def unique(places, curated):
    cells = defaultdict(list)
    for item in curated + sorted(places, key=lambda p: (not p['address'], p['id'])):
        x, y = xy(item['point'])
        i, j = int(x // 150), int(y // 150)
        house = re.match(r'\d+', item['address'])
        number = house.group() if house else ''
        if any(duplicate(name, item['title'], math.hypot(x - a, y - b))
               and (not number or not other or number == other
                    or math.hypot(x - a, y - b) < 10 or len(normal(name)) > 18)
               for dx in (-1, 0, 1) for dy in (-1, 0, 1)
               for name, other, a, b in cells[i + dx, j + dy]):
            continue
        cells[i, j].append((item['title'], number, x, y))
        if item['id'].startswith('osm-'):
            yield item


def shortlist(candidates, walks):
    """Limit only busy stations, before publishing any of the additional walks."""
    if len(candidates) <= 100:
        return {place['id'] for place in candidates}

    def rank(place):
        rating = place.get('rating')
        return (rating is None, -(rating or 0), walks[place['id']], place['title'].casefold(), place['id'])

    groups = defaultdict(list)
    for place in candidates:
        groups[place['type']].append(place)
    return {place['id'] for group in groups.values() for place in sorted(group, key=rank)[:33]}


def build(source):
    config = json.loads(subprocess.check_output([
        'node', '--experimental-strip-types', '--input-type=module', '-e',
        """import {ideaStations, ideaSections} from './web/src/lib/labels.ts';
        console.log(JSON.stringify({stations:ideaStations, curated:ideaSections.slice(1)
          .flatMap(s=>s.items.map(({id,title,venue})=>({id,title,type:s.id,...venue})))}));"""
    ], cwd=ROOT))
    stations, curated = config['stations'], config['curated']
    timestamp, edges, raw = extract(source)
    print(timestamp, len(edges), 'street segments,', len(raw), 'candidates', flush=True)
    venues = list(unique(raw, curated))
    locations = {**stations, **{v['id']: v['point'] for v in venues + curated}}
    graph = connect(edges, locations)
    walks = defaultdict(dict)
    for station in stations:
        distances = walking_distances(graph, station)
        assert len(distances) > 1, f'{station} disconnected'
        times = {key: minutes(distance) for key, distance in distances.items()
                 if isinstance(key, str) and key not in stations}
        # The original picks already have verified walks from their home station.
        original = {v['id']: v['walkMin'] for v in curated if v['station'] == station}
        times.update(original)
        selected = shortlist([v for v in curated + venues if v['id'] in times], times)
        assert original.keys() <= selected, f'Review original picks for {station} before publishing'
        if len(times) > 100:
            print(station, len(times), '->', len(selected))
        for key in selected:
            walks[key][station] = times[key]
    entries = [dict(v, rating=None, walks=walks[v['id']]) for v in venues if walks[v['id']]]
    extra = {}
    for v in curated:
        other = walks[v['id']]
        other.pop(v['station'], None)
        if other:
            extra[v['id']] = other
    assert entries and len(stations) == 26
    print(len(entries), 'new venues;', len(extra), 'existing venues served by multiple stations')
    meta = dict(source='© OpenStreetMap contributors', license='https://opendatacommons.org/licenses/odbl/1-0/',
                timestamp=timestamp, additionalWalks=extra)
    dump = lambda obj: json.dumps(obj, ensure_ascii=False, separators=(',', ':'))
    directory = dump(meta)[:-1] + ',"places":[\n' + ',\n'.join(map(dump, entries)) + '\n]}\n'
    (ROOT / 'web/src/routes/ideas/directory.json').write_text(directory)
    ids = sorted(v['id'] for v in entries)
    (ROOT / 'pocketbase/pb_hooks/ideaDirectory.js').write_text(
        '// Generated by scripts/idea_directory.py from OpenStreetMap (ODbL 1.0).\nmodule.exports = [\n' +
        ',\n'.join('  ' + ','.join(map(dump, ids[i:i+8])) for i in range(0, len(ids), 8)) + '\n]\n')


if __name__ == '__main__':
    build(sys.argv[1])
