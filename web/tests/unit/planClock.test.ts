import { describe, expect, it } from 'vitest';
import { isEventDay } from '../../src/lib/live/planClock';

describe('plan clock', () => {
  it('is the event day only on the route date in Chicago', () => {
    expect(isEventDay('2026-12-26', new Date('2026-12-26T06:00:00Z'))).toBe(true);   // 00:00 CST
    expect(isEventDay('2026-12-26', new Date('2026-12-26T05:59:00Z'))).toBe(false);  // still the 25th
    expect(isEventDay('2026-12-26', new Date('2026-12-27T06:00:00Z'))).toBe(false);  // the day after
  });
});
