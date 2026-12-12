import { createClockService } from '$lib/server/sim/service';
import type { ClockState } from '$lib/sim/clock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recomputeItinerary } from '$lib/server/recompute';
import { fixtureSchedule } from '../fixtures/loadFixture';

// Mutable state closed over by the mock factory (vi.hoisted runs before the mocks and the imports).
const clockSlot = vi.hoisted(() => ({ current: null as ReturnType<typeof createClockService> | null }));
vi.mock('$lib/server/sim/clock', () => ({ simulationClock: {
  readContext: () => clockSlot.current!.readContext(),
  withEventWrite: (...args: Parameters<ReturnType<typeof createClockService>['withEventWrite']>) => clockSlot.current!.withEventWrite(...args)
} }));
let simState: ClockState;
function enableSim(at = '2026-12-26T18:00:00.000Z') {
  simState = { runId: 'test', revision: 1, epochStart: at, wallStart: '2026-09-21T12:00:00.000Z',
    rate: 0, resumeRate: 1, serviceDate: '2026-12-26', source: 'timetable', recordingId: null,
    windowStart: '2026-12-25T06:00:00.000Z', windowEnd: '2026-12-28T06:00:00.000Z' };
  clockSlot.current = createClockService({ enabled: () => true, runId: () => 'test',
    read: async () => simState, write: async s => { simState = s; } });
  vi.setSystemTime(new Date('2026-09-21T12:00:00.000Z'));
}

const state = vi.hoisted(() => ({
  pending: false,
  revision: 'base',
  update: vi.fn(),
  itineraryError: null as { status: number; message: string } | null,
  startStation: '' as string,
  stops: [] as unknown[],
  checkins: [] as unknown[],
  /** The legs saved before this recompute: they say where the crew is. */
  oldLegs: [] as unknown[],
  created: [] as { collection: string; body: Record<string, unknown> }[]
}));

vi.mock('$lib/server/pb', () => ({
  adminPb: vi.fn(async () => ({
    createBatch(this: { collection: unknown }) { return { collection: this.collection, send: publish }; },
    filter: (_raw: string, params: Record<string, unknown>) => String(params.id),
    collection: (name: string) => ({
      getOne: async () => {
        if (state.itineraryError) throw Object.assign(new Error(state.itineraryError.message), { status: state.itineraryError.status });
        return { id: 'x', event_date: '2026-12-26', start_time: '11:00', status: 'locked', start_station: state.startStation,
          plan_revision: state.revision, legs_pending: state.pending };
      },
      update: state.update,
      getFullList: async () => (name === 'stops' ? state.stops : name === 'legs' ? state.oldLegs : []),
      getList: async () => ({ items: name === 'checkins' ? state.checkins : [] }),
      delete: async () => undefined,
      create: async (body: Record<string, unknown>) => { state.created.push({ collection: name, body }); return { id: `${name}1` }; }
    })
  }))
}));

vi.mock('$lib/server/metra', () => ({
  metra: { getSchedule: vi.fn(async () => ({ trips: [], stations: new Map(), calendars: [], exceptions: new Map(), routes: new Map() })) }
}));

const publish = vi.fn(async () => {});
const { metra } = await import('$lib/server/metra');

beforeEach(() => {
  clockSlot.current = createClockService({ enabled: () => false, runId: () => '',
    read: async () => { throw new Error('normal mode read clock'); }, write: async () => {} });
  state.itineraryError = null;
  state.pending = false;
  state.revision = 'base';
  state.update.mockClear();
  state.startStation = '';
  state.stops = [];
  state.checkins = [];
  state.oldLegs = [];
  state.created = [];
  vi.mocked(metra.getSchedule).mockClear();
});

describe('recomputeItinerary', () => {
  it('publishes pending legs against the revision it planned, leaving Save identities intact', async () => {
    state.pending = true;
    vi.mocked(metra.getSchedule).mockResolvedValueOnce(fixtureSchedule());
    await recomputeItinerary('aaaaaaaaaaaaaaa');
    expect(state.update).toHaveBeenCalledWith('aaaaaaaaaaaaaaa', { legs_base: 'base' });
  });

  it('resolves as a no-op when the itinerary is gone (cascade delete of a draft)', async () => {
    state.itineraryError = { status: 404, message: "The requested resource wasn't found." };

    await expect(recomputeItinerary('aaaaaaaaaaaaaaa')).resolves.toEqual({ legs: 0, impossible: 0, impossibleAhead: 0 });
    expect(metra.getSchedule).not.toHaveBeenCalled();
  });

  it('never emits an unhandled rejection when a fire-and-forget recompute fails', async () => {
    state.itineraryError = { status: 500, message: 'PocketBase is down' };
    const seen: unknown[] = [];
    const onUnhandled = (reason: unknown) => seen.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    recomputeItinerary('bbbbbbbbbbbbbbb'); // caller ignores the promise, as the internal endpoint does
    await new Promise((resolve) => setTimeout(resolve, 50));

    process.off('unhandledRejection', onUnhandled);
    expect(seen).toEqual([]);
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });

  it('still rejects for a caller that awaits it', async () => {
    state.itineraryError = { status: 500, message: 'PocketBase is down' };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(recomputeItinerary('ccccccccccccccc')).rejects.toThrow('PocketBase is down');
    errors.mockRestore();
  });
});

describe('recomputeItinerary with no anchor', () => {
  // Real "today" is the event day, 09:00 local, so the saved legs' clock can place the crew.
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-26T15:00:00.000Z')); });
  afterEach(() => { vi.useRealTimers(); });
  const sched = () => vi.mocked(metra.getSchedule).mockResolvedValue(fixtureSchedule());
  const legRows = () => state.created.filter((c) => c.collection === 'legs').map((c) => c.body);

  it('a recompute superseded by another direct edit is a no-op, other batch failures surface', async () => {
    sched();
    state.pending = true;
    const error = Object.assign(new Error('Batch failed'), { status: 400 });
    publish.mockImplementationOnce(async () => { state.revision = 'next'; throw error; });
    await expect(recomputeItinerary('ddddddddddddddd')).resolves.toEqual({ legs: 0, impossible: 0, impossibleAhead: 0 });
    publish.mockRejectedValueOnce(error);
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try { await expect(recomputeItinerary('ddddddddddddddd')).rejects.toThrow('Batch failed'); }
    finally { log.mockRestore(); }
  });

  it('a route deleted while the transaction is pending is a no-op', async () => {
    sched();
    publish.mockImplementationOnce(async () => {
      state.itineraryError = { status: 404, message: 'gone' };
      throw Object.assign(new Error('Batch failed'), { status: 400 });
    });
    await expect(recomputeItinerary('ddddddddddddddd')).resolves.toEqual({ legs: 0, impossible: 0, impossibleAhead: 0 });
  });

  it('a locked route on its event day plans from start_time even with a check-in row present', async () => {
    state.stops = [
      { id: 's2', order: 2, station_id: 'LAGRANGE', dwell_min: 60, walk_min: 5 },
      { id: 's3', order: 3, station_id: 'CUS', dwell_min: 60, walk_min: 4 }
    ];
    // A 14:40 check-in (the old anchor) would make this leg impossible (past BN4's 14:30).
    state.checkins = [{ stop: 's2', at: '2026-12-26T20:40:00.000Z', expand: { user: { is_admin: true } } }];
    sched();

    const result = await recomputeItinerary('ddddddddddddddd');

    expect(result.impossible).toBe(0);
    expect(legRows()[0]).toMatchObject({ kind: 'train', from_stop: 's2', to_stop: 's3', ready_at: '2026-12-26T18:25:00.000Z' });
  });

  const nowhere = [
    // A fake station id, absent from every trip in the fixture: its legs are impossible whatever the schedule.
    { id: 's1', order: 1, station_id: 'NOWHERE', dwell_min: 10, walk_min: 5 },
    { id: 's2', order: 2, station_id: 'LAGRANGE', dwell_min: 60, walk_min: 5 },
    { id: 's3', order: 3, station_id: 'CUS', dwell_min: 60, walk_min: 4 }
  ];
  // The saved legs: 09:00 local is when they say the crew is at s2.
  const savedAtS2 = [
    { from_stop: '', to_stop: 's1', kind: 'walk', arrive_at: '2026-12-26T13:00:00.000Z', depart_at: '2026-12-26T13:00:00.000Z' },
    { from_stop: 's1', to_stop: 's2', kind: 'train', arrive_at: '2026-12-26T14:00:00.000Z', depart_at: '2026-12-26T13:30:00.000Z' },
    { from_stop: 's2', to_stop: 's3', kind: 'train', arrive_at: '2026-12-26T22:00:00.000Z', depart_at: '2026-12-26T21:00:00.000Z' }
  ];

  it('with no position it counts only impossible legs from where the old legs put the crew', async () => {
    // s1 -> s2 is impossible and behind the crew (the crew is at s2 by the old legs); the opening
    // leg is impossible too (NOWHERE has no train) and also behind.
    state.stops = nowhere;
    state.oldLegs = savedAtS2;
    sched();

    const result = await recomputeItinerary('eeeeeeeeeeeeeee');

    expect(result.impossible).toBe(1); // s1 -> s2
    expect(result.impossibleAhead).toBe(0); // behind the crew: history
    expect(legRows().find((l) => l.from_stop === 's1')).toMatchObject({ kind: 'impossible', to_stop: 's2' });
  });

  it('a stop with no incoming old leg is never reached', async () => {
    // A new stop `sn` (no old leg touches it) sits between s1 and s2. Counted as reached it would
    // arrive at the start, drag the crew past s1, and hide s1 -> sn as history.
    state.stops = [
      { id: 's1', order: 1, station_id: 'LAGRANGE', dwell_min: 10, walk_min: 5 },
      { id: 'sn', order: 2, station_id: 'NOWHERE', dwell_min: 10, walk_min: 5 },
      { id: 's2', order: 3, station_id: 'CUS', dwell_min: 60, walk_min: 4 }
    ];
    vi.setSystemTime(new Date('2026-12-26T18:00:00.000Z')); // 12:00 local: the crew is at s1
    state.oldLegs = [
      { from_stop: 's1', to_stop: 's2', kind: 'train', arrive_at: '2026-12-26T20:00:00.000Z', depart_at: '2026-12-26T19:00:00.000Z' }
    ];
    sched();

    const result = await recomputeItinerary('fffffffffffffff');

    expect(result.impossible).toBe(2); // s1 -> sn and sn -> s2
    expect(result.impossibleAhead).toBe(2); // the crew is at s1: both are still ahead
  });

  it('a position passed in sets the boundary and the count is over the freshly planned legs', async () => {
    state.stops = nowhere;
    state.oldLegs = savedAtS2; // by these the crew is at s2 and the count would be 0
    sched();

    const atS1 = await recomputeItinerary('ggggggggggggggg', undefined, { position: { stopId: 's1', source: 'clock' } });
    expect(atS1.impossibleAhead).toBe(1); // s1 -> s2, newly planned, is from the position on
    const atS3 = await recomputeItinerary('hhhhhhhhhhhhhhh', undefined, { position: { stopId: 's3', source: 'clock' } });
    expect(atS3.impossibleAhead).toBe(0);
    const offDay = await recomputeItinerary('iiiiiiiiiiiiiii', undefined, { position: null });
    expect(offDay.impossibleAhead).toBe(1); // null position: every impossible leg counts
  });
});


it('leases autonomous recompute through publication across simulated midnight', async () => {
  enableSim('2026-12-27T05:59:59.000Z');
  vi.mocked(metra.getSchedule).mockImplementationOnce(async () => {
    await expect(clockSlot.current!.change(1, { action: 'seek', at: '2026-12-27T06:00:00.000Z' })).rejects.toMatchObject({ status: 409 });
    return fixtureSchedule();
  });
  await recomputeItinerary('midnight');
  expect(state.created.find(c => c.collection === 'event_log')?.body.at).toBe(simState.epochStart);
  await expect(clockSlot.current!.change(1, { action: 'seek', at: '2026-12-27T06:00:00.000Z' })).resolves.toMatchObject({ revision: 2 });
});
it('rejects an obsolete supplied recompute context without publishing', async () => {
  enableSim();
  const context = await clockSlot.current!.readContext();
  await clockSlot.current!.change(1, { action: 'pause' });
  await expect(recomputeItinerary('obsolete', context)).rejects.toMatchObject({ status: 409 });
  expect(state.created).toEqual([]);
});

it('writes the opening leg with an empty from_stop when the route has a start station', async () => {
  vi.mocked(metra.getSchedule).mockResolvedValueOnce(fixtureSchedule());
  state.startStation = 'NAPERVILLE';
  state.stops = [{ id: 's1', order: 1, station_id: 'LAGRANGE', dwell_min: 60, walk_min: 5 }];
  await recomputeItinerary('aaaaaaaaaaaaaaa');
  const legs = state.created.filter((c) => c.collection === 'legs').map((c) => c.body);
  expect(legs).toHaveLength(2); // the opening leg and the run home
  expect(legs[0]).toMatchObject({ from_stop: '', to_stop: 's1', kind: 'train' });
  expect(legs[1]).toMatchObject({ from_stop: 's1', to_stop: '' });
  // The run home carries choices (BN1 and BN3 from La Grange), but they are never persisted.
  for (const leg of legs) expect(leg).not.toHaveProperty('choices');
});

it('stores why a run home is impossible in the leg row', async () => {
  vi.mocked(metra.getSchedule).mockResolvedValueOnce(fixtureSchedule());
  state.startStation = 'LAGRANGE';
  state.stops = [{ id: 's1', order: 1, station_id: 'LAGRANGE', dwell_min: 900, walk_min: 5 }];
  await recomputeItinerary('aaaaaaaaaaaaaaa');
  const legs = state.created.filter((c) => c.collection === 'legs').map((c) => c.body);
  expect(legs[1]).toMatchObject({ to_stop: '', kind: 'impossible', reason: 'after_midnight' });
  expect(legs[0]).toMatchObject({ reason: '' });
});

it('stores when the last train home gets in on an impossible run home, and nothing on a possible leg', async () => {
  vi.mocked(metra.getSchedule).mockResolvedValueOnce(fixtureSchedule());
  state.startStation = 'OTC';
  state.stops = [{ id: 's1', order: 1, station_id: 'WHEATON', dwell_min: 590, walk_min: 4 }];
  await recomputeItinerary('aaaaaaaaaaaaaaa');
  const legs = state.created.filter((c) => c.collection === 'legs').map((c) => c.body);
  // On the platform at 23:28, after UW8 left; it is the last train from Wheaton, into Ogilvie at 23:35 Chicago.
  expect(legs[1]).toMatchObject({ to_stop: '', kind: 'impossible', last_home_at: '2026-12-27T05:35:00.000Z' });
  expect(legs[0]).toMatchObject({ kind: 'train', last_home_at: '' });
});

afterEach(() => { vi.useRealTimers(); });
