import { Matrix4, Quaternion } from 'three';
import type { Block, BlockKind } from './blocks';
import { snapKind, type Transform, type Vec3 } from './grid';

/**
 * Box select: an axis-aligned box on whole grid cells (`min`/`max` are cell boundaries, so
 * every extent is a whole number of cells, at least 1, and `min[1] >= 0`).
 */
export interface SelBox {
  min: Vec3;
  max: Vec3;
}

/** Largest box side, in cells. */
export const SEL_MAX = 60;

export const boxSize = (b: SelBox): Vec3 => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
export const boxCenter = (b: SelBox): Vec3 => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];

/** The footprint covering the ground cells under points `a` and `b` (any order), `height` cells tall. */
export function footprintBox(a: { x: number; z: number }, b: { x: number; z: number }, height = 1): SelBox {
  const ax = Math.floor(a.x);
  const az = Math.floor(a.z);
  const bx = Math.floor(b.x);
  const bz = Math.floor(b.z);
  return {
    min: [Math.min(ax, bx), 0, Math.min(az, bz)],
    max: [Math.max(ax, bx) + 1, Math.max(1, Math.round(height)), Math.max(az, bz) + 1],
  };
}

/** The same footprint with its top at `topY` (rounded to whole cells, at least 1 cell tall). */
export function withHeight(b: SelBox, topY: number): SelBox {
  const top = Math.min(b.min[1] + SEL_MAX, Math.max(b.min[1] + 1, Math.round(topY)));
  return { min: [...b.min], max: [b.max[0], top, b.max[2]] };
}

/** Is a block's center inside the box (boundaries included, so walls on its edge count)? */
export function containsCenter(b: SelBox, pos: Vec3, eps = 1e-3): boolean {
  return [0, 1, 2].every((i) => pos[i] >= b.min[i] - eps && pos[i] <= b.max[i] + eps);
}

export function translateBox(b: SelBox, d: Vec3): SelBox {
  return { min: [b.min[0] + d[0], b.min[1] + d[1], b.min[2] + d[2]], max: [b.max[0] + d[0], b.max[1] + d[1], b.max[2] + d[2]] };
}

/** Whole-cell move along one axis, kept off the ground's underside. */
export function clampMove(b: SelBox, axis: number, d: number): number {
  const r = Math.round(d);
  return axis === 1 ? Math.max(-b.min[1], r) : r;
}

/**
 * Drag corner `signs` (each ±1) of `b` to `target`: the opposite corner stays put, each side
 * changes in whole cells, never below 1 cell (or above `SEL_MAX`), and never into the ground.
 */
export function cornerBox(b: SelBox, signs: Vec3, target: Vec3): SelBox {
  const min: Vec3 = [...b.min];
  const max: Vec3 = [...b.max];
  for (let i = 0; i < 3; i++) {
    const t = Math.round(target[i]);
    if (signs[i] > 0) max[i] = Math.min(min[i] + SEL_MAX, Math.max(min[i] + 1, t));
    else min[i] = Math.max(max[i] - SEL_MAX, Math.min(max[i] - 1, i === 1 ? Math.max(0, t) : t));
  }
  return { min, max };
}

/**
 * Where a block lands when its selection box `from` is scaled to `to`: its center maps
 * proportionally, its size scales by the same factor along the world axis each of its own axes
 * lies on, then it snaps to the grid (walls keep their thickness).
 */
export function scaleInBox(kind: BlockKind, t: Transform, from: SelBox, to: SelBox): Transform {
  const fs = boxSize(from);
  const ts = boxSize(to);
  const f = [0, 1, 2].map((i) => ts[i] / fs[i]);
  const pos = [0, 1, 2].map((i) => to.min[i] + (t.pos[i] - from.min[i]) * f[i]) as Vec3;
  const e = new Matrix4().makeRotationFromQuaternion(new Quaternion(...t.quat)).elements;
  // Column k of the rotation = local axis k in world space; it lies mostly along one world axis.
  const size = [0, 1, 2].map((k) => {
    const col = [Math.abs(e[k * 4]), Math.abs(e[k * 4 + 1]), Math.abs(e[k * 4 + 2])];
    const w = col[0] >= col[1] && col[0] >= col[2] ? 0 : col[1] >= col[2] ? 1 : 2;
    return t.size[k] * f[w];
  }) as Vec3;
  return snapKind(kind, { pos, quat: t.quat, size });
}

/** Duplicate goes one box-width over, along the ground axis closest to screen-right. */
export function duplicateOffset(b: SelBox, right: { x: number; z: number }): Vec3 {
  const s = boxSize(b);
  if (Math.abs(right.x) >= Math.abs(right.z)) return [Math.sign(right.x || 1) * s[0], 0, 0];
  return [0, 0, Math.sign(right.z) * s[2]];
}

/** The box as a block-shaped object, so the block grab-handle helpers work on it. */
export function boxAsBlock(b: SelBox): Block {
  return { id: -1, kind: 'block', pos: boxCenter(b), quat: [0, 0, 0, 1], size: boxSize(b), color: '', dynamic: false, wreck: false, rev: 0 };
}
