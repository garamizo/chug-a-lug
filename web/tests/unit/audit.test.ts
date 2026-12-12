import { afterEach, expect, it, vi } from 'vitest';
import { tmpdir } from 'node:os';
import { createStaticLoader } from '$lib/server/metra/static';
import { plannerStations } from '$lib/lineMap';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { localToUtc, minutesOfDay } from '$lib/time';
import { consumeBudget } from '$lib/server/places/budget';
import { currentRouteId } from '$lib/server/currentRoute';
const temps: string[] = [];
function temporary() {
  const path = mkdtempSync(tmpdir() + '/audit-');
  temps.push(path);
  return path;
}
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const mocks = vi.hoisted(() => ({ getOne: vi.fn(), getFullList: vi.fn(), getList: vi.fn() }));
vi.mock('$lib/pb', () => ({ pb: { collection: () => mocks } }));
const { resolveCurrentRoute } = await import('$lib/live/route');
it.each([429, 503])('both resolvers preserve the selection on a settings failure (%i)', async status => {
  const a = { id: 'A', status: 'locked' },
    b = { id: 'B', status: 'locked' };
  mocks.getOne.mockResolvedValue({ expand: { current_itinerary: a } });
  mocks.getFullList.mockResolvedValue([b, a]);
  mocks.getList.mockResolvedValue({ items: [b] });
  const server = { collection: () => mocks } as never;
  expect(await currentRouteId(server)).toBe('A');
  expect((await resolveCurrentRoute())?.id).toBe('A');
  mocks.getOne.mockRejectedValue({ status });
  await expect(currentRouteId(server)).rejects.toMatchObject({ status });
  await expect(resolveCurrentRoute()).rejects.toMatchObject({ status });
});
it('new publication with broken bytes protects persisted cache even after remote recovery', async () => {
  const dataDir = temporary(),
    bytes = readFileSync('tests/fixtures/gtfs.zip');
  let version = 'one',
    bad = false,
    tried = 0;
  const cfg = {
    dataDir,
    refreshMs: 0,
    url: 'z',
    publishedUrl: 'v',
    fetchImpl: async (url: unknown) => {
      if (url === 'v') return new Response(version);
      tried++;
      return new Response(bad ? 'invalid' : bytes);
    }
  };
  const loader = createStaticLoader(cfg);
  const original = await loader.getSchedule();
  version = 'two';
  bad = true;
  expect(await loader.getSchedule()).toBe(original);
  bad = false;
  tried = 0;
  await expect(createStaticLoader(cfg).getSchedule()).resolves.toMatchObject({ trips: original.trips });
  expect(tried).toBe(1);
});
it('bad budget json blocks consumption', async () => {
  const dir = temporary();
  expect(await consumeBudget(dir, 'photos', 1)).toBe(true);
  expect(await consumeBudget(dir, 'photos', 1)).toBe(false);
  writeFileSync(dir + '/places/budget.json', '{');
  expect(await consumeBudget(dir, 'photos', 1)).toBe(false);
});
it('local noon is stable on transition days', () => {
  expect(['2026-03-08', '2026-11-01', '2026-12-26'].map((d) => minutesOfDay(d, localToUtc(d, 720)))).toEqual([
    720, 720, 720
  ]);
});

it('repairs a corrupt cache even with a matching publication marker', async () => {
  const dataDir = temporary();
  const bytes = readFileSync('tests/fixtures/gtfs.zip');
  const fetchImpl = vi.fn(async (url: unknown) => new Response(url === 'z' ? bytes : 'current'));
  const cfg = { dataDir, url: 'z', publishedUrl: 'v', fetchImpl };
  await createStaticLoader(cfg).getSchedule();
  writeFileSync(dataDir + '/gtfs/schedule.zip', 'damaged');
  fetchImpl.mockClear();
  expect((await createStaticLoader(cfg).getSchedule()).trips.length).toBeGreaterThan(0);
  expect(fetchImpl).toHaveBeenCalledWith('z');
});

it('shares one monthly text search limit across simultaneous callers', async () => {
  const dir = temporary();
  const spend = () => consumeBudget(dir, 'search', 1);
  expect(await Promise.all([spend(), spend()])).toEqual([true, false]);
  writeFileSync(dir + '/places/budget.json', JSON.stringify({ month: '2020-12', search: 10 }));
  expect(await spend()).toBe(true);
});

it.each(['missing line', 'missing stations', 'invalid times', 'invalid service date'])('keeps BNSF usable across a restart after a partial feed (%s)', async defect => {
  const { unzipSync, zipSync, strFromU8, strToU8 } = await import('fflate');
  const dataDir = temporary();
  const good = readFileSync('tests/fixtures/gtfs.zip');
  const files = unzipSync(good);
  if (defect === 'missing line') {
    files['trips.txt'] = strToU8(strFromU8(files['trips.txt']).split('\n').filter(row => !row.startsWith('BNSF,')).join('\n'));
  } else if (defect === 'missing stations') {
    files['stops.txt'] = strToU8('stop_id,stop_name,stop_lat,stop_lon\nOTC,Ogilvie,41,-87\n');
  } else if (defect === 'invalid times') {
    files['stop_times.txt'] = strToU8(strFromU8(files['stop_times.txt']).replace(/\d+:\d+:\d+/g, 'invalid'));
  } else {
    delete files['calendar.txt'];
    files['calendar_dates.txt'] = strToU8('service_id,date,exception_type\nA2A,20260230,1\n');
  }
  const partial = zipSync(files);
  let version = 'one';
  const cfg = {
    dataDir, refreshMs: 0, url: 'z', publishedUrl: 'v',
    fetchImpl: async (url: unknown) => new Response(url === 'v' ? version : version === 'one' ? good : partial)
  };
  const loader = createStaticLoader(cfg);
  const original = await loader.getSchedule();
  version = 'two';
  expect(await loader.getSchedule()).toBe(original);
  const cold = createStaticLoader(cfg);
  const restored = await cold.getSchedule();
  expect(cold.status()).toMatchObject({ source: 'cache', publishedAt: 'one' });
  expect(plannerStations(restored.lines).length).toBeGreaterThan(1);
});

it('a timetable whose trips run on no service day does not replace the good one', async () => {
  const { unzipSync, zipSync } = await import('fflate');
  const dataDir = temporary();
  const good = readFileSync('tests/fixtures/gtfs.zip');
  const files = unzipSync(good);
  delete files['calendar.txt'];
  delete files['calendar_dates.txt'];
  const noService = zipSync(files);
  let version = 'one';
  const cfg = {
    dataDir, refreshMs: 0, url: 'z', publishedUrl: 'v',
    fetchImpl: async (url: unknown) => new Response(url === 'v' ? version : version === 'one' ? good : noService)
  };
  const loader = createStaticLoader(cfg);
  const original = await loader.getSchedule();
  version = 'two';
  expect(await loader.getSchedule()).toBe(original);
  expect(readFileSync(dataDir + '/gtfs/schedule.zip').equals(good)).toBe(true);
});

it('a timetable whose only service day is cancelled does not replace the good one', async () => {
  const { unzipSync, zipSync, strFromU8, strToU8 } = await import('fflate');
  const dataDir = temporary();
  const good = readFileSync('tests/fixtures/gtfs.zip');
  const files = unzipSync(good);
  const ids = strFromU8(files['calendar.txt']).trim().split('\n').slice(1).map((row) => row.split(',')[0]);
  const exceptionIds = strFromU8(files['calendar_dates.txt']).trim().split('\n').slice(1).map((row) => row.split(',')[0]);
  // Monday-only services valid on one Monday, each cancelled on that Monday.
  files['calendar.txt'] = strToU8('service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
    ids.map((id) => `${id},1,0,0,0,0,0,0,20261207,20261207`).join('\n') + '\n');
  files['calendar_dates.txt'] = strToU8('service_id,date,exception_type\n' +
    [...new Set([...ids, ...exceptionIds])].map((id) => `${id},20261207,2`).join('\n') + '\n');
  const cancelled = zipSync(files);
  let version = 'one';
  const cfg = {
    dataDir, refreshMs: 0, url: 'z', publishedUrl: 'v',
    fetchImpl: async (url: unknown) => new Response(url === 'v' ? version : version === 'one' ? good : cancelled)
  };
  const loader = createStaticLoader(cfg);
  const original = await loader.getSchedule();
  version = 'two';
  expect(await loader.getSchedule()).toBe(original);
});
