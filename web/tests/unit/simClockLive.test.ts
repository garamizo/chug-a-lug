import { describe, expect, it } from 'vitest';
import { ClockValidationError, LIVE_WINDOW, isFollowing, readClockState, transitionClock, type ClockState } from '../../src/lib/sim/clock';

const T0 = '2026-11-30T15:00:00.000Z';
const live = (over: Partial<ClockState> = {}): ClockState => ({
  runId: 'live', revision: 3, epochStart: T0, wallStart: T0, rate: 1, resumeRate: 1,
  serviceDate: '2026-11-30', source: 'live', recordingId: null,
  windowStart: LIVE_WINDOW.start, windowEnd: LIVE_WINDOW.end, ...over,
});
const t = new Date('2026-11-30T15:10:00.000Z');

describe('live clock source', () => {
  it('reads a live state and rejects a recordingId', () => {
    expect(readClockState(live())).toEqual(live());
    expect(() => readClockState(live({ recordingId: 'r1' }))).toThrow(ClockValidationError);
  });
  it('isFollowing tracks pause, seek, rate and follow', () => {
    expect(isFollowing(live())).toBe(true);
    expect(isFollowing(transitionClock(live(), { action: 'pause' }, t))).toBe(false);
    expect(isFollowing(transitionClock(live(), { action: 'seek', at: '2026-11-29T10:00:00.000Z' }, t))).toBe(false);
    const fast = transitionClock(live(), { action: 'rate', rate: 5 }, t);
    expect(isFollowing(fast)).toBe(false);
    expect(isFollowing(transitionClock(fast, { action: 'follow' }, t))).toBe(true);
  });
  it('seeks backward while running and keeps the rate', () => {
    const s = transitionClock(live(), { action: 'seek', at: '2026-11-29T10:00:00.000Z' }, t);
    expect(s.epochStart).toBe('2026-11-29T10:00:00.000Z');
    expect(s.rate).toBe(1);
  });
  it('seeks while paused keeping rate 0, and rejects outside the window', () => {
    const paused = transitionClock(live(), { action: 'pause' }, t);
    expect(transitionClock(paused, { action: 'seek', at: '2026-12-26T18:00:00.000Z' }, t).rate).toBe(0);
    expect(() => transitionClock(live(), { action: 'seek', at: '2019-12-31T23:59:59.000Z' }, t)).toThrow(ClockValidationError);
    expect(() => transitionClock(live(), { action: 'seek', at: '2100-01-01T00:00:01.000Z' }, t)).toThrow(ClockValidationError);
  });
  it('follow resets to wall time from a paused, moved state', () => {
    const moved = transitionClock(transitionClock(live(), { action: 'pause' }, t),
      { action: 'seek', at: '2026-12-26T18:00:00.000Z' }, t);
    const s = transitionClock(moved, { action: 'follow' }, t);
    expect(s.epochStart).toBe(t.toISOString());
    expect(s.wallStart).toBe(t.toISOString());
    expect([s.rate, s.resumeRate, s.revision]).toEqual([1, 1, moved.revision + 1]);
  });
  it('follow is live-only; timetable keeps its seek rules', () => {
    const tt = live({ source: 'timetable', windowStart: '2026-11-30T14:00:00.000Z', windowEnd: '2026-11-30T23:00:00.000Z' });
    expect(() => transitionClock(tt, { action: 'follow' }, t)).toThrow(ClockValidationError);
    expect(() => transitionClock(tt, { action: 'seek', at: '2026-11-30T20:00:00.000Z' }, t)).toThrow(ClockValidationError);
    const paused = transitionClock(tt, { action: 'pause' }, t);
    expect(() => transitionClock(paused, { action: 'seek', at: '2026-11-30T14:30:00.000Z' }, t)).toThrow(ClockValidationError);
  });
});
