import { describe, it, expect } from 'vitest';
import { clockInputToUtc } from '../../src/lib/sim/clockInput';
import { localToUtc } from '../../src/lib/time';

describe('clockInputToUtc', () => {
  it('converts Chicago wall time to UTC', () => {
    expect(clockInputToUtc('2026-12-26', '18:30')).toBe('2026-12-27T00:30:00.000Z');
    expect(clockInputToUtc('2026-11-01', '01:30')).toBe(localToUtc('2026-11-01', 90).toISOString());
  });
  it('rejects malformed input', () => {
    for (const [d, t] of [['', '18:30'], ['2026-12-26', ''], ['2026-12-26', '25:00'], ['2026-12-26', '9:5'], ['26-12-26', '10:00']])
      expect(() => clockInputToUtc(d, t)).toThrow();
  });
});
