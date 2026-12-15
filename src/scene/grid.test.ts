import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { AXIS_ROTATION_COUNT, closestLineParam, localAxisFor, snapAngle90, snapAxis, snapQuat, snapQuatSoft, snapTransform, snapWall, WALL_T, worldExtents } from './grid';

describe('grid', () => {
  it('has 24 axis-aligned orientations', () => {
    expect(AXIS_ROTATION_COUNT).toBe(24);
  });

  it('snaps odd extents to half cells and even extents to whole cells', () => {
    expect(snapAxis(0.3, 1)).toBe(0.5);
    expect(snapAxis(-0.2, 1)).toBe(-0.5);
    expect(snapAxis(0.3, 2)).toBe(0);
    expect(snapAxis(1.6, 2)).toBe(2);
    expect(snapAxis(-3, 3, true)).toBe(1.5); // clamped above ground
  });

  it('snaps a messy transform onto the grid', () => {
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2 + 0.05); // ~3° off: soft-snaps to 90°
    const t = snapTransform({ pos: [0.2, 0.1, 0.4], quat: [q.x, q.y, q.z, q.w], size: [2.4, 0.6, 1] });
    expect(t.size).toEqual([2, 1, 1]);
    const ext = worldExtents(t.size, new Quaternion(...t.quat));
    expect(ext.x).toBeCloseTo(1);
    expect(ext.z).toBeCloseTo(2);
    expect(t.pos[1]).toBe(0.5);
    expect(t.pos[0]).toBe(0.5);
    expect(t.pos[2]).toBe(0);
  });

  it('snapQuat picks the nearest 90° orientation', () => {
    const q = snapQuat(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.6));
    expect(Math.abs(q.w)).toBeCloseTo(1);
  });

  it('maps a world direction to the right local axis', () => {
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
    expect(localAxisFor(new Vector3(1, 0, 0), q).axis).toBe(2);
    expect(localAxisFor(new Vector3(0, 1, 0), q).axis).toBe(1);
  });

  it('finds the closest point on a line to a ray', () => {
    // Ray looking down -z at x=0, y=3; line along +y through origin.
    const t = closestLineParam(new Vector3(0, 3, 10), new Vector3(0, 0, -1), new Vector3(0, 0, 0), new Vector3(0, 1, 0));
    expect(t).toBeCloseTo(3);
  });

  it('rounds angles to 90°', () => {
    expect(snapAngle90(1.4)).toBeCloseTo(Math.PI / 2);
    expect(snapAngle90(0.6)).toBe(0);
  });
});

describe('wall snapping', () => {
  const H = Math.SQRT1_2;
  it('puts a wall along x on a grid line in z, whole cells in x, standing on the ground', () => {
    const s = snapWall({ pos: [1.3, 2.4, 3.4], quat: [0, 0, 0, 1], size: [3.2, 3.8, 1] });
    expect(s.size).toEqual([3, 4, WALL_T]);
    expect(s.pos[0]).toBeCloseTo(1.5); // 3 cells wide: min corner on an integer
    expect(s.pos[1]).toBeCloseTo(2);
    expect(s.pos[2]).toBe(3); // thin axis centered on the grid line
  });
  it('puts a wall turned 90° about y on a grid line in x', () => {
    const s = snapWall({ pos: [-2.4, 2, 0.2], quat: [0, H, 0, H], size: [2, 4, WALL_T] });
    expect(s.pos[0]).toBe(-2);
    expect(s.pos[2]).toBeCloseTo(0); // 2 cells long along z
    expect(s.size[2]).toBe(WALL_T);
  });
  it('keeps a wall lying flat above the ground', () => {
    const s = snapWall({ pos: [0.5, -0.3, 0.5], quat: [H, 0, 0, H], size: [1, 1, WALL_T] });
    expect(s.pos[1]).toBeCloseTo(WALL_T / 2);
  });
});

describe('free rotation', () => {
  const yRot = (deg: number) => new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (deg * Math.PI) / 180);
  it('keeps a free angle but clicks onto 90° steps when close', () => {
    expect(Math.abs(snapQuatSoft(yRot(37)).dot(yRot(37)))).toBeCloseTo(1);
    expect(Math.abs(snapQuatSoft(yRot(87)).dot(yRot(90)))).toBeCloseTo(1);
    expect(Math.abs(snapQuatSoft(yRot(3)).dot(yRot(0)))).toBeCloseTo(1);
  });
  it('keeps a tilted grid block on cells and above the ground', () => {
    const q = yRot(30);
    const tilted = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 6);
    const s = snapTransform({ pos: [0.3, 0.2, 0.1], quat: [q.x, q.y, q.z, q.w], size: [2, 1, 1] });
    expect(Math.abs(new Quaternion(...s.quat).dot(q))).toBeCloseTo(1);
    expect(s.size).toEqual([2, 1, 1]);
    const ext = worldExtents(s.size, q);
    const e = Math.max(1, Math.round(ext.x));
    expect((s.pos[0] - e / 2) % 1).toBeCloseTo(0);
    const t = snapTransform({ pos: [0, 0, 0], quat: [tilted.x, tilted.y, tilted.z, tilted.w], size: [1, 1, 1] });
    expect(t.pos[1]).toBeGreaterThanOrEqual(worldExtents(t.size, tilted).y / 2 - 1e-9);
  });
});
