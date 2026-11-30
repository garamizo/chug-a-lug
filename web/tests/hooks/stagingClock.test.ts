import { beforeAll, describe, expect, it } from 'vitest';
import { get, patch, post, superuserToken, loginToken, ADMIN_LOGIN_PASSWORD } from './setup';
const path = (c: string) => `/api/collections/${c}/records`;
let root = '';
describe.skipIf(process.env.CLOCK !== '1' || process.env.SIM === '1')('staging live clock (CLOCK=1 pass)', () => {
  beforeAll(async () => { root = await superuserToken(); });
  it('is seeded with a staging run id and the live window', async () => {
    const row = await (await get(`${path('simulation_clock')}/simulationclock`, root)).json();
    expect(row).toMatchObject({ source: 'live', revision: 1, rate: 1, resume_rate: 1, recording_id: '' });
    expect(row.run_id).toMatch(/^staging-\d{8}-\d{6}$/);
    expect(Date.parse(row.window_start)).toBe(Date.parse('2020-01-01T00:00:00.000Z'));
    expect(Date.parse(row.window_end)).toBe(Date.parse('2100-01-01T00:00:00.000Z'));
    expect(row.epoch_start).toBe(row.wall_start);
    expect(row.service_date).toBe(row.epoch_start.slice(0, 10));
  });
  it('stamps records with the seeked time', async () => {
    const seek = await patch(`${path('simulation_clock')}/simulationclock`, { epoch_start: '2026-12-26T18:00:00Z', wall_start: new Date().toISOString(), rate: 0 }, root);
    expect(seek.status).toBe(200);
    const { id: user } = await loginToken('Clock Conductor', ADMIN_LOGIN_PASSWORD);
    const itinerary = (await (await post(path('itineraries'), { title: 'Clock', created_by: user }, root)).json()).id;
    const res = await post(path('broadcasts'), { itinerary, kind: 'message', body: 'Seeked', created_by: user }, root);
    expect(res.status).toBe(200);
    expect((await res.json()).at).toBe('2026-12-26 18:00:00.000Z');
  });
  it('has no rehearsal login', async () => {
    expect((await post('/api/crawl/login', { name: 'Gui', password: 'x' })).status).toBe(404);
  });
});
