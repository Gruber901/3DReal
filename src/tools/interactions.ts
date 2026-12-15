import { Plane, Quaternion, Vector2, Vector3 } from 'three';
import type { Pointer } from '../input/pointer';
import {
  closestLineParam,
  localAxisFor,
  nearestWorldAxis,
  quatAngle,
  snapKind,
  snapQuat,
  snapQuatSoft,
  WALL_T,
  worldExtents,
  type Quat,
  type Vec3,
} from '../scene/grid';
import { HANDLE_SIGNS, handleWorld } from '../scene/handles';
import { minCenterY, posOf, quatOf, snapped, type Ctx } from './context';
import { isTap, tapLimits } from './tap';

/** An in-progress pointer gesture (one per pressed pointer, or one for both hands). */
export interface Interaction {
  readonly blockId?: number;
  update(now: number): void;
  end(now: number): void;
}

/** Swallows a press (e.g. an instant action or a UI click) until release. */
export class Noop implements Interaction {
  update(): void {}
  end(): void {}
}

/** A press resting on a block without changing it (Edit mode: the selected block's middle). */
export class Touch implements Interaction {
  constructor(readonly blockId: number) {}
  update(): void {}
  end(): void {}
}

const aspectNdc = (p: Pointer) => new Vector2(p.ndc.x * (window.innerWidth / window.innerHeight), p.ndc.y);

// ---------------------------------------------------------------------------- camera

/**
 * One-hand zoom: compare the hand's depth to where it was at pinch time. A dead zone keeps
 * small accidental depth changes (and palm-size noise from turning the hand) from zooming.
 */
class DepthZoom {
  private depth0: number;
  private radius0: number;
  constructor(
    private ctx: Ctx,
    private p: Pointer,
  ) {
    this.depth0 = p.depth;
    this.radius0 = ctx.world.rig.radius;
  }
  update(): void {
    if (!this.p.hasDepth) return;
    const DEAD = 0.1;
    const l = Math.log(this.p.depth / this.depth0);
    const eff = Math.sign(l) * Math.max(0, Math.abs(l) - DEAD);
    // Push the hand toward the screen (depth grows) = zoom in.
    this.ctx.world.rig.setRadius(this.radius0 * Math.exp(-eff * 2.2));
  }
}

/** Pinch (or mouse drag) on empty space: move = orbit, push/pull = zoom. */
export class OrbitDrag implements Interaction {
  private last: Vector2;
  private zoom: DepthZoom;
  constructor(
    private ctx: Ctx,
    private p: Pointer,
  ) {
    this.last = p.ndc.clone();
    this.zoom = new DepthZoom(ctx, p);
  }
  update(): void {
    const dx = this.p.ndc.x - this.last.x;
    const dy = this.p.ndc.y - this.last.y;
    this.last.copy(this.p.ndc);
    this.ctx.world.rig.orbit(-dx * Math.PI, dy * Math.PI * 0.6);
    this.zoom.update();
  }
  end(): void {}
}

/**
 * Both hands pinching empty space: move them together to pan ("drag the world"); spread them
 * apart to zoom in, bring them together to zoom out.
 */
export class TwoHandPan implements Interaction {
  private lastMid: Vector2;
  private sep0: number;
  private radius0: number;
  constructor(
    private ctx: Ctx,
    private a: Pointer,
    private b: Pointer,
  ) {
    this.lastMid = this.mid();
    this.sep0 = this.sep();
    this.radius0 = ctx.world.rig.radius;
  }
  private mid(): Vector2 {
    return this.a.ndc.clone().add(this.b.ndc).multiplyScalar(0.5);
  }
  private sep(): number {
    return Math.max(0.05, aspectNdc(this.a).distanceTo(aspectNdc(this.b)));
  }
  update(): void {
    const m = this.mid();
    this.ctx.world.rig.pan(m.x - this.lastMid.x, m.y - this.lastMid.y);
    this.lastMid = m;
    this.ctx.world.rig.setRadius((this.radius0 * this.sep0) / this.sep());
  }
  end(): void {}
}

// ---------------------------------------------------------------------------- move

/**
 * Grab a block and carry it. Hands move it along their ray, with depth scaled by how much
 * closer/farther the hand is than at grab time (so grabbing never makes the block jump).
 * The mouse drags on a horizontal plane (Shift: vertical plane).
 */
export class Grab implements Interaction {
  private dist0: number;
  private depth0: number;
  private offset: Vector3;
  private plane = new Plane();
  private planeShift: boolean | null = null;
  private grabPoint: Vector3;
  private samples: { t: number; p: Vector3 }[] = [];
  private ndc0: Vector2;
  /** False until the pointer has clearly moved, so a quick tap (half a double-pinch) never nudges the block. */
  moved = false;
  /** Can this press count as a tap (half a double-pinch)? False for a block Create just spawned. */
  tappable = true;
  /** Set on release: the press was a tap, and the block was put back exactly where it was. */
  tapped = false;
  /** Where the press started, in screen px. */
  readonly press: { x: number; y: number };
  private pos0: Vector3;
  private quat0: Quaternion;
  /** Farthest the pointer got from where it pressed: screen px, and |log depth ratio|. */
  private maxPx = 0;
  private maxDepth = 0;
  /**
   * Leave the undo step open on release (a thrown wrecking ball: everything it smashes in
   * flight joins the same step; the tool manager commits once it settles).
   */
  deferCommit = false;
  readonly t0: number;

  constructor(
    private ctx: Ctx,
    readonly blockId: number,
    private p: Pointer,
    hitPoint: Vector3,
    now: number,
  ) {
    this.t0 = now;
    this.ndc0 = p.ndc.clone();
    this.press = p.screen();
    const b = ctx.store.get(blockId)!;
    this.pos0 = posOf(b);
    this.quat0 = quatOf(b);
    ctx.history.begin();
    ctx.physics.hold(blockId);
    this.dist0 = Math.max(0.5, hitPoint.clone().sub(p.ray.origin).dot(p.ray.direction));
    this.depth0 = p.depth;
    this.grabPoint = p.ray.at(this.dist0, new Vector3());
    this.offset = posOf(b).sub(this.grabPoint);
    this.samples.push({ t: now, p: posOf(b) });
  }

  private target(): Vector3 | null {
    const { p, ctx } = this;
    if (p.hasDepth) {
      const dist = this.dist0 * Math.pow(p.depth / this.depth0, ctx.settings.depthGain);
      return p.ray.at(Math.min(300, Math.max(0.5, dist)), new Vector3());
    }
    if (this.planeShift !== p.shift) {
      this.planeShift = p.shift;
      if (p.shift) {
        const n = ctx.world.camera.getWorldDirection(new Vector3()).setY(0);
        if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
        this.plane.setFromNormalAndCoplanarPoint(n.normalize(), this.grabPoint);
      } else {
        this.plane.setFromNormalAndCoplanarPoint(new Vector3(0, 1, 0), this.grabPoint);
      }
    }
    return p.ray.intersectPlane(this.plane, new Vector3());
  }

  update(now: number): void {
    const b = this.ctx.store.get(this.blockId);
    if (!b) return;
    const px = Math.hypot((this.p.ndc.x - this.ndc0.x) * window.innerWidth, (this.p.ndc.y - this.ndc0.y) * window.innerHeight) / 2;
    const dz = this.p.hasDepth ? Math.abs(Math.log(this.p.depth / this.depth0)) : 0;
    this.maxPx = Math.max(this.maxPx, px);
    this.maxDepth = Math.max(this.maxDepth, dz);
    if (!this.moved) {
      // Hands jitter, and the pinch point slides while the fingers close: a wider dead zone.
      const hand = this.p.source !== 'mouse';
      if (px < (hand ? 14 : 6) && dz < (hand ? 0.1 : 0.05)) return;
      this.moved = true;
    }
    const t = this.target();
    if (!t) return;
    this.grabPoint.copy(t);
    let pos = t.add(this.offset);
    pos.y = Math.max(pos.y, minCenterY(b));
    // Carried blocks can't pass through walls (a carried wall goes anywhere).
    if (b.kind !== 'wall') {
      const c = this.ctx.physics.clampMove(b, [pos.x, pos.y, pos.z]);
      pos = new Vector3(c[0], Math.max(c[1], minCenterY(b)), c[2]);
    }
    this.ctx.store.setPose(this.blockId, [pos.x, pos.y, pos.z]);
    this.samples.push({ t: now, p: pos.clone() });
    while (this.samples.length > 2 && now - this.samples[0].t > 120) this.samples.shift();
    if (!b.dynamic) {
      const s = snapped(b);
      this.ctx.world.showGhost(new Vector3(...s.pos), s.quat, s.size);
    }
  }

  end(now: number): void {
    const { ctx } = this;
    ctx.world.showGhost(null);
    const b = ctx.store.get(this.blockId);
    if (!b) {
      ctx.physics.release(this.blockId);
      ctx.history.commit();
      return;
    }
    this.tapped = this.tappable && isTap(tapLimits(this.p.source), now - this.t0, this.maxPx, this.maxDepth);
    if (this.tapped) {
      // A tap never moves or throws the block, even if the hand drifted past the dead zone.
      ctx.store.setPose(this.blockId, [this.pos0.x, this.pos0.y, this.pos0.z], [this.quat0.x, this.quat0.y, this.quat0.z, this.quat0.w]);
      this.samples = [{ t: now, p: this.pos0.clone() }];
    }
    if (b.dynamic) {
      const first = this.samples[0];
      const last = this.samples[this.samples.length - 1];
      const dt = (last.t - first.t) / 1000;
      const v = dt > 0.01 ? last.p.clone().sub(first.p).divideScalar(dt) : new Vector3();
      if (v.length() > 30) v.setLength(30);
      ctx.physics.release(this.blockId, v); // kinematic -> dynamic, launched with hand velocity
    } else {
      ctx.physics.release(this.blockId);
      const s = snapped(b);
      ctx.store.update(this.blockId, { pos: s.pos, quat: s.quat, size: s.size });
    }
    if (!this.deferCommit) ctx.history.commit();
  }
}

// ---------------------------------------------------------------------------- resize

/**
 * Drag a face handle (resize along that axis) or a corner handle (scale on all three axes).
 * The opposite face/corner stays fixed; the dragged one follows the pointer. Hands move the
 * handle in 3D (with push/pull depth, like carrying a block); the mouse drags a face along
 * its normal, and a corner on a plane facing the camera.
 */
export class HandleDrag implements Interaction {
  private signs: [number, number, number];
  private q: Quaternion;
  private qInv: Quaternion;
  private c0: Vector3;
  private size0: Vec3;
  private fixedLocal: Vector3;
  private handle0: Vector3;
  private dist0: number;
  private depth0: number;
  private offset: Vector3;
  private plane = new Plane();
  private planeShift: boolean | null = null;

  constructor(
    private ctx: Ctx,
    readonly blockId: number,
    private p: Pointer,
    readonly handle: number,
  ) {
    const handleIndex = handle;
    const b = ctx.store.get(blockId)!;
    ctx.history.begin();
    ctx.physics.hold(blockId);
    this.signs = [...HANDLE_SIGNS[handleIndex]] as [number, number, number];
    // A wall's thickness (local z) never changes.
    if (b.kind === 'wall') this.signs[2] = 0;
    this.q = quatOf(b);
    this.qInv = this.q.clone().invert();
    this.c0 = posOf(b);
    this.size0 = [...b.size];
    this.fixedLocal = new Vector3(
      (-this.signs[0] * b.size[0]) / 2,
      (-this.signs[1] * b.size[1]) / 2,
      (-this.signs[2] * b.size[2]) / 2,
    );
    this.handle0 = handleWorld(b, handleIndex);
    this.dist0 = Math.max(0.5, this.handle0.clone().sub(p.ray.origin).dot(p.ray.direction));
    this.depth0 = p.depth;
    this.offset = this.handle0.clone().sub(p.ray.at(this.dist0, new Vector3()));
  }

  /** Where the dragged handle should be now (world space). */
  private target(): Vector3 | null {
    const { p, ctx } = this;
    if (p.hasDepth) {
      const dist = this.dist0 * Math.pow(p.depth / this.depth0, ctx.settings.depthGain);
      return p.ray.at(Math.min(300, Math.max(0.5, dist)), new Vector3()).add(this.offset);
    }
    const axes = this.signs.filter((s) => s !== 0).length;
    if (axes === 1) {
      const n = new Vector3(...this.signs).applyQuaternion(this.q);
      const t = closestLineParam(p.ray.origin, p.ray.direction, this.handle0, n);
      return this.handle0.clone().addScaledVector(n, t);
    }
    // Corner: move on a plane facing the camera, so the corner stays under the cursor.
    if (this.planeShift === null) {
      this.planeShift = true;
      const n = ctx.world.camera.getWorldDirection(new Vector3()).negate();
      this.plane.setFromNormalAndCoplanarPoint(n, this.handle0);
    }
    return p.ray.intersectPlane(this.plane, new Vector3());
  }

  update(): void {
    const b = this.ctx.store.get(this.blockId);
    if (!b) return;
    const t = this.target();
    if (!t) return;
    t.y = Math.max(t.y, 0); // never drag below the ground
    const local = t.sub(this.c0).applyQuaternion(this.qInv);
    // Faces and corners both follow the pointer: each grabbed axis stretches from the fixed
    // side to wherever the hand is (a corner moves on all three axes, so it stays under the hand).
    const size: Vec3 = [...this.size0];
    const center = new Vector3();
    for (let i = 0; i < 3; i++) {
      const s = this.signs[i];
      if (s === 0) continue;
      const fixed = this.fixedLocal.getComponent(i);
      const raw = s * (local.getComponent(i) - fixed);
      const len = b.dynamic ? Math.min(64, Math.max(0.25, raw)) : Math.min(64, Math.max(1, Math.round(raw)));
      size[i] = len;
      center.setComponent(i, fixed + (s * len) / 2);
    }
    const pos = center.applyQuaternion(this.q).add(this.c0);
    const same =
      size.every((v, i) => Math.abs(v - b.size[i]) < 1e-4) &&
      Math.abs(pos.x - b.pos[0]) < 1e-4 &&
      Math.abs(pos.y - b.pos[1]) < 1e-4 &&
      Math.abs(pos.z - b.pos[2]) < 1e-4;
    if (!same) this.ctx.store.update(this.blockId, { size, pos: [pos.x, pos.y, pos.z] });
  }

  end(): void {
    const b = this.ctx.store.get(this.blockId);
    this.ctx.physics.release(this.blockId, b?.dynamic ? new Vector3() : undefined);
    if (b && !b.dynamic) {
      const s = snapped(b);
      this.ctx.store.update(this.blockId, s);
    }
    this.ctx.history.commit();
  }
}

/** Two-hand pinch: spread/squeeze scales the block along the axis the hands are lined up on. */
export class TwoHandScale implements Interaction {
  private sep0: number;
  private axis: 0 | 1 | 2;
  private size0: Vec3;
  private pos0: Vector3;

  constructor(
    private ctx: Ctx,
    readonly blockId: number,
    private a: Pointer,
    private b: Pointer,
  ) {
    const blk = ctx.store.get(blockId)!;
    ctx.history.begin();
    ctx.physics.hold(blockId);
    const v = aspectNdc(b).sub(aspectNdc(a));
    this.sep0 = Math.max(0.08, v.length());
    let worldAxis: Vector3;
    if (Math.abs(v.x) >= Math.abs(v.y)) {
      const right = new Vector3(1, 0, 0).applyQuaternion(ctx.world.camera.quaternion);
      worldAxis = nearestWorldAxis(right, [0, 2]);
    } else {
      worldAxis = new Vector3(0, 1, 0);
    }
    this.axis = localAxisFor(worldAxis, quatOf(blk)).axis;
    this.size0 = [...blk.size];
    this.pos0 = posOf(blk);
  }

  update(): void {
    const blk = this.ctx.store.get(this.blockId);
    if (!blk) return;
    if (blk.kind === 'wall' && this.axis === 2) return; // fixed thickness
    const sep = aspectNdc(this.b).distanceTo(aspectNdc(this.a));
    const ratio = sep / this.sep0;
    const raw = this.size0[this.axis] * ratio;
    const len = blk.dynamic ? Math.min(64, Math.max(0.25, raw)) : Math.min(64, Math.max(1, Math.round(raw)));
    if (Math.abs(len - blk.size[this.axis]) < 1e-4) return;
    const size: Vec3 = [...this.size0];
    size[this.axis] = len;
    let pos: Vec3 = [this.pos0.x, this.pos0.y, this.pos0.z];
    if (!blk.dynamic) pos = snapKind(blk.kind, { pos, quat: blk.quat, size }).pos;
    else pos[1] = Math.max(pos[1], worldExtents(size, quatOf(blk)).y / 2);
    this.ctx.store.update(this.blockId, { size, pos });
  }

  end(): void {
    const blk = this.ctx.store.get(this.blockId);
    this.ctx.physics.release(this.blockId, blk?.dynamic ? new Vector3() : undefined);
    this.ctx.history.commit();
  }
}

// ---------------------------------------------------------------------------- rotate

const AXES = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];

/** World direction of a block's local axis (the axis of rotation ring `axis`). */
export function ringAxisWorld(quat: Quat, axis: 0 | 1 | 2): Vector3 {
  return AXES[axis].clone().applyQuaternion(new Quaternion(...quat)).normalize();
}

/**
 * Pinch a rotation ring and drag around it: the block turns about that ring's axis, following
 * the pointer's angle around the block's on-screen center. Any angle is allowed; within a few
 * degrees of a 90° orientation it clicks onto it (live, so you feel it while dragging).
 */
export class RingDrag implements Interaction {
  private q0: Quaternion;
  private pos0: Vector3;
  private axisW: Vector3;
  private last: number;
  private total = 0;
  private sign: number;
  /** Turn so far in degrees (for the readout), and whether it has clicked onto a 90° orientation. */
  angleDeg = 0;
  snappedNow = false;
  private startSquare: boolean;

  constructor(
    private ctx: Ctx,
    readonly blockId: number,
    private p: Pointer,
    readonly axis: 0 | 1 | 2,
  ) {
    const b = ctx.store.get(blockId)!;
    ctx.history.begin();
    ctx.physics.hold(blockId);
    this.q0 = quatOf(b);
    this.pos0 = posOf(b);
    this.axisW = ringAxisWorld(b.quat, axis);
    this.startSquare = quatAngle(snapQuat(this.q0), this.q0) < 1e-4;
    // Axis pointing at the camera: counter-clockwise on screen = positive rotation.
    this.sign = this.axisW.dot(ctx.world.camera.position.clone().sub(this.pos0)) >= 0 ? 1 : -1;
    this.last = this.angle();
  }

  /** Block center on screen (for the angle readout). */
  get center(): Vector3 {
    return this.pos0.clone();
  }

  private angle(): number {
    const c = this.pos0.clone().project(this.ctx.world.camera);
    const ax = window.innerWidth / window.innerHeight;
    return Math.atan2(this.p.ndc.y - c.y, (this.p.ndc.x - c.x) * ax);
  }

  /** Orientation after the current turn, soft-snapped onto a 90° orientation when close. */
  private current(): Quaternion {
    const raw = new Quaternion().setFromAxisAngle(this.axisW, this.total * this.sign).multiply(this.q0);
    const q = snapQuatSoft(raw);
    this.snappedNow = quatAngle(q, raw) > 1e-6 || quatAngle(snapQuat(raw), raw) < 1e-6;
    const deg = (this.total * this.sign * 180) / Math.PI;
    // A square block that clicked into place has turned a whole number of quarter turns.
    this.angleDeg = Math.round(this.snappedNow && this.startSquare ? Math.round(deg / 90) * 90 : deg);
    return q;
  }

  /** Final transform: grid blocks keep the angle but land on cells; physics blocks stay put. */
  private settled(q: Quaternion) {
    const b = this.ctx.store.get(this.blockId)!;
    const quat: Quat = [q.x, q.y, q.z, q.w];
    if (!b.dynamic) return snapKind(b.kind, { pos: [this.pos0.x, this.pos0.y, this.pos0.z], quat, size: b.size });
    const y = Math.max(this.pos0.y, worldExtents(b.size, q).y / 2);
    return { pos: [this.pos0.x, y, this.pos0.z] as Vec3, quat, size: b.size };
  }

  update(): void {
    if (!this.ctx.store.get(this.blockId)) return;
    const a = this.angle();
    let d = a - this.last;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    this.last = a;
    this.total += d;
    const q = this.current();
    this.ctx.store.setPose(this.blockId, [this.pos0.x, this.pos0.y, this.pos0.z], [q.x, q.y, q.z, q.w]);
  }

  end(): void {
    const { ctx } = this;
    const b = ctx.store.get(this.blockId);
    if (b) {
      const s = this.settled(this.current());
      ctx.store.update(this.blockId, { pos: s.pos, quat: s.quat, size: s.size });
    }
    ctx.physics.release(this.blockId, b?.dynamic ? new Vector3() : undefined);
    ctx.history.commit();
  }
}

// ---------------------------------------------------------------------------- walls

/** New walls are this tall (cells). */
export const WALL_HEIGHT = 4;
/** Walls are drawn on the ground grid, not out in the void. */
const WALL_GRID_HALF = 30;

/**
 * Create → Wall: pinch the ground and drag. The wall runs along the grid line from the
 * pinch point to the pointer, along x or z (whichever the drag is mostly along), in whole cells.
 */
export class WallDraw implements Interaction {
  private sx: number;
  private sz: number;
  private id: number | null = null;

  constructor(
    private ctx: Ctx,
    private p: Pointer,
    ground: Vector3,
  ) {
    ctx.history.begin();
    this.sx = Math.round(ground.x);
    this.sz = Math.round(ground.z);
  }

  get blockId(): number | undefined {
    return this.id ?? undefined;
  }

  update(): void {
    const { ctx } = this;
    const g = ctx.world.intersectGround(this.p.ray);
    if (!g) return;
    const clamp = (v: number) => Math.max(-WALL_GRID_HALF, Math.min(WALL_GRID_HALF, Math.round(v)));
    const dx = clamp(g.x) - this.sx;
    const dz = clamp(g.z) - this.sz;
    const alongX = Math.abs(dx) >= Math.abs(dz);
    const len = Math.abs(alongX ? dx : dz);
    if (len === 0) {
      if (this.id !== null) ctx.store.remove(this.id);
      this.id = null;
      return;
    }
    const h = WALL_HEIGHT;
    const pos: Vec3 = alongX ? [this.sx + dx / 2, h / 2, this.sz] : [this.sx, h / 2, this.sz + dz / 2];
    // Local x is the wall's length; turning 90° about y lays it along z.
    const quat: Quat = alongX ? [0, 0, 0, 1] : [0, Math.SQRT1_2, 0, Math.SQRT1_2];
    const size: Vec3 = [len, h, WALL_T];
    if (this.id === null || !ctx.store.get(this.id)) {
      this.id = ctx.store.add({ kind: 'wall', pos, quat, size, color: ctx.settings.color }).id;
    } else {
      ctx.store.update(this.id, { pos, quat, size });
    }
  }

  end(): void {
    this.ctx.history.commit();
  }
}
