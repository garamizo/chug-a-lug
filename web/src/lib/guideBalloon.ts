// Where the family guide's step balloon sits over a screenshot, and how far a tall screenshot pans so
// its target is in view. Pure: the walkthrough measures, these decide.
// Spec: docs/superpowers/specs/2026-12-05-guide-simplify-design.md, "Walkthrough".

export type Rect = { x: number; y: number; width: number; height: number };
export type Size = { width: number; height: number };
export type Placement = { mode: 'below' | 'above' | 'caption'; left: number; top: number; arrowX: number };

const ARROW = 12; // half the arrow's width: it never pokes past the balloon's corners
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/**
 * The balloon goes below the target if it fits in the frame, else above, else under the frame as a
 * caption. Everything is CSS px in the frame, with the target already panned.
 */
export function placeBalloon(target: Rect, frame: Size, balloon: Size, gap = 12, inset = 8): Placement {
  const centre = target.x + target.width / 2;
  const left = clamp(centre - balloon.width / 2, inset, frame.width - inset - balloon.width);
  const arrowX = clamp(centre - left, ARROW, balloon.width - ARROW);
  const below = target.y + target.height + gap;
  if (below + balloon.height <= frame.height) return { mode: 'below', left, top: below, arrowX };
  const above = target.y - gap - balloon.height;
  if (above >= 0) return { mode: 'above', left, top: above, arrowX };
  return { mode: 'caption', left, top: frame.height + gap, arrowX };
}

/** How far to move a tall image up so the target's centre sits mid-frame, never past either end. */
export function panOffset(target: Rect, imageHeight: number, frameHeight: number): number {
  const most = imageHeight - frameHeight;
  if (most <= 0) return 0;
  return clamp(target.y + target.height / 2 - frameHeight / 2, 0, most);
}
