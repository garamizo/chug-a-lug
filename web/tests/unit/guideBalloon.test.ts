import { describe, expect, it } from 'vitest';
import { panOffset, placeBalloon } from '../../src/lib/guideBalloon';

// Where the guide's step balloon sits over a screenshot, and how far a tall shot pans (spec: guide simplify).
const frame = { width: 300, height: 500 };
const balloon = { width: 240, height: 80 };
const t = (x: number, y: number, width = 100, height = 40) => ({ x, y, width, height });

describe('placeBalloon', () => {
  it('goes below a target with room under it', () => {
    expect(placeBalloon(t(20, 40), frame, balloon)).toMatchObject({ mode: 'below', top: 92 });
  });
  it('goes above when only the space above fits', () => {
    expect(placeBalloon(t(20, 430), frame, balloon)).toMatchObject({ mode: 'above', top: 338 });
  });
  it('becomes a caption under the frame when neither side fits', () => {
    expect(placeBalloon(t(20, 60, 100, 80), { width: 300, height: 200 }, balloon)).toMatchObject({ mode: 'caption', top: 212 });
  });
  it('stays inside the left edge with the arrow clamped onto the balloon', () => {
    expect(placeBalloon(t(0, 40, 20), frame, balloon)).toMatchObject({ left: 8, arrowX: 12 });
  });
  it('stays inside the right edge with the arrow on the target', () => {
    const p = placeBalloon(t(250, 40, 30), frame, balloon);
    expect(p.left + 240).toBeLessThanOrEqual(292);
    expect(p.left + p.arrowX).toBe(265);
  });
  it('centres on the target when there is room', () => {
    const p = placeBalloon(t(100, 40), frame, balloon);
    expect(p.left).toBe(30);
    expect(p.arrowX).toBe(120);
  });
  it('a taller balloon (larger text) flips from below to above', () => {
    expect(placeBalloon(t(20, 360), frame, balloon).mode).toBe('below');
    expect(placeBalloon(t(20, 360), frame, { width: 240, height: 120 }).mode).toBe('above');
  });
});

describe('panOffset', () => {
  it('clamps at the bottom of a tall shot', () => { expect(panOffset(t(0, 1500, 10, 60), 1688, 500)).toBe(1188); });
  it('centres a mid-shot target', () => { expect(panOffset(t(0, 700, 10, 60), 1688, 500)).toBe(480); });
  it('never pans above the top', () => { expect(panOffset(t(0, 20, 10, 60), 1688, 500)).toBe(0); });
  it('does not pan a shot that fits', () => { expect(panOffset(t(0, 300, 10, 60), 400, 500)).toBe(0); });
});
