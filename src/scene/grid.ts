import { Euler, Matrix4, Quaternion, Vector3 } from 'three';

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

/** All 24 axis-aligned orientations of a box. */
const AXIS_ROTATIONS: Quaternion[] = (() => {
  const out: Quaternion[] = [];
  const h = Math.PI / 2;
  for (let x = 0; x < 4; x++)
    for (let y = 0; y < 4; y++)
      for (let z = 0; z < 4; z++) {
        const q = new Quaternion().setFromEuler(new Euler(x * h, y * h, z * h));
        if (!out.some((o) => Math.abs(o.dot(q)) > 0.999)) out.push(q);
      }
  return out;
})();
export const AXIS_ROTATION_COUNT = AXIS_ROTATIONS.length;

/** Snap a rotation to the nearest of the 24 axis-aligned orientations. */
export function snapQuat(q: Quaternion): Quaternion {
  let best = AXIS_ROTATIONS[0];
  let bestDot = -1;
  for (const c of AXIS_ROTATIONS) {
    const d = Math.abs(c.dot(q));
    if (d > bestDot) {
      bestDot = d;
      best = c;
    }
  }
  return best.clone();
}

/** Size of the axis-aligned bounding box of a rotated box. */
export function worldExtents(size: Vec3, q: Quaternion): Vector3 {
  const e = new Matrix4().makeRotationFromQuaternion(q).elements;
  return new Vector3(
    Math.abs(e[0]) * size[0] + Math.abs(e[4]) * size[1] + Math.abs(e[8]) * size[2],
    Math.abs(e[1]) * size[0] + Math.abs(e[5]) * size[1] + Math.abs(e[9]) * size[2],
    Math.abs(e[2]) * size[0] + Math.abs(e[6]) * size[1] + Math.abs(e[10]) * size[2],
  );
}

/** Snap a center coordinate so the box's min corner lands on an integer cell boundary. */
export function snapAxis(center: number, extent: number, floorAtZero = false): number {
  const e = Math.max(1, Math.round(extent));
  let min = Math.round(center - e / 2);
  if (floorAtZero) min = Math.max(0, min);
  return min + e / 2;
}

export interface Transform {
  pos: Vec3;
  quat: Quat;
  size: Vec3;
}

/** Snap a block to the voxel grid: integer sizes, 90° orientation, cell-aligned position, y >= 0. */
export function snapTransform(t: Transform): Transform {
  const q = snapQuat(new Quaternion(...t.quat));
  const size: Vec3 = [
    Math.max(1, Math.round(t.size[0])),
    Math.max(1, Math.round(t.size[1])),
    Math.max(1, Math.round(t.size[2])),
  ];
  const ext = worldExtents(size, q);
  return {
    pos: [snapAxis(t.pos[0], ext.x), snapAxis(t.pos[1], ext.y, true), snapAxis(t.pos[2], ext.z)],
    quat: [q.x, q.y, q.z, q.w],
    size,
  };
}

/** Which local box axis (0/1/2) best matches a world direction, and with what sign. */
export function localAxisFor(worldDir: Vector3, q: Quaternion): { axis: 0 | 1 | 2; sign: number } {
  const v = worldDir.clone().applyQuaternion(q.clone().invert());
  const a = [Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)];
  const axis = (a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2) as 0 | 1 | 2;
  return { axis, sign: Math.sign([v.x, v.y, v.z][axis]) || 1 };
}

/** Nearest signed world axis to v, optionally restricted to some axes. */
export function nearestWorldAxis(v: Vector3, allowed: (0 | 1 | 2)[] = [0, 1, 2]): Vector3 {
  const comps = [v.x, v.y, v.z];
  let best = allowed[0];
  for (const a of allowed) if (Math.abs(comps[a]) > Math.abs(comps[best])) best = a;
  const out = new Vector3();
  out.setComponent(best, Math.sign(comps[best]) || 1);
  return out;
}

/** Parameter t along line (p + t*n) of the point closest to the ray (o + s*d). */
export function closestLineParam(o: Vector3, d: Vector3, p: Vector3, n: Vector3): number {
  const w0 = o.clone().sub(p);
  const a = d.dot(d);
  const b = d.dot(n);
  const c = n.dot(n);
  const dd = d.dot(w0);
  const e = n.dot(w0);
  const denom = a * c - b * b;
  if (Math.abs(denom) < 1e-6) return 0;
  return (a * e - b * dd) / denom;
}

/** Round an angle to the nearest multiple of 90°. */
export function snapAngle90(a: number): number {
  const h = Math.PI / 2;
  return Math.round(a / h) * h;
}
