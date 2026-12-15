import { Plane, Quaternion, Vector2, Vector3 } from 'three';
import type { Pointer } from '../input/pointer';
import { closestLineParam, localAxisFor, nearestWorldAxis, snapTransform, worldExtents, type Vec3 } from '../scene/grid';
import { HANDLE_SIGNS, handleWorld } from '../scene/handles';
import { minCenterY, posOf, quatOf, snapped, type Ctx } from './context';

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

  constructor(
    private ctx: Ctx,
    readonly blockId: number,
    private p: Pointer,
    hitPoint: Vector3,
    now: number,
  ) {
    const b = ctx.store.get(blockId)!;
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
    const t = this.target();
    if (!t) return;
    this.grabPoint.copy(t);
    const pos = t.add(this.offset);
    pos.y = Math.max(pos.y, minCenterY(b));
    this.ctx.store.setPose(this.blockId, [pos.x, pos.y, pos.z]);
    this.samples.push({ t: now, p: pos.clone() });
    while (this.samples.length > 2 && now - this.samples[0].t > 120) this.samples.shift();
    if (!b.dynamic) {
      const s = snapped(b);
      this.ctx.world.showGhost(new Vector3(...s.pos), s.quat, s.size);
    }
  }

  end(): void {
    const { ctx } = this;
    ctx.world.showGhost(null);
    const b = ctx.store.get(this.blockId);
    if (!b) {
      ctx.physics.release(this.blockId);
      ctx.history.commit();
      return;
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
    ctx.history.commit();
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
    this.signs = HANDLE_SIGNS[handleIndex];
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
    const sep = aspectNdc(this.b).distanceTo(aspectNdc(this.a));
    const ratio = sep / this.sep0;
    const raw = this.size0[this.axis] * ratio;
    const len = blk.dynamic ? Math.min(64, Math.max(0.25, raw)) : Math.min(64, Math.max(1, Math.round(raw)));
    if (Math.abs(len - blk.size[this.axis]) < 1e-4) return;
    const size: Vec3 = [...this.size0];
    size[this.axis] = len;
    let pos: Vec3 = [this.pos0.x, this.pos0.y, this.pos0.z];
    if (!blk.dynamic) pos = snapTransform({ pos, quat: blk.quat, size }).pos;
    else pos[1] = Math.max(pos[1], worldExtents(size, quatOf(blk)).y / 2);
    this.ctx.store.update(this.blockId, { size, pos });
  }

  end(): void {
    const blk = this.ctx.store.get(this.blockId);
    this.ctx.physics.release(this.blockId, blk?.dynamic ? new Vector3() : undefined);
    this.ctx.history.commit();
  }
}
