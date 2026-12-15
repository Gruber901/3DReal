import type { PointerSource } from '../input/pointer';

/**
 * Tap / double-tap (double-pinch, double-click) detection. Hands get much looser limits than
 * the mouse: a pinch registers and releases through hysteresis (adding latency on both ends),
 * and the pinch point keeps sliding while the fingers close and open.
 */
export interface TapLimits {
  /** A press shorter than this can be a tap. */
  maxMs: number;
  /** ...if the pointer travelled less than this many screen px while pressed... */
  maxPx: number;
  /** ...and its depth (log of the palm-size ratio) changed less than this. */
  maxDepth: number;
  /** The second press must start within this long after the first tap's release... */
  gapMs: number;
  /** ...on the same block, or within this many screen px of where the first tap pressed. */
  matchPx: number;
}

export const MOUSE_TAP: TapLimits = { maxMs: 350, maxPx: 6, maxDepth: Infinity, gapMs: 380, matchPx: 10 };
export const HAND_TAP: TapLimits = { maxMs: 600, maxPx: 45, maxDepth: 0.25, gapMs: 700, matchPx: 80 };

export const tapLimits = (src: PointerSource): TapLimits => (src === 'mouse' ? MOUSE_TAP : HAND_TAP);

/** Was a press of `durMs`, travelling `travelPx` / `travelDepth` at most, a tap? */
export function isTap(l: TapLimits, durMs: number, travelPx: number, travelDepth: number): boolean {
  return durMs < l.maxMs && travelPx < l.maxPx && travelDepth < l.maxDepth;
}

/** A finished tap on a block: released at `t`, pressed at screen point (`x`, `y`). */
export interface TapRecord {
  id: number;
  t: number;
  x: number;
  y: number;
}

/** Does a press at `now` on screen point (`x`, `y`), over block `hitId`, complete a double tap? */
export function isDoubleTap(l: TapLimits, first: TapRecord, now: number, x: number, y: number, hitId: number | null): boolean {
  if (now - first.t > l.gapMs) return false;
  return hitId === first.id || Math.hypot(x - first.x, y - first.y) <= l.matchPx;
}
