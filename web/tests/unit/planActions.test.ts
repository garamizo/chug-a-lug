import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = { id: string; name: string; order: number; station_id: string; direction?: string; dwell_min: number; walk_min: number };
type Op = { op: 'update' | 'delete' | 'create'; id?: string; data?: Record<string, unknown> };

// An in-memory `stops` table behind the PocketBase client: reads see what earlier batches wrote, and
// a batch applies all of its operations or (when told to fail) none of them.
const db = vi.hoisted(() => ({
  rows: [] as Row[], startStation: '', batches: [] as Op[][], failBatches: 0,
  update: [] as unknown[][], remove: [] as string[], goto: [] as string[],
  gate: null as Promise<void> | null
}));

vi.mock('$lib/pb', () => ({
  pb: {
    filter: (raw: string) => raw,
    collection: (name: string) => name === 'itineraries'
      ? {
          getOne: async () => ({ id: 'itinerary000001', start_station: db.startStation }),
          update: async (...args: unknown[]) => { db.update.push(args); }
        }
      : {
          update: async (...args: unknown[]) => { db.update.push(args); },
          delete: async (id: string) => { db.remove.push(id); },
          getFullList: async () => {
            if (db.gate) await db.gate;
            return db.rows.map((r) => ({ ...r })).sort((a, b) => a.order - b.order);
          }
        },
    createBatch: () => {
      const ops: Op[] = [];
      return {
        collection: () => ({
          update: (id: string, data: Record<string, unknown>) => { ops.push({ op: 'update', id, data }); },
          delete: (id: string) => { ops.push({ op: 'delete', id }); },
          create: (data: Record<string, unknown>) => { ops.push({ op: 'create', data }); }
        }),
        send: async () => {
          db.batches.push(ops);
          if (db.failBatches > 0) { db.failBatches--; throw new Error('Batch refused.'); }
          for (const o of ops) {
            if (o.op === 'delete') db.rows = db.rows.filter((r) => r.id !== o.id);
            if (o.op === 'update') db.rows = db.rows.map((r) => (r.id === o.id ? { ...r, ...o.data } : r));
          }
          return [];
        }
      };
    }
  }
}));
vi.mock('$app/navigation', () => ({ goto: async (url: string) => { db.goto.push(url); } }));

const { enqueueStation, recordActions } = await import('$lib/planActions');
const { sending } = await import('$lib/sends');
const { overCap } = await import('$lib/labels');

const row = (id: string, order: number, dwell_min: number, walk_min: number, station_id = 'LAGRANGE'): Row =>
  ({ id, name: id.toUpperCase(), order, station_id, direction: 'out', dwell_min, walk_min });
const minutes = () => db.rows.slice().sort((a, b) => a.order - b.order).map((r) => r.dwell_min);

beforeEach(() => {
  // A route boarding elsewhere, so La Grange is not the opening station unless a test says so.
  db.rows = [row('a', 1, 30, 2), row('b', 2, 30, 3), row('c', 3, 40, 4)];
  db.startStation = 'AURORA'; db.batches = []; db.failBatches = 0; db.gate = null;
  db.update = []; db.remove = []; db.goto = [];
});

describe('recordActions', () => {
  it('has no per-row layover write: station edits go through applyStation', () => {
    expect(recordActions('itinerary000001', () => {})).not.toHaveProperty('setDwell');
  });

  it('writes the Board at station and its name to the itinerary', async () => {
    await recordActions('it1', () => {}).setStartStation?.({ id: 'AURORA', name: 'Aurora' });
    expect(db.update[0]).toEqual(['it1', { start_station: 'AURORA', start_station_name: 'Aurora' }]);
  });

  it('sends the add screen the station and the side it was tapped on', () => {
    recordActions('it1', () => {}).add('LAGRANGE', 'right');
    expect(db.goto[0]).toBe('/plan/it1/add?station=LAGRANGE&side=right');
  });

  it('reports a failure through onerror instead of throwing', async () => {
    const pb = await import('$lib/pb');
    vi.spyOn(pb.pb, 'collection').mockReturnValue({ update: async () => { throw new Error('offline'); } } as never);
    const seen: string[] = [];
    await recordActions('itinerary000001', (m) => seen.push(m)).setStartTime?.('12:30');
    expect(seen).toEqual(['offline']);
    vi.restoreAllMocks();
  });
});

describe('applyStation', () => {
  it('applyStation sends one batch per intent', async () => {
    const result = await recordActions('itinerary000001', () => {}).applyStation({ kind: 'minutes', stopId: 'a', minutes: 50 });
    expect(result).toEqual({ ok: true, zeroed: [] });
    expect(db.batches).toEqual([[{ op: 'update', id: 'a', data: { dwell_min: 50 } }, { op: 'update', id: 'c', data: { dwell_min: 20 } }]]);
    expect(db.update).toEqual([]);
  });

  it('two quick intents fit against the latest rows', async () => {
    const actions = recordActions('itinerary000001', () => {});
    const [one, two] = await Promise.all([
      actions.applyStation({ kind: 'minutes', stopId: 'a', minutes: 50 }),
      actions.applyStation({ kind: 'minutes', stopId: 'b', minutes: 50 })
    ]);
    expect(one).toEqual({ ok: true, zeroed: [] });
    // The second fits from [50, 30, 20], not from the [30, 30, 40] it was asked against.
    expect(db.batches[1]).toEqual([{ op: 'update', id: 'b', data: { dwell_min: 50 } }, { op: 'update', id: 'c', data: { dwell_min: 0 } }]);
    expect(minutes()).toEqual([50, 50, 0]);
    expect(two).toEqual({ ok: true, zeroed: ['C'] });
  });

  it('queues across action objects for the same route', async () => {
    // The draft screen builds a fresh `recordActions` on every reload; the queue must outlive it.
    const [, two] = await Promise.all([
      recordActions('itinerary000001', () => {}).applyStation({ kind: 'minutes', stopId: 'a', minutes: 50 }),
      recordActions('itinerary000001', () => {}).applyStation({ kind: 'minutes', stopId: 'b', minutes: 50 })
    ]);
    expect(minutes()).toEqual([50, 50, 0]);
    expect(two).toEqual({ ok: true, zeroed: ['C'] });
  });

  it('a failing batch writes nothing and reports the message', async () => {
    db.failBatches = 1;
    const seen: string[] = [];
    const result = await recordActions('itinerary000001', (m) => seen.push(m)).applyStation({ kind: 'remove', stopId: 'b' });
    expect(result).toEqual({ ok: false, message: 'Batch refused.' });
    expect(db.batches).toHaveLength(1);
    expect(minutes()).toEqual([30, 30, 40]);
    expect(db.update).toEqual([]);
    expect(db.remove).toEqual([]);
  });

  it('a pick followed by a remove fits the remove against the picked rows', async () => {
    const actions = recordActions('itinerary000001', () => {});
    const [picked, removed] = await Promise.all([
      actions.applyStation({ kind: 'pick', lastStopId: 'c', total: 150 }),
      actions.applyStation({ kind: 'remove', stopId: 'b' })
    ]);
    expect(picked).toEqual({ ok: true, zeroed: [] });
    expect(removed).toEqual({ ok: true, zeroed: [] });
    // Picked [30, 30, 90]; removing B keeps the picked 150 plus B's 3-minute walk there and back,
    // all on the last place: 150 + 2 × 3 − 30.
    expect(db.batches[1]).toEqual([{ op: 'delete', id: 'b' }, { op: 'update', id: 'c', data: { dwell_min: 126 } }]);
    expect(minutes()).toEqual([30, 126]);
  });

  it('a failed first intent does not poison the next', async () => {
    db.failBatches = 1;
    const actions = recordActions('itinerary000001', () => {});
    const [one, two] = await Promise.all([
      actions.applyStation({ kind: 'minutes', stopId: 'a', minutes: 50 }),
      actions.applyStation({ kind: 'minutes', stopId: 'b', minutes: 40 })
    ]);
    expect(one).toEqual({ ok: false, message: 'Batch refused.' });
    expect(two).toEqual({ ok: true, zeroed: [] });
    expect(minutes()).toEqual([30, 40, 30]);
  });

  it('move is one batch of order updates', async () => {
    db.rows = [row('a', 1, 20, 2), row('b', 2, 40, 3)];
    await recordActions('itinerary000001', () => {}).move('b', -1);
    expect(db.batches).toEqual([[{ op: 'update', id: 'b', data: { order: 1 } }, { op: 'update', id: 'a', data: { order: 2 } }]]);
    expect(db.update).toEqual([]);
  });

  it('counts a move as one send, from its read through its batch', async () => {
    let answer!: () => void;
    db.gate = new Promise<void>((r) => { answer = r; });
    const move = recordActions('itinerary000001', () => {}).move('b', -1);
    expect(sending()).toBe(true);
    answer();
    await move;
    expect(db.batches).toHaveLength(1);
    expect(sending()).toBe(false);
  });

  it('refuses to swap two stops at the same station but opposite directions', async () => {
    db.rows = [row('a', 1, 30, 2), { ...row('b', 2, 30, 3), direction: 'back' }];
    await recordActions('itinerary000001', () => {}).move('b', -1);
    expect(db.batches).toEqual([]);
  });

  it('remove keeps the target', async () => {
    db.rows = [row('a', 1, 30, 2), row('b', 2, 30, 3)];
    await recordActions('itinerary000001', () => {}).remove('a');
    // A's 2-minute walk there and back goes to the last place: 30 + 30 + 2 × 2.
    expect(db.batches).toEqual([[{ op: 'delete', id: 'a' }, { op: 'update', id: 'b', data: { dwell_min: 64 } }]]);
  });

  it('removing a station’s only place deletes it and rewrites nothing', async () => {
    db.rows = [row('a', 1, 30, 2), row('z', 2, 60, 5, 'CUS')];
    await recordActions('itinerary000001', () => {}).remove('z');
    expect(db.batches).toEqual([[{ op: 'delete', id: 'z' }]]);
  });

  it('a remove the last place cannot hold writes nothing and says why', async () => {
    db.rows = [row('a', 1, 400, 0), row('b', 2, 400, 0)];
    const seen: string[] = [];
    await recordActions('itinerary000001', (m) => seen.push(m)).remove('a');
    expect(db.batches).toEqual([]);
    expect(seen).toEqual([overCap('B')]);
  });

  it('an over-cap refusal says so; a failed write does not', async () => {
    db.rows = [row('a', 1, 400, 0), row('b', 2, 400, 0)];
    expect(await recordActions('itinerary000001', () => {}).applyStation({ kind: 'remove', stopId: 'a' }))
      .toEqual({ ok: false, message: overCap('B'), refused: true });
    db.failBatches = 1;
    expect(await recordActions('itinerary000001', () => {}).applyStation({ kind: 'minutes', stopId: 'a', minutes: 300 }))
      .toEqual({ ok: false, message: 'Batch refused.' });
  });

  it('a job queued with enqueueStation waits for the station edits before it', async () => {
    // The add page reads, fits and sends its batch in this queue: it must see the remove's rows.
    let answer!: () => void;
    db.gate = new Promise<void>((r) => { answer = r; });
    const removed = recordActions('itinerary000001', () => {}).applyStation({ kind: 'remove', stopId: 'b' });
    const seen: string[][] = [];
    const added = enqueueStation('itinerary000001', async () => { seen.push(db.rows.map((r) => r.id)); return 'done'; });
    answer();
    db.gate = null;
    expect(await added).toBe('done');
    await removed;
    expect(seen).toEqual([['a', 'c']]);
  });

  it('a failed job does not stop the queue', async () => {
    const failed = enqueueStation('itinerary000001', async () => { throw new Error('boom'); });
    const next = recordActions('itinerary000001', () => {}).applyStation({ kind: 'minutes', stopId: 'a', minutes: 50 });
    await expect(failed).rejects.toThrow('boom');
    expect(await next).toEqual({ ok: true, zeroed: [] });
  });

  it('opening station: a reorder that changes the first place moves its walk into the total', async () => {
    // No Board at and La Grange first: the first place's walk is outside the arrival.
    db.startStation = '';
    db.rows = [row('a', 1, 20, 2), row('b', 2, 40, 6)];
    await recordActions('itinerary000001', () => {}).move('b', -1);
    // Budget 2·8 − 2 = 14 before, 2·8 − 6 = 10 after: T grows by 4, on the place now last (A).
    expect(db.batches).toEqual([[{ op: 'update', id: 'b', data: { order: 1 } }, { op: 'update', id: 'a', data: { order: 2, dwell_min: 24 } }]]);
  });
});

describe('rename', () => {
  it('writes the title', async () => {
    await recordActions('itinerary000001', () => {}).rename!('New name');
    expect(db.update.at(-1)).toEqual(['itinerary000001', { title: 'New name' }]);
  });
  it('rejects with copy when the name is taken', async () => {
    const pb = await import('$lib/pb');
    vi.spyOn(pb.pb, 'collection').mockReturnValue({
      update: async () => { throw Object.assign(new Error('Title_taken.'), { response: { message: 'Title_taken.' } }); }
    } as never);
    const { copy } = await import('$lib/labels');
    await expect(recordActions('itinerary000001', () => {}).rename!('Taken')).rejects.toThrow(copy.titleTaken);
    vi.restoreAllMocks();
  });
});
