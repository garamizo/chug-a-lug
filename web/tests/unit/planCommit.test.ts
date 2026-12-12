import { closingPassed } from '$lib/live/closingTime';
import { computeLegs } from '$lib/server/plan';
import { createClockService } from '$lib/server/sim/service';
import type { ClockState } from '$lib/sim/clock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureSchedule } from '../fixtures/loadFixture';
import { copy } from '../../src/lib/labels';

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
  user: { id: 'u1', is_admin: true },
  itinerary: { id: 'itinerary000001', status: 'locked', event_date: '2026-12-26', start_time: '11:00' } as Record<string, unknown>,
  /** What the database holds for this itinerary right now. */
  persisted: ['s2', 's3'] as string[],
  /** The saved legs the crew's position comes from. By default the crew is at s2 at 12:00 local. */
  savedLegs: [] as Record<string, unknown>[],
  writes: [] as { op: string; collection: string; id?: string; body?: Record<string, unknown> }[],
  /** `${op}:${collection}:${id}` -> the error to throw once, so a retry can be simulated. */
  fail: {} as Record<string, { status: number; message: string }>,
  /** Ids `getOne` will find and report as belonging to *this* itinerary. */
  found: ['s2', 's3'] as string[],
  /** Ids `getOne` will find, but report as belonging to some other itinerary entirely. */
  foreign: [] as string[],
  /** Whether the admin's `getList` on `itineraries` should report the checked title as taken. */
  titleTaken: false,
  /** Whether `userPb`'s update should fail as if the name was taken after the preflight check. */
  userFail: false,
  /** Full stop rows for a test that lets the real recompute read them back. */
  stopRows: null as Record<string, unknown>[] | null
}));

vi.mock('$lib/server/pb', () => ({
  requireUser: vi.fn(async () => state.user),
  adminPb: vi.fn(async () => ({
    createBatch(this: { collection: unknown }) { return { collection: this.collection, send: publish }; },
    filter: (raw: string) => raw,
    collection: (collection: string) => ({
      getOne: async (id: string) => {
        if (collection === 'itineraries') return state.itinerary;
        if (state.foreign.includes(id)) return { id, itinerary: 'zzzforeignitin0' };
        if (state.found.includes(id)) return { id, itinerary: state.itinerary.id as string };
        throw Object.assign(new Error('not found'), { status: 404 });
      },
      getFullList: async () => {
        if (collection === 'stops') return state.stopRows ?? state.persisted.map((id, i) => ({ id, order: i + 1, station_id: id === 's3' ? 'CUS' : 'LAGRANGE', dwell_min: 60, walk_min: 5 }));
        if (collection === 'legs') return state.savedLegs;
        return [];
      },
      getList: async () => ({ totalItems: state.titleTaken ? 1 : 0, items: [] }),
      create: async (body: Record<string, unknown>) => {
        const key = `create:${collection}:${body.id ?? ''}`;
        if (state.fail[key]) throw Object.assign(new Error(state.fail[key].message), { status: state.fail[key].status });
        state.writes.push({ op: 'create', collection, body });
        return { id: (body.id as string) ?? `${collection}1`, ...body };
      },
      update: async (id: string, body: Record<string, unknown>) => {
        if (collection === 'itineraries' && body.title && state.userFail)
          throw Object.assign(new Error('title_taken'), { status: 400, response: { message: 'title_taken' } });
        state.writes.push({ op: 'update', collection, id, body });
        return { id };
      },
      delete: async (id: string) => {
        const key = `delete:${collection}:${id}`;
        if (state.fail[key]) throw Object.assign(new Error(state.fail[key].message), { status: state.fail[key].status });
        state.writes.push({ op: 'delete', collection, id });
      }
    })
  })),
}));
vi.mock('$lib/server/metra', () => ({ metra: { getSchedule: vi.fn(async () => fixtureSchedule()) } }));
const publish = vi.fn(async () => {});
const { POST } = await import('../../src/routes/api/plan/commit/+server');


// A real PocketBase id is 15 lowercase alphanumerics, and the endpoint validates that shape — so
// the fixtures use a real-shaped id rather than a friendly stub.
const call = (body: unknown) =>
  POST({ request: new Request('http://x/api/plan/commit', { method: 'POST', body: JSON.stringify(body) }) } as never);

// 12:00 local on the crawl day, planned from the 11:00 start: BN2 at 12:30 and BN4 at 14:30 both run.
const rideable = {
  itinerary: 'itinerary000001', removed: [] as string[],
  stops: [
    { id: 's2', order: 1, name: 'The Hop Haus', kind: 'bar', station_id: 'LAGRANGE', station_name: 'La Grange Road', dwell_min: 60, walk_min: 5 },
    { id: 's3', order: 2, name: 'Berwyn Beer Hall', kind: 'bar', station_id: 'CUS', station_name: 'Union Station', dwell_min: 60, walk_min: 4 }
  ]
};
// Saved legs ('' -> s2, s2 -> s3, s3 -> home) arriving at the given instants for s2 and s3.
function savedLegs([s2, s3]: [string, string]) {
  const leg = (from_stop: string, to_stop: string, arrive_at: string) =>
    ({ from_stop, to_stop, kind: 'train', ready_at: arrive_at, depart_at: arrive_at, arrive_at, segments: [] });
  return [leg('', 's2', s2), leg('s2', 's3', s3), leg('s3', '', '2026-12-27T08:00:00Z')];
}
const newStop = { id: 'abcdefghij01234', isNew: true, order: 3, name: 'Prairie Path Tap', kind: 'bar', station_id: 'CUS', station_name: 'Union Station', dwell_min: 45, walk_min: 6 };

beforeEach(() => {
  clockSlot.current = createClockService({ enabled: () => false, runId: () => '',
    read: async () => { throw new Error('normal mode read clock'); }, write: async () => {} });
  state.user = { id: 'u1', is_admin: true };
  state.itinerary = { id: 'itinerary000001', status: 'locked', event_date: '2026-12-26', start_time: '11:00', title: 'Old name' };
  state.persisted = ['s2', 's3'];
  state.savedLegs = savedLegs(['2026-12-26T17:00:00Z', '2026-12-26T23:00:00Z']);
  state.found = ['s2', 's3'];
  state.foreign = [];
  state.writes = [];
  state.fail = {};
  state.titleTaken = false;
  state.userFail = false;
  state.stopRows = null;
  publish.mockClear();
  vi.setSystemTime(new Date('2026-12-26T18:00:00.000Z'));
});

describe('POST /api/plan/commit', () => {
  it('refuses anyone who is not the Conductor', async () => {
    state.user = { id: 'u2', is_admin: false };
    await expect(call(rideable)).rejects.toMatchObject({ status: 403 });
  });

  it('refuses to edit an itinerary that is not locked', async () => {
    state.itinerary = { id: 'itinerary000001', status: 'draft', event_date: '2026-12-26', start_time: '11:00' };
    await expect(call(rideable)).rejects.toMatchObject({ status: 409 });
  });

  it('refuses a plan that cannot be ridden, and writes nothing', async () => {
    // Starting 14:40 BN4 (14:30) has gone; the saved plan has the crew at s2, so s2 -> s3 still blocks.
    state.itinerary = { ...state.itinerary, start_time: '14:40' };
    const res = await call(rideable);
    expect(res.status).toBe(409);
    expect((await res.json()).blockers[0].code).toBe('impossible_leg');
    expect(state.writes).toEqual([]);
  });

  it('refuses a run home that cannot be ridden, naming the home station', async () => {
    state.itinerary = { ...state.itinerary, start_station: 'AURORA', start_station_name: 'Aurora' };
    const res = await call({
      ...rideable,
      stops: [rideable.stops[0], { ...rideable.stops[1], dwell_min: 600 }]
    });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.blockers).toHaveLength(1);
    expect(body.blockers[0].message).toContain('Berwyn Beer Hall');
    expect(body.blockers[0].message).toContain(`${copy.blockTo} Aurora.`);
    expect(state.writes).toEqual([]);
  });

  it('saves with the crew at the last stop even when no train home works', async () => {
    // Nothing left on the route can fix the run home from there, so it must not block the Save.
    state.itinerary = { ...state.itinerary, start_station: 'AURORA', start_station_name: 'Aurora' };
    state.savedLegs = savedLegs(['2026-12-26T17:00:00Z', '2026-12-26T17:30:00Z']);
    const res = await call({
      ...rideable,
      stops: [rideable.stops[0], { ...rideable.stops[1], dwell_min: 600 }]
    });
    expect(res.status).toBe(200);
    expect(publish).toHaveBeenCalled();
  });

  it('a saved route whose run home is impossible stores when the last train home gets in', async () => {
    // The real recompute, over what this commit wrote: no train home after a two-hour layover at
    // Union, so the closing leg stays impossible. BN3 reached Aurora at 14:42, before the crew is back
    // at Union's platform at 17:03, so the night ends there. The saved plan's clock has the crew at the
    // last stop already, so the impossible run home does not block the Save.

    state.itinerary = { ...state.itinerary, start_station: 'AURORA', start_station_name: 'Aurora' };
    state.savedLegs = savedLegs(['2026-12-26T17:00:00Z', '2026-12-26T17:30:00Z']);
    const stops = [rideable.stops[0], { ...rideable.stops[1], dwell_min: 120 }];
    state.stopRows = stops.map((s) => ({ ...s, itinerary: state.itinerary.id }));
    const res = await call({ ...rideable, stops });
    expect(res.status).toBe(200);
    const legs = state.writes.filter((w) => w.op === 'create' && w.collection === 'legs').map((w) => w.body!);
    expect(legs.at(-1)).toMatchObject({ from_stop: 's3', to_stop: '', kind: 'impossible', last_home_at: '2026-12-26T23:03:00.000Z' });
    expect(legs[0]).toMatchObject({ last_home_at: '' });
  });

  it('says why when the only train home arrives after midnight', async () => {
    // Planned from the 11:00 start the crew is at Ogilvie by 23:43; UW9 is the next train to Geneva and it arrives at 01:50.
    state.itinerary = { ...state.itinerary, start_station: 'GENEVA', start_station_name: 'Geneva' };
    state.savedLegs = savedLegs(['2026-12-26T20:00:00Z', '2026-12-26T21:00:00Z']); // not started yet
    const res = await call({
      ...rideable,
      stops: [
        { ...rideable.stops[0], station_id: 'OTC', station_name: 'Ogilvie' },
        { ...rideable.stops[1], station_id: 'OTC', station_name: 'Ogilvie', dwell_min: 530 }
      ]
    });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.blockers).toEqual([{ code: 'impossible_leg', message: `${copy.runHomeMidnight} ${copy.blockHint}` }]);
    expect(state.writes).toEqual([]);
  });

  it('rejects impossible legs before the selected position off the event day without writing', async () => {
    vi.setSystemTime(new Date('2026-12-19T18:00:00.000Z'));
    // Starting 14:40 at La Grange, BN4 (14:30) is gone: s2 -> s3 is impossible whatever the layover.
    state.itinerary = { ...state.itinerary, start_time: '14:40' };
    const res = await call({ ...rideable });
    expect(res.status).toBe(409);
    expect((await res.json()).blockers[0].code).toBe('impossible_leg');
    expect(state.writes).toEqual([]);
    expect(publish).not.toHaveBeenCalled();
  });

  it('still treats legs before the saved position as history on the event day', async () => {
    state.itinerary = { ...state.itinerary, start_time: '14:40' };
    state.savedLegs = savedLegs(['2026-12-26T17:00:00Z', '2026-12-26T17:30:00Z']); // the crew is at s3
    const res = await call({ ...rideable });
    expect(res.status).toBe(200);
  });

  it('editing a future locked route while another route runs today gates as off-day', async () => {
    // The clock says 2026-12-26 (another route's day); this route is 2026-12-27, so nothing is history
    // even though its saved legs would put the crew at the last stop.
    state.itinerary = { ...state.itinerary, event_date: '2026-12-27', start_time: '14:40' };
    state.savedLegs = savedLegs(['2026-12-26T17:00:00Z', '2026-12-26T17:30:00Z']);
    const res = await call({ ...rideable });
    expect(res.status).toBe(409);
    expect((await res.json()).blockers[0].code).toBe('impossible_leg');
    expect(state.writes).toEqual([]);
  });

  it('commit gates on the persisted plan\'s clock position, not the request', async () => {
    // Starting 14:40, no train leaves La Grange for Union Station any more, so a leg from LAGRANGE to CUS is impossible.
    state.itinerary = { ...state.itinerary, start_time: '14:40' };
    state.persisted = ['s1', 's2', 's3'];
    state.found = ['s1', 's2', 's3'];
    const leg = (from_stop: string, to_stop: string, arrive_at: string) =>
      ({ from_stop, to_stop, kind: 'train', ready_at: arrive_at, depart_at: arrive_at, arrive_at, segments: [] });
    state.savedLegs = [leg('', 's1', '2026-12-26T17:00:00Z'), leg('s1', 's2', '2026-12-26T17:30:00Z'), leg('s2', 's3', '2026-12-26T23:00:00Z')]; // the crew is at s2
    const stop = (id: string, order: number, station_id: string) =>
      ({ id, order, name: id, kind: 'bar', station_id, station_name: station_id, dwell_min: 60, walk_min: 5 });
    const fromS1 = [stop('s1', 1, 'LAGRANGE'), stop('s2', 2, 'CUS'), stop('s3', 3, 'CUS')]; // impossible leg s1 -> s2
    const fromS2 = [stop('s1', 1, 'LAGRANGE'), stop('s2', 2, 'LAGRANGE'), stop('s3', 3, 'CUS')]; // impossible leg s2 -> s3
    expect((await call({ ...rideable, stops: fromS1 })).status).toBe(200);
    const res = await call({ ...rideable, stops: fromS2 });
    expect(res.status).toBe(409);
    expect((await res.json()).blockers[0].code).toBe('impossible_leg');
  });

  it('refuses when the route holds a stop the editor never saw', async () => {
    state.persisted = ['s2', 's3', 'sOther']; // someone added a stop while this editor was open
    const res = await call(rideable);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, stale: true, message: copy.routeMovedOn });
    expect(state.writes).toEqual([]);
  });

  it('refuses when a kept stop was deleted by another Conductor', async () => {
    // The symmetric twin of "refuses when the route holds a stop the editor never saw": here the
    // payload is stale in the other direction — it still keeps a stop (s3) the database no longer
    // has, with nothing in `removed` to explain the gap. Without this check, s3 falls into the
    // create branch and comes back resurrected with none of its venue fields.
    state.persisted = ['s2'];
    const res = await call(rideable); // keeps s2 and s3, removes nothing
    expect(res.status).toBe(409);
    expect((await res.json()).stale).toBe(true);
    expect(state.writes).toEqual([]);
  });

  it('ignores a removed id that belongs to no persisted stop of this route', async () => {
    // Whether it never existed, belongs to another itinerary, or a previous attempt already deleted
    // it, an unpersisted `removed` id is already the state we wanted: the commit converges without
    // issuing a delete for it and without refusing as stale.
    const res = await call({ ...rideable, removed: ['sFromAnotherItinerary'] });
    expect(res.status).toBe(200);
    expect(state.writes.some((w) => w.op === 'delete' && w.collection === 'stops')).toBe(false);
  });

  it('a title-only save does not spend batch slots or fire stop hooks for unchanged rows', async () => {
    state.stopRows = rideable.stops.map(s => ({ ...s, itinerary: rideable.itinerary, direction: 'out' }));
    const res = await call({ ...rideable, title: 'Just the title' });
    expect(res.status).toBe(200);
    expect(publish).toHaveBeenCalledOnce();
    expect(state.writes.filter(w => w.collection === 'stops')).toEqual([]);
  });

  it('only writes the changed stop when a dwell is edited', async () => {
    state.stopRows = rideable.stops.map(s => ({ ...s, itinerary: rideable.itinerary }));
    const res = await call({ ...rideable, stops: [{ ...rideable.stops[0], dwell_min: 15 }, rideable.stops[1]] });
    expect(res.status).toBe(200);
    expect(state.writes.filter(w => w.collection === 'stops').map(w => w.id)).toEqual(['s2']);
  });

  it('applies the stops, then recomputes, then logs', async () => {
    state.persisted = ['s2', 's3', 'sX'];
    const res = await call({ ...rideable, removed: ['sX'], stops: [...rideable.stops, newStop] });
    expect(res.status).toBe(200);

    expect(publish).toHaveBeenCalledTimes(1);
    const order = state.writes.filter(w => !['legs','itineraries'].includes(w.collection)).map((w) => `${w.op}:${w.collection}`);
    expect(order.slice(0, 2)).toEqual(['delete:stops', 'update:stops']);
    expect(order[order.length - 1]).toBe('create:event_log');

    // The new stop is written under the id the editor generated, not one PocketBase invents.
    expect(state.writes.find((w) => w.op === 'create' && w.collection === 'stops')!.body)
      .toMatchObject({ id: 'abcdefghij01234', itinerary: 'itinerary000001', name: 'Prairie Path Tap' });
  });

  it('commit writes no checkins row', async () => {
    // Even from a client that still sends an anchorStopId: the server ignores it.
    const res = await call({ ...rideable, anchorStopId: 's2', stops: [...rideable.stops, newStop] });
    expect(res.status).toBe(200);
    expect(state.writes.some((w) => w.collection === 'checkins')).toBe(false);
    const log = state.writes.find((w) => w.collection === 'event_log')!.body!.payload as Record<string, unknown>;
    expect(log).not.toHaveProperty('anchor');
  });

  it('survives a retry after the delete already went through', async () => {
    // This is the real retry state: the previous attempt's delete succeeded, so `sX` is already gone
    // from the database by the time this request's reconcile step reads `persisted`. A payload that
    // still asks to remove it must converge, not refuse — and must not attempt the delete again.
    state.persisted = ['s2', 's3'];
    const res = await call({ ...rideable, removed: ['sX'] });
    expect(res.status).toBe(200);
    expect(state.writes.some((w) => w.op === 'delete' && w.id === 'sX')).toBe(false);
  });

  it('survives a retry after the new stop was already created', async () => {
    // The previous attempt got far enough to create the stop: it is in the database now, so a
    // retry of the identical payload must find it there, not refuse as stale.
    state.persisted = ['s2', 's3', newStop.id];
    state.fail[`create:stops:${newStop.id}`] = { status: 400, message: 'Failed to create record.' };
    state.found = ['s2', 's3', newStop.id]; // the previous attempt got that far
    const res = await call({ ...rideable, stops: [...rideable.stops, newStop] });
    expect(res.status).toBe(200);
    // No second record: the collision is resolved by bringing the existing one in line.
    expect(state.writes.filter((w) => w.op === 'create' && w.collection === 'stops')).toHaveLength(0);
    expect(state.writes.some((w) => w.op === 'update' && w.id === newStop.id)).toBe(true);
  });

  it('gives up when the create failed for a reason other than already existing', async () => {
    state.fail[`create:stops:${newStop.id}`] = { status: 500, message: 'PocketBase is down' };
    await expect(call({ ...rideable, stops: [...rideable.stops, newStop] })).rejects.toThrow();
  });

  it('refuses to adopt a stop id that collides with another itinerary\'s record', async () => {
    // The id is a 15-character random string, so a real collision with someone else's crawl would
    // be astronomically unlikely — but the admin client can see every itinerary, so the check has
    // to be there regardless. This must never resolve as "my previous attempt got this far".
    state.fail[`create:stops:${newStop.id}`] = { status: 400, message: 'Failed to create record.' };
    state.foreign = [newStop.id];
    await expect(call({ ...rideable, stops: [...rideable.stops, newStop] })).rejects.toThrow();
    expect(state.writes.some((w) => w.op === 'update' && w.id === newStop.id)).toBe(false);
  });

  it('refuses a payload that both keeps and removes the same stop', async () => {
    const res = await call({ ...rideable, removed: ['s3'] }); // s3 also appears in stops
    expect(res.status).toBe(409);
    expect((await res.json()).stale).toBe(true);
    expect(state.writes).toEqual([]);
  });

  it('refuses a payload with a stop id repeated inside stops', async () => {
    const res = await call({ ...rideable, stops: [...rideable.stops, { ...rideable.stops[0] }] });
    expect(res.status).toBe(409);
    expect((await res.json()).stale).toBe(true);
    expect(state.writes).toEqual([]);
  });

  it('posts the Bulletin under the id the editor gave it, once', async () => {
    const bulletin = { id: 'bulletin0000001', kind: 'hold' as const, body: 'Holding at The Hop Haus.' };
    const res = await call({ ...rideable, bulletin });
    expect((await res.json()).broadcast).toBe('bulletin0000001');

    state.itinerary.plan_revision = state.writes.find(w => w.collection === 'itineraries')!.body!.plan_revision;
    state.writes = [];
    state.fail['create:broadcasts:bulletin0000001'] = { status: 400, message: 'Failed to create record.' };
    state.found = ['s2', 's3', 'bulletin0000001'];
    const again = await call({ ...rideable, bulletin });
    expect((await again.json()).broadcast).toBe('bulletin0000001');
    expect(state.writes.some((w) => w.collection === 'broadcasts')).toBe(false); // not said twice
  });

  it('a lost reply retried with an edited Bulletin is recognised as already saved', async () => {
    const bulletin = { id: 'bulletin0000001', kind: 'hold' as const, body: 'Holding at The Hop Haus.' };
    expect((await call({ ...rideable, bulletin })).status).toBe(200);
    state.itinerary.plan_revision = state.writes.find(w => w.collection === 'itineraries')!.body!.plan_revision;
    state.writes = [];
    const again = await call({ ...rideable, bulletin: { ...bulletin, body: 'Holding a little longer.' } });
    expect(again.status).toBe(200);
    // The editor must say the Bulletin already went out as first written.
    expect(await again.json()).toMatchObject({ ok: true, already: true });
    expect(state.writes).toEqual([]);
  });

  it('refuses to adopt a broadcast id that collides with another itinerary\'s record', async () => {
    const bulletin = { id: 'bulletin0000001', kind: 'hold' as const, body: 'Holding at The Hop Haus.' };
    state.fail[`create:broadcasts:${bulletin.id}`] = { status: 400, message: 'Failed to create record.' };
    state.foreign = [bulletin.id];
    await expect(call({ ...rideable, bulletin })).rejects.toThrow();
  });

  it('skips the Bulletin when the Conductor skipped it', async () => {
    const res = await call(rideable);
    expect((await res.json()).broadcast).toBeNull();
    expect(state.writes.some((w) => w.collection === 'broadcasts')).toBe(false);
  });

  it('refuses to calculate the Save gate from a pending set of legs', async () => {
    state.itinerary.legs_pending = true;
    expect((await call(rideable)).status).toBe(409);
    expect(state.writes).toEqual([]);
  });

  it('rejects an older route revision even when all the stop IDs still match', async () => {
    state.itinerary.plan_revision = 'changed';
    const res = await call({ ...rideable, revision: 'older', title: 'Other' });
    expect(res.status).toBe(409);
    expect(publish).not.toHaveBeenCalled();
  });

  it('the response has no anchorAt', async () => {
    const res = await call(rideable);
    const body = await res.json();
    expect(body).not.toHaveProperty('anchorAt');
    expect(Object.keys(body).sort()).toEqual(['broadcast', 'impossible', 'legs', 'ok']);
  });

  it('carries direction on an update, but never re-points an existing stop at a new venue', async () => {
    const res = await call({
      ...rideable,
      stops: [{ ...rideable.stops[0], direction: 'back' }, rideable.stops[1]]
    });
    expect(res.status).toBe(200);
    const update = state.writes.find((w) => w.op === 'update' && w.id === 's2')!;
    expect(update.body).toMatchObject({ direction: 'back' });
    expect(update.body).not.toHaveProperty('place');
  });

  it('leaves direction alone on an update whose payload does not mention it', async () => {
    // rideable.stops[0] carries no `direction` key at all — the editor is echoing back a stop it
    // didn't touch that field on. The update must not overwrite whatever the database already has.
    const res = await call(rideable);
    expect(res.status).toBe(200);
    const update = state.writes.find((w) => w.op === 'update' && w.id === 's2')!;
    expect(update.body).not.toHaveProperty('direction');
  });

  it('refuses a stop with no name or an unrecognised kind, before any write', async () => {
    await expect(call({ ...rideable, stops: [{ ...rideable.stops[0], name: '' }, rideable.stops[1]] }))
      .rejects.toMatchObject({ status: 400 });
    expect(state.writes).toEqual([]);

    await expect(call({ ...rideable, stops: [{ ...rideable.stops[0], kind: 'nightclub' }, rideable.stops[1]] }))
      .rejects.toMatchObject({ status: 400 });
    expect(state.writes).toEqual([]);
  });
});

describe('title', () => {
  it('writes a changed title as the Conductor, before any stop write', async () => {
    const res = await call({ ...rideable, stops: [...rideable.stops, newStop], title: '  New name ' });
    expect(res.status).toBe(200);
    const i = state.writes.findIndex((w) => w.collection === 'itineraries' && w.body?.title);
    expect(state.writes[i]).toMatchObject({ op: 'update', collection: 'itineraries', id: 'itinerary000001', body: { title: 'New name', plan_actor: 'u1' } });
    expect(state.writes.slice(0, i).some((w) => w.collection === 'stops')).toBe(false);
  });
  it('a name taken after the preflight stops the save before any stop write', async () => {
    state.userFail = true;
    await expect(call({ ...rideable, stops: [...rideable.stops, newStop], title: 'Raced' })).rejects.toMatchObject({ status: 400, body: { message: copy.titleTaken } });
    expect(state.writes.some((w) => w.collection === 'stops')).toBe(false);
  });
  it('skips an unchanged title', async () => {
    await call({ ...rideable, title: 'Old name' });
    expect(state.writes.some((w) => w.collection === 'itineraries' && w.body?.title)).toBe(false);
  });
  it('skips an unchanged title even when a legacy duplicate elsewhere shares its key', async () => {
    // The migration deliberately preserves legacy duplicate names; a retry sending this route's
    // own unchanged title must not be refused just because another route shares that key.
    state.itinerary = { ...state.itinerary, title: 'Old name', title_key: 'old name' };
    state.titleTaken = true;
    const res = await call({ ...rideable, title: 'Old name' });
    expect(res.status).toBe(200);
    expect(state.writes.some((w) => w.collection === 'itineraries' && w.body?.title)).toBe(false);
  });
  it('refuses a bad or taken title before any write', async () => {
    await expect(call({ ...rideable, title: '' })).rejects.toMatchObject({ status: 400, body: { message: copy.titleInvalid } });
    state.titleTaken = true;
    await expect(call({ ...rideable, title: 'Taken' })).rejects.toMatchObject({ status: 400, body: { message: copy.titleTaken } });
    expect(state.writes).toEqual([]);
  });
});

describe('simulation commit', () => {
  it('uses the captured event day for validation, log and explicit recompute', async () => {
    enableSim();
    const res = await call({ ...rideable, clockRevision: 1 });
    expect(res.status).toBe(200);
    expect(state.writes.find(w => w.collection === 'event_log')?.body?.at).toBe(simState.epochStart);
  });
  it('a lost reply retried after the clock moved is recognised as already saved', async () => {
    enableSim();
    expect((await call({ ...rideable, clockRevision: 1 })).status).toBe(200);
    state.itinerary.plan_revision = state.writes.find(w => w.collection === 'itineraries')!.body!.plan_revision;
    state.writes = [];
    await expect(clockSlot.current!.change(1, { action: 'pause' })).resolves.toMatchObject({ revision: 2 });
    const again = await call({ ...rideable, clockRevision: 1 });
    expect(again.status).toBe(200);
    expect(state.writes).toEqual([]);
  });
  it.each([undefined, 0, 2])('refuses missing or stale revision %s without writes', async clockRevision => {
    enableSim();
    const res = await call({ ...rideable, clockRevision });
    expect(res.status).toBe(409);
    expect(state.writes).toEqual([]);
  });
  it('rechecks admission when a controller changes the clock during validation', async () => {
    enableSim();
    const { metra } = await import('$lib/server/metra');
    vi.mocked(metra.getSchedule).mockImplementationOnce(async () => {
      await clockSlot.current!.change(1, { action: 'seek', at: '2026-12-27T06:00:00.000Z' });
      return fixtureSchedule();
    });
    expect((await call({ ...rideable, clockRevision: 1 })).status).toBe(409);
    expect(state.writes).toEqual([]);
  });
  it('does not rename when the clock moved and the lease refuses before the rename runs', async () => {
    // The precheck at the top of the handler passed on revision 1, but the clock moved again while
    // computeLegs (validation, still ahead of the lease) was mid-flight — so `withEventWrite` itself
    // refuses on entry, before its callback (which is where the rename now lives) ever runs. A bad
    // Save has to change nothing, title included.
    enableSim();
    const { metra } = await import('$lib/server/metra');
    vi.mocked(metra.getSchedule).mockImplementationOnce(async () => {
      await clockSlot.current!.change(1, { action: 'seek', at: '2026-12-27T06:00:00.000Z' });
      return fixtureSchedule();
    });
    const res = await call({ ...rideable, clockRevision: 1, title: 'New name' });
    expect(res.status).toBe(409);
    expect(state.writes.some((w) => w.collection === 'itineraries' && w.body?.title)).toBe(false);
  });
  it('blocks a controller during publication and releases after failure', async () => {
    enableSim();
    publish.mockImplementationOnce(async () => {
      await expect(clockSlot.current!.change(1, { action: 'pause' })).rejects.toMatchObject({ status: 409 });
      return clockSlot.current!.withEventWrite(1, async () => { throw new Error('publication failed'); });
    });
    await expect(call({ ...rideable, clockRevision: 1 })).rejects.toThrow('publication failed');
    await expect(clockSlot.current!.change(1, { action: 'pause' })).resolves.toMatchObject({ revision: 2 });
  });
  it('does not treat an off-day position as history', async () => {
    enableSim('2026-12-26T05:59:59.000Z');
    state.itinerary = { ...state.itinerary, start_time: '14:40' };
    const res = await call({ ...rideable, clockRevision: 1 });
    expect(res.status).toBe(409);
    expect(state.writes).toEqual([]);
  });
});

afterEach(() => { vi.useRealTimers(); });

it.each([{ walk_min: 121 }, { address: 'x'.repeat(201) }, { dwell_min: -1 }])(
  'validates the entire change before deleting anything %j',
  async (invalid) => {
    await expect(
      call({ ...rideable, removed: ['s3'], stops: [rideable.stops[0], { ...newStop, order: 2, ...invalid }] })
    ).rejects.toMatchObject({ status: 400 });
    expect(state.writes).toEqual([]);
  }
);
it('real compute gives a run home but closing honors it after a tie', async () => {
  const stops = rideable.stops.map((s) => ({ ...s, station_id: 'LAGRANGE', dwell_min: 10, order: 2 }));
  const computed = await computeLegs({ date: '2026-12-26', startMin: 660, startStation: 'AURORA', stops });
  const legs = computed.map((l) => ({
    from_stop: l.fromStopId,
    to_stop: l.toStopId,
    kind: l.kind,
    arrive_at: l.arriveAt,
    depart_at: l.departAt,
    last_home_at: l.lastHomeAt
  }));
  expect(legs.at(-1)).toMatchObject({ from_stop: 's3', to_stop: '', kind: 'train' });
  const close = () =>
    closingPassed({
      eventDate: '2026-12-26',
      startTime: '11:00',
      stops: stops as never,
      legs: legs as never,
      now: new Date('2026-12-28T00:00:00Z')
    });
  expect(close()).toEqual(legs.at(-1)?.arrive_at);
  stops[1].order = 3;
  expect(close()).toEqual(legs.at(-1)?.arrive_at);
});
