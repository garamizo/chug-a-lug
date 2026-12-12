import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { loginToken, patch, post, del, get } from './setup';

type Hit = { contentType?: string; method: string; url: string; secret: string | null };
const hits: Hit[] = [];
let server: Server;
let crew: { token: string; id: string };
// While set, every callback for `watch.itinerary` reads its stops before answering: the minutes the
// recompute would plan from at that moment.
const watch: { itinerary: string; seen: number[][] } = { itinerary: '', seen: [] };

beforeAll(async () => {
  server = createServer(async (req, res) => {
    hits.push({ contentType: req.headers['content-type'], method: req.method ?? '', url: req.url ?? '', secret: (req.headers['x-internal-secret'] as string) ?? null });
    if (watch.itinerary && req.url?.includes(watch.itinerary)) {
      const list = await (await get(`/api/collections/stops/records?sort=order&filter=${encodeURIComponent(`itinerary="${watch.itinerary}"`)}`, crew.token)).json();
      watch.seen.push(list.items.map((s: { dwell_min: number }) => s.dwell_min));
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"legs":0,"impossible":0}');
  });
  await new Promise<void>((resolve) => server.listen(18095, '127.0.0.1', resolve));
  crew = await loginToken('Recompute Crew');
});

afterAll(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });

describe('recompute trigger', () => {
  it('posts to the web server with the shared secret after stop writes and schedule edits', async () => {
    const it = await (await post('/api/collections/itineraries/records', { title: 'Trigger' }, crew.token)).json();
    const forThis = () => hits.filter((h) => h.url.includes(it.id));
    hits.length = 0;
    const stop = await (await post('/api/collections/stops/records', { itinerary: it.id, name: 'A', station_id: 'OTC' }, crew.token)).json();
    expect(forThis()).toHaveLength(1);
    expect(forThis()[0]).toEqual({ contentType: 'application/json', method: 'POST', url: `/api/internal/recompute?itinerary=${it.id}`, secret: 'hooks-test-secret' });
    await patch(`/api/collections/stops/records/${stop.id}`, { dwell_min: 45 }, crew.token);
    await del(`/api/collections/stops/records/${stop.id}`, crew.token);
    expect(forThis()).toHaveLength(3);
    hits.length = 0;
    await patch(`/api/collections/itineraries/records/${it.id}`, { title: 'Renamed' }, crew.token);
    expect(forThis()).toHaveLength(0);
    await patch(`/api/collections/itineraries/records/${it.id}`, { start_time: '12:30' }, crew.token);
    expect(forThis()).toHaveLength(1);
    await patch(`/api/collections/itineraries/records/${it.id}`, { start_station: 'AURORA', start_station_name: 'Aurora' }, crew.token);
    expect(forThis()).toHaveLength(2);
  });

  it('a station edit batch is seen only before or after, never half-applied', async () => {
    const it = await (await post('/api/collections/itineraries/records', { title: 'Batch Station' }, crew.token)).json();
    const stop = async (order: number, dwell_min: number) => (await (await post('/api/collections/stops/records',
      { itinerary: it.id, order, name: `Bar ${order}`, station_id: 'LAGRANGE', dwell_min, walk_min: 2 }, crew.token)).json()).id as string;
    const a = await stop(1, 30), b = await stop(2, 30);
    watch.itinerary = it.id; watch.seen = [];
    const batch = (requests: unknown[]) => post('/api/batch', { requests }, crew.token);
    // A typed 50 at the first place, the last place taking what is left: one transaction.
    const ok = await batch([
      { method: 'PATCH', url: `/api/collections/stops/records/${a}`, body: { dwell_min: 50 } },
      { method: 'PATCH', url: `/api/collections/stops/records/${b}`, body: { dwell_min: 10 } }
    ]);
    expect(ok.status, await ok.clone().text()).toBe(200);
    expect(watch.seen.length).toBeGreaterThan(0);
    for (const seen of watch.seen) expect([[30, 30], [50, 10]]).toContainEqual(seen);
    expect(watch.seen.at(-1)).toEqual([50, 10]);
    // A batch with one bad write writes nothing, so nothing is recomputed from it.
    watch.seen = [];
    const refused = await batch([
      { method: 'PATCH', url: `/api/collections/stops/records/${a}`, body: { dwell_min: 20 } },
      { method: 'PATCH', url: `/api/collections/stops/records/${b}`, body: { dwell_min: 9999 } }
    ]);
    expect(refused.status).toBe(400);
    expect(watch.seen).toEqual([]);
    const after = await (await get(`/api/collections/stops/records?sort=order&filter=${encodeURIComponent(`itinerary="${it.id}"`)}`, crew.token)).json();
    expect(after.items.map((s: { dwell_min: number }) => s.dwell_min)).toEqual([50, 10]);
    watch.itinerary = '';
  });
});
