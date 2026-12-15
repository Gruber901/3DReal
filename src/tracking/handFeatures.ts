/** Pure geometry on MediaPipe's 21 hand landmarks (normalized image coords). */
export interface LM {
  x: number;
  y: number;
  z: number;
}

export type Pose = 'open' | 'fist' | 'point' | 'pinch' | 'other';

// Landmark indices
export const WRIST = 0;
export const THUMB_TIP = 4;
export const INDEX_MCP = 5;
export const INDEX_TIP = 8;
export const MIDDLE_MCP = 9;
export const PINKY_MCP = 17;
const FINGERS: [tip: number, pip: number][] = [
  [8, 6], // index
  [12, 10], // middle
  [16, 14], // ring
  [20, 18], // pinky
];

export const HAND_CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

/** 2D distance in units of frame height (aspect = width/height). */
export function dist2(a: LM, b: LM, aspect: number): number {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}

/** 3D distance; MediaPipe z is roughly on the same scale as x. */
export function dist3(a: LM, b: LM, aspect: number): number {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y, (a.z - b.z) * aspect);
}

/**
 * Apparent palm size in the image, used as an inverse-depth cue. Takes the max of palm
 * length and (scaled) palm width so it stays stable when the hand turns about either axis.
 */
export function palmSize(lm: LM[], aspect: number): number {
  return Math.max(dist2(lm[WRIST], lm[MIDDLE_MCP], aspect), dist2(lm[INDEX_MCP], lm[PINKY_MCP], aspect) * 1.45);
}

function palmSize3(lm: LM[], aspect: number): number {
  return Math.max(dist3(lm[WRIST], lm[MIDDLE_MCP], aspect), dist3(lm[INDEX_MCP], lm[PINKY_MCP], aspect) * 1.45);
}

/** Thumb-index tip distance relative to palm size (~0.1 when pinched, ~1 when open). */
export function pinchRatio(lm: LM[], aspect: number): number {
  return dist3(lm[THUMB_TIP], lm[INDEX_TIP], aspect) / Math.max(1e-6, palmSize3(lm, aspect));
}

export const MIDDLE_TIP = 12;

/** Thumb-middle tip distance relative to palm size: small when the middle finger joins the pinch. */
export function middlePinchRatio(lm: LM[], aspect: number): number {
  return dist3(lm[THUMB_TIP], lm[MIDDLE_TIP], aspect) / Math.max(1e-6, palmSize3(lm, aspect));
}

/**
 * Index fingertip distance from the wrist relative to palm size: ~1.2+ when pinching out in
 * front of the palm, < ~0.9 when curled into a fist. Stops a fist from reading as a pinch.
 */
export function indexReach(lm: LM[], aspect: number): number {
  return dist3(lm[WRIST], lm[INDEX_TIP], aspect) / Math.max(1e-6, palmSize3(lm, aspect));
}

/** [index, middle, ring, pinky] extended? A finger is extended when its tip is clearly farther from the wrist than its PIP joint. */
export function fingersExtended(lm: LM[], aspect: number): boolean[] {
  return FINGERS.map(([tip, pip]) => dist3(lm[WRIST], lm[tip], aspect) > dist3(lm[WRIST], lm[pip], aspect) * 1.15);
}

export function classifyPose(extended: boolean[], pinched: boolean): Pose {
  if (pinched) return 'pinch';
  const count = extended.filter(Boolean).length;
  if (count === 4) return 'open';
  if (count === 0) return 'fist';
  if (extended[0] && !extended[1] && !extended[2] && !extended[3]) return 'point';
  return 'other';
}

/** Point between thumb tip and index tip: where the "grab" happens. */
export function pinchPoint(lm: LM[]): { x: number; y: number } {
  return { x: (lm[THUMB_TIP].x + lm[INDEX_TIP].x) / 2, y: (lm[THUMB_TIP].y + lm[INDEX_TIP].y) / 2 };
}

/**
 * Map a normalized webcam coordinate to screen NDC. The image is mirrored (so moving your
 * hand right moves the cursor right) and scaled by `reach` so you don't need to stretch
 * to the frame edges.
 */
export function imageToNdc(x: number, y: number, reach: number): { x: number; y: number } {
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  return { x: clamp((0.5 - x) * 2 * reach), y: clamp((0.5 - y) * 2 * reach) };
}
