import { describe, expect, it, vi } from 'vitest';
import { fixtureSchedule } from '../fixtures/loadFixture';

vi.mock('$lib/server/metra', () => ({ metra: { getSchedule: vi.fn(async () => fixtureSchedule()) } }));

const { computeLegs } = await import('$lib/server/plan');

const stops = [
  { id: 's2', order: 2, station_id: 'LAGRANGE', dwell_min: 60, walk_min: 5 },
  { id: 's3', order: 3, station_id: 'CUS', dwell_min: 60, walk_min: 4 }
];

describe('computeLegs', () => {
  it('returns ISO times in UTC for the crawl date', async () => {
    // 11:00 local on 2026-12-26 is 17:00Z: Chicago is UTC-6 in December.
    const legs = await computeLegs({ date: '2026-12-26', startMin: 660, stops });
    expect(legs).toHaveLength(1);
    expect(legs[0]).toMatchObject({ fromStopId: 's2', toStopId: 's3', kind: 'train' });
    expect(legs[0].readyAt).toBe('2026-12-26T18:25:00.000Z'); // the layover snaps to BN2 at 12:30
    expect(legs[0].departAt).toBe('2026-12-26T18:30:00.000Z');
    expect(legs[0].arriveAt).toBe('2026-12-26T18:59:00.000Z');
  });

  it('converts train segment minutes to ISO as well', async () => {
    const legs = await computeLegs({ date: '2026-12-26', startMin: 660, stops });
    const seg = legs[0].segments[0];
    expect(seg).toMatchObject({ kind: 'train', from: 'LAGRANGE', to: 'CUS' });
    expect(seg).toMatchObject({ dep: '2026-12-26T18:30:00.000Z', arr: '2026-12-26T18:55:00.000Z' });
  });
});
