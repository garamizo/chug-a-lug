import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ current: 'abcdefghijklmno' as string | null, role: 'crew', calls: [] as unknown[][], fresh: [] as unknown[] }));
vi.mock('$lib/server/pb', () => ({
  requireUser: vi.fn(async (_request: Request, opts: unknown) => { state.fresh.push(opts); return { id: 'u1', role: state.role, is_admin: false }; }),
  adminPb: vi.fn(async () => ({ admin: true }))
}));
vi.mock('$lib/server/currentRoute', () => ({ currentRouteId: vi.fn(async () => state.current) }));
vi.mock('$lib/server/sim/clock', () => ({
  simulationClock: { readContext: vi.fn(async () => ({ enabled: false, eventNow: '2026-06-17T12:00:00.000Z', serverWallNow: '2026-06-17T12:00:00.000Z' })) }
}));
vi.mock('$lib/server/closing/seal', () => ({
  sealNight: vi.fn(async (...args: unknown[]) => { state.calls.push(args); return { status: 'sealed', snapshot: { id: 'snap', slides: [] } }; })
}));
const { POST } = await import('../../src/routes/api/closing/seal/+server');

const call = async (body: unknown) => {
  try {
    return await POST({ request: new Request('http://x/api/closing/seal', { method: 'POST', headers: { authorization: 't' }, body: JSON.stringify(body) }) } as never);
  } catch (err) { return err as { status: number }; }
};

beforeEach(() => { state.current = 'abcdefghijklmno'; state.role = 'crew'; state.calls = []; state.fresh = []; });

describe('POST /api/closing/seal', () => {
  it('seals for a signed-in rider, checking the session afresh', async () => {
    const res = await call({ itinerary: 'abcdefghijklmno' }) as Response;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'sealed', snapshot: { id: 'snap', slides: [] } });
    expect(state.fresh).toEqual([{ fresh: true }]);
    expect(state.calls).toEqual([[{ admin: true }, 'abcdefghijklmno', expect.objectContaining({ eventNow: '2026-06-17T12:00:00.000Z' })]]);
  });
  it('a Trainspotter may ask too', async () => {
    state.role = 'trainspotter';
    expect((await call({ itinerary: 'abcdefghijklmno' })).status).toBe(200);
  });
  it('refuses a put-off person and a missing route id', async () => {
    state.role = 'put_off';
    expect((await call({ itinerary: 'abcdefghijklmno' })).status).toBe(403);
    state.role = 'crew';
    expect((await call({})).status).toBe(400);
    expect((await call({ itinerary: '../x' })).status).toBe(400);
    expect(state.calls).toEqual([]);
  });
  it('refuses a route that is not the current one', async () => {
    state.current = 'zzzzzzzzzzzzzzz';
    expect((await call({ itinerary: 'abcdefghijklmno' })).status).toBe(409);
    state.current = null;
    expect((await call({ itinerary: 'abcdefghijklmno' })).status).toBe(409);
    expect(state.calls).toEqual([]);
  });
});
