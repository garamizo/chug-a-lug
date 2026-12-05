import { describe, expect, it } from 'vitest';
import { menuPhase } from '../../src/lib/menuPhase';

const day = { hasRoute: true, eventDate: '2026-12-26' as string | null };

describe('menuPhase', () => {
  it('is the planner with no route, or before the event date', () => {
    expect(menuPhase({ hasRoute: false, eventDate: null, today: '2026-12-26', closedAt: null })).toBe('planner');
    expect(menuPhase({ ...day, today: '2026-12-20', closedAt: null })).toBe('planner');
  });
  it('is live on the event day until Closing Time', () => {
    expect(menuPhase({ ...day, today: '2026-12-26', closedAt: null })).toBe('live');
    expect(menuPhase({ ...day, today: '2026-12-26', closedAt: '2026-12-27T02:00:00Z' })).toBe('closing');
  });
  it('is closing after the event date', () => {
    expect(menuPhase({ ...day, today: '2026-12-27', closedAt: null })).toBe('closing');
  });
});
