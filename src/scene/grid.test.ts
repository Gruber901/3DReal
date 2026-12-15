import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { AXIS_ROTATION_COUNT, closestLineParam, localAxisFor, snapAngle90, snapAxis, snapQuat, snapTransform, worldExtents } from './grid';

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
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2 + 0.2);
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
