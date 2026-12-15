import { Quaternion, Vector3, type PerspectiveCamera } from 'three';
import type { Block } from './blocks';

/**
 * Grab points on a block, as signs in local box space (-1/0/+1 per axis):
 *   0       center          -> move the whole block
 *   1..6    face centers    -> resize from that face (opposite face stays put)
 *   7..14   corners         -> scale from that corner (opposite corner stays put)
 */
export const HANDLE_SIGNS: [number, number, number][] = [
  [0, 0, 0],
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
  [1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1], [-1, 1, 1], [-1, 1, -1], [-1, -1, 1], [-1, -1, -1],
];
export const CENTER = 0;

export type HandleKind = 'center' | 'face' | 'corner';
export const handleKind = (i: number): HandleKind => (i === 0 ? 'center' : i <= 6 ? 'face' : 'corner');

const quatOf = (b: Block) => new Quaternion(b.quat[0], b.quat[1], b.quat[2], b.quat[3]);

/** World position of handle i on block b. */
export function handleWorld(b: Block, i: number, out = new Vector3()): Vector3 {
  const s = HANDLE_SIGNS[i];
  return out
    .set((s[0] * b.size[0]) / 2, (s[1] * b.size[1]) / 2, (s[2] * b.size[2]) / 2)
    .applyQuaternion(quatOf(b))
    .add(new Vector3(b.pos[0], b.pos[1], b.pos[2]));
}

/** Is the face along local `axis` with `sign` turned toward the camera? */
function faceFront(b: Block, axis: number, sign: number, camPos: Vector3): boolean {
  const n = new Vector3().setComponent(axis, sign).applyQuaternion(quatOf(b));
  const s: [number, number, number] = [0, 0, 0];
  s[axis] = sign;
  const fc = new Vector3((s[0] * b.size[0]) / 2, (s[1] * b.size[1]) / 2, (s[2] * b.size[2]) / 2)
    .applyQuaternion(quatOf(b))
    .add(new Vector3(b.pos[0], b.pos[1], b.pos[2]));
  return n.dot(camPos.clone().sub(fc)) > 0;
}

/** Faces must point at the camera; corners need at least one adjacent face that does. */
export function handleVisible(b: Block, i: number, camPos: Vector3): boolean {
  const s = HANDLE_SIGNS[i];
  if (i === CENTER) return true;
  // A wall's thickness is fixed: no handles on its two big faces.
  if (b.kind === 'wall' && handleKind(i) === 'face' && s[2] !== 0) return false;
  if (handleKind(i) === 'face') {
    const axis = s.findIndex((v) => v !== 0);
    return faceFront(b, axis, s[axis], camPos);
  }
  return [0, 1, 2].some((axis) => faceFront(b, axis, s[axis], camPos));
}

const RADIUS_PX: Record<HandleKind, number> = { center: 30, face: 26, corner: 24 };
/** Blocks smaller than this on screen only offer "move", so tiny blocks aren't resized by accident. */
const MIN_BLOCK_PX = 56;

/**
 * Which handle a pointer at `ndc` would grab: the nearest visible handle within its radius,
 * else the center (move). `viewport` is the canvas size in CSS pixels.
 */
export function pickHandle(b: Block, camera: PerspectiveCamera, ndc: { x: number; y: number }, viewport: { w: number; h: number }): number {
  const toPx = (v: Vector3) => {
    const p = v.clone().project(camera);
    return { x: (p.x * viewport.w) / 2, y: (p.y * viewport.h) / 2, behind: p.z > 1 };
  };
  const cursor = { x: (ndc.x * viewport.w) / 2, y: (ndc.y * viewport.h) / 2 };

  // On-screen size of the block, from its corners.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 7; i < HANDLE_SIGNS.length; i++) {
    const p = toPx(handleWorld(b, i));
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  if (Math.max(maxX - minX, maxY - minY) < MIN_BLOCK_PX) return CENTER;

  const camPos = camera.position;
  let best = CENTER;
  let bestD = Infinity;
  for (let i = 0; i < HANDLE_SIGNS.length; i++) {
    if (!handleVisible(b, i, camPos)) continue;
    const p = toPx(handleWorld(b, i));
    if (p.behind) continue;
    const d = Math.hypot(p.x - cursor.x, p.y - cursor.y);
    if (d <= RADIUS_PX[handleKind(i)] && d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}
