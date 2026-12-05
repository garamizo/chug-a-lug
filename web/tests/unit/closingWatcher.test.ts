import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/pb', () => ({ adminPb: vi.fn(async () => ({})) }));
const { startClosingWatcher } = await import('../../src/lib/server/closing/watcher');

let stop = () => {};
beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { stop(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('startClosingWatcher', () => {
  it('ticks every 30 seconds by default', async () => {
    const tick = vi.fn(async () => {});
    stop = startClosingWatcher({ tick });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(tick).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tick).toHaveBeenCalledTimes(3);
  });

  it('never overlaps a slow tick', async () => {
    let release!: () => void;
    const tick = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    stop = startClosingWatcher({ tick, everyMs: 1000 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(tick).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(1000);
    expect(tick).toHaveBeenCalledTimes(2);
  });

  it('logs a throwing tick and runs the next one', async () => {
    const tick = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);
    stop = startClosingWatcher({ tick, everyMs: 1000 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(tick).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledWith('[closing] watcher', expect.any(Error));
  });

  it('stops when told to', async () => {
    const tick = vi.fn(async () => {});
    stop = startClosingWatcher({ tick, everyMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(tick).toHaveBeenCalledTimes(1);
  });
});
