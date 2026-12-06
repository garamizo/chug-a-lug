import { describe, expect, it, vi } from 'vitest';

const sent = vi.hoisted(() => ({ path: '', body: null as unknown, signal: undefined as AbortSignal | undefined }));
vi.mock('$lib/api', () => ({
  api: async (path: string, init: { json?: unknown; signal?: AbortSignal }) => {
    sent.path = path; sent.body = init.json; sent.signal = init.signal;
    return { clockRevision: 12, legs: [{
      fromStopId: 'a', toStopId: 'b', kind: 'train',
      readyAt: '2026-12-26T18:00:00.000Z', departAt: '2026-12-26T18:30:00.000Z', arriveAt: '2026-12-26T18:59:00.000Z',
      segments: [{ kind: 'train', tripId: 'BN4', routeId: 'BNSF', headsign: 'Chicago', from: 'LAGRANGE', to: 'CUS', dep: '2026-12-26T18:30:00.000Z', arr: '2026-12-26T18:55:00.000Z' }],
      choices: [{ total: 55, boardAt: '2026-12-26T18:30:00.000Z', departAt: '2026-12-26T18:30:00.000Z' }]
    }, {
      fromStopId: 'b', toStopId: '', kind: 'impossible', reason: 'after_midnight', lastHomeAt: '2026-12-27T05:35:00.000Z',
      readyAt: '2026-12-26T20:00:00.000Z', departAt: '2026-12-26T20:00:00.000Z', arriveAt: '2026-12-26T20:00:00.000Z', segments: []
    }] };
  }
}));

const { previewPlan } = await import('$lib/live/preview');

const plan = {
  anchorStopId: 'a', removed: [],
  stops: [
    { id: 'a', order: 1, name: 'The Hop Haus', kind: 'bar' as const, station_id: 'LAGRANGE', station_name: 'La Grange Road', dwell_min: 60, walk_min: 5, direction: 'out' as const },
    { id: 'b', order: 2, name: 'Berwyn Beer Hall', kind: 'bar' as const, station_id: 'CUS', station_name: 'Union Station', dwell_min: 60, walk_min: 4, direction: 'out' as const }
  ]
};

describe('previewPlan', () => {
  it('bounds a hanging preview with a ten-second abort signal', async () => {
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    try {
      await previewPlan(plan, 'itinerary000001');
      expect(timeout).toHaveBeenCalledWith(10_000);
      expect(sent.signal).toBe(controller.signal);
    } finally { timeout.mockRestore(); }
  });
  it('sends only what the planner needs', async () => {
    await previewPlan(plan, 'itinerary000001');
    expect(sent.path).toBe('/api/plan/preview');
    expect(sent.body).toEqual({
      itinerary: 'itinerary000001',
      stops: [
        { id: 'a', order: 1, station_id: 'LAGRANGE', dwell_min: 60, walk_min: 5 },
        { id: 'b', order: 2, station_id: 'CUS', dwell_min: 60, walk_min: 4 }
      ]
    });
  });

  it('preview ignores anchorStopId and returns no anchorAt', async () => {
    const { anchorStopId } = plan; // a staged plan may still carry one until the editor drops it
    expect(anchorStopId).toBe('a');
    await previewPlan(plan, 'itinerary000001');
    expect(sent.body).not.toHaveProperty('anchorStopId');
    expect(await previewPlan(plan, 'itinerary000001')).not.toHaveProperty('anchorAt');
  });

  it('renames the fields so the itinerary components can render it', async () => {
    const { legs } = await previewPlan(plan, 'itinerary000001');
    expect(legs[0]).toMatchObject({
      id: 'preview:a:b', itinerary: 'itinerary000001', from_stop: 'a', to_stop: 'b', kind: 'train',
      ready_at: '2026-12-26T18:00:00.000Z', depart_at: '2026-12-26T18:30:00.000Z', arrive_at: '2026-12-26T18:59:00.000Z'
    });
    expect(legs[0].segments[0]).toMatchObject({ kind: 'train', tripId: 'BN4' });
    // The night's end rides along, so a preview cannot disagree with a save.
    expect(legs[1]).toMatchObject({ to_stop: '', kind: 'impossible', reason: 'after_midnight', last_home_at: '2026-12-27T05:35:00.000Z' });
  });

  it('keys each leg\'s train choices by the stop it leaves', async () => {
    const { choices } = await previewPlan(plan, 'itinerary000001');
    expect(choices).toEqual({ a: [{ total: 55, boardAt: '2026-12-26T18:30:00.000Z', departAt: '2026-12-26T18:30:00.000Z' }] });
  });
});

 it('retains the captured revision alongside rendered preview legs', async () => {
   const legs = await previewPlan(plan, 'itinerary000001');
   expect(legs.clockRevision).toBe(12);
 });
