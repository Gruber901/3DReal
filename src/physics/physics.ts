import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import type { Block, BlockStore } from '../scene/blocks';
import type { Vec3 } from '../scene/grid';

type BodyType = RAPIER.RigidBodyType;

interface Entry {
  body: RAPIER.RigidBody;
  collider: number;
  rev: number;
  type: BodyType;
}

const STEP = 1 / 60;
/** A wrecking ball smashes what it touches while moving faster than this (units/s). */
export const SMASH_SPEED = 3;
/** Blocks knocked loose fly off with this share of the wrecking ball's velocity. */
const SMASH_TRANSFER = 0.8;
const MAX_KNOCK_SPEED = 30;

/**
 * Rapier world mirroring the block store.
 * - static blocks  -> fixed bodies (so dynamic blocks can land on them)
 * - dynamic blocks -> dynamic rigid bodies
 * - held blocks    -> kinematic bodies that follow the hand and push things around
 * - wrecking balls  -> any of the above; `smash()` knocks loose the grid blocks they hit
 */
export class Physics {
  private world: RAPIER.World;
  private entries = new Map<number, Entry>();
  private held = new Set<number>();
  private releaseVel = new Map<number, Vector3>();
  /** Collider handles of walls (carried blocks are stopped by these). */
  private walls = new Set<number>();
  /** Collider handle -> block id. */
  private owner = new Map<number, number>();
  /** Wrecking balls: last position and measured velocity (works whether held or flying). */
  private wreckTrack = new Map<number, { pos: Vector3; vel: Vector3 }>();
  private acc = 0;

  private constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81 * 2, z: 0 });
    this.world.timestep = STEP;
    const ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(200, 0.5, 200).setFriction(0.8), ground);
  }

  static async create(): Promise<Physics> {
    await RAPIER.init();
    return new Physics();
  }

  hold(id: number): void {
    this.held.add(id);
    this.releaseVel.delete(id);
  }

  /** Stop holding; dynamic blocks are launched with `velocity` (throwing). */
  release(id: number, velocity?: Vector3): void {
    this.held.delete(id);
    if (velocity) this.releaseVel.set(id, velocity.clone());
  }

  isHeld(id: number): boolean {
    return this.held.has(id);
  }

  private drop(id: number, e: Entry): void {
    this.walls.delete(e.collider);
    this.owner.delete(e.collider);
    this.world.removeRigidBody(e.body);
    this.entries.delete(id);
  }

  private desiredType(id: number, dynamic: boolean): BodyType {
    if (this.held.has(id)) return RAPIER.RigidBodyType.KinematicPositionBased;
    return dynamic ? RAPIER.RigidBodyType.Dynamic : RAPIER.RigidBodyType.Fixed;
  }

  /** Create, rebuild or remove bodies so they match the store. */
  sync(store: BlockStore): void {
    for (const [id, e] of this.entries) {
      if (!store.blocks.has(id)) {
        this.drop(id, e);
        this.held.delete(id);
      }
    }
    for (const b of store.blocks.values()) {
      const type = this.desiredType(b.id, b.dynamic);
      let e = this.entries.get(b.id);
      if (!e || e.rev !== b.rev) {
        if (e) this.drop(b.id, e);
        const wall = b.kind === 'wall';
        const desc = new RAPIER.RigidBodyDesc(type)
          .setTranslation(b.pos[0], b.pos[1], b.pos[2])
          .setRotation({ x: b.quat[0], y: b.quat[1], z: b.quat[2], w: b.quat[3] })
          // Walls are thin: continuous collision keeps fast blocks from tunneling through.
          .setCcdEnabled(!wall);
        const body = this.world.createRigidBody(desc);
        // Fixed voxels are shrunk a hair so face-adjacent blocks never report contact.
        const shrink = b.dynamic || wall ? 0 : 0.002;
        const col = this.world.createCollider(
          RAPIER.ColliderDesc.cuboid(b.size[0] / 2 - shrink, b.size[1] / 2 - shrink, b.size[2] / 2 - shrink)
            .setFriction(wall ? 0.3 : 0.7)
            .setRestitution(wall ? 0.35 : 0.1),
          body,
        );
        if (wall) this.walls.add(col.handle);
        this.owner.set(col.handle, b.id);
        e = { body, collider: col.handle, rev: b.rev, type };
        this.entries.set(b.id, e);
      } else if (e.type !== type) {
        e.body.setBodyType(type, true);
        e.type = type;
      }
      if (type === RAPIER.RigidBodyType.Dynamic) {
        const v = this.releaseVel.get(b.id);
        if (v) {
          e.body.setLinvel({ x: v.x, y: v.y, z: v.z }, true);
          e.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
          this.releaseVel.delete(b.id);
        }
      } else if (type === RAPIER.RigidBodyType.KinematicPositionBased) {
        e.body.setNextKinematicTranslation({ x: b.pos[0], y: b.pos[1], z: b.pos[2] });
        e.body.setNextKinematicRotation({ x: b.quat[0], y: b.quat[1], z: b.quat[2], w: b.quat[3] });
      }
    }
  }

  /** Advance the simulation with a fixed timestep and copy dynamic poses back into the store. */
  step(dt: number, store: BlockStore): void {
    this.acc = Math.min(this.acc + dt, STEP * 4);
    let stepped = false;
    while (this.acc >= STEP) {
      this.world.step();
      this.acc -= STEP;
      stepped = true;
    }
    if (!stepped) return;
    for (const [id, e] of this.entries) {
      if (e.type !== RAPIER.RigidBodyType.Dynamic) continue;
      const t = e.body.translation();
      if (t.y < -40) {
        store.remove(id); // fell off the world
        continue;
      }
      const r = e.body.rotation();
      store.setPose(id, [t.x, t.y, t.z], [r.x, r.y, r.z, r.w]);
    }
  }

  /**
   * Where block `b` (being carried) can get to on its way from where it is to `to` without
   * passing through a wall: it stops at the wall and slides along it.
   */
  clampMove(b: Block, to: Vec3): Vec3 {
    if (!this.walls.size) return to;
    const shape = new RAPIER.Cuboid(
      Math.max(0.01, b.size[0] / 2 - 0.02),
      Math.max(0.01, b.size[1] / 2 - 0.02),
      Math.max(0.01, b.size[2] / 2 - 0.02),
    );
    const rot = { x: b.quat[0], y: b.quat[1], z: b.quat[2], w: b.quat[3] };
    const own = this.entries.get(b.id)?.collider;
    const isWall = (c: RAPIER.Collider) => this.walls.has(c.handle) && c.handle !== own;
    let pos = { x: b.pos[0], y: b.pos[1], z: b.pos[2] };
    let move = { x: to[0] - pos.x, y: to[1] - pos.y, z: to[2] - pos.z };
    for (let pass = 0; pass < 2; pass++) {
      const len = Math.hypot(move.x, move.y, move.z);
      if (len < 1e-5) break;
      const hit = this.world.castShape(pos, rot, move, shape, 0, 1, false, undefined, undefined, undefined, undefined, isWall);
      if (!hit) {
        pos = { x: pos.x + move.x, y: pos.y + move.y, z: pos.z + move.z };
        break;
      }
      // Back off a hair so the block rests against the wall, not in it.
      const t = Math.max(0, hit.time_of_impact - 0.01 / len);
      pos = { x: pos.x + move.x * t, y: pos.y + move.y * t, z: pos.z + move.z * t };
      // Slide: keep the rest of the move minus the part going into the wall.
      const r = hit.collider.rotation();
      const n = new Vector3(0, 0, 1).applyQuaternion(new Quaternion(r.x, r.y, r.z, r.w)); // wall normal
      const nx = n.x, ny = n.y, nz = n.z;
      const rest = { x: move.x * (1 - t), y: move.y * (1 - t), z: move.z * (1 - t) };
      const d = rest.x * nx + rest.y * ny + rest.z * nz;
      move = { x: rest.x - d * nx, y: rest.y - d * ny, z: rest.z - d * nz };
    }
    return [pos.x, pos.y, pos.z];
  }

  /** Measured speed of a wrecking ball (0 if unknown). */
  speedOf(id: number): number {
    return this.wreckTrack.get(id)?.vel.length() ?? 0;
  }

  /**
   * Wrecking balls: measure each one's velocity from how its pose moved this frame, and while
   * it's faster than SMASH_SPEED, find the grid (static, non-wall) blocks it touches. Returns
   * those blocks with the velocity they should fly off with; the caller makes them physics.
   */
  smash(store: BlockStore, dt: number): { id: number; vel: Vector3 }[] {
    const hits: { id: number; vel: Vector3 }[] = [];
    for (const id of this.wreckTrack.keys()) if (!store.get(id)?.wreck) this.wreckTrack.delete(id);
    if (dt <= 0) return hits;
    for (const b of store.blocks.values()) {
      if (!b.wreck) continue;
      const pos = new Vector3(...b.pos);
      let tr = this.wreckTrack.get(b.id);
      if (!tr) {
        this.wreckTrack.set(b.id, { pos, vel: new Vector3() });
        continue;
      }
      // Smooth a little: hand-driven poses are jittery frame to frame.
      const v = pos.clone().sub(tr.pos).divideScalar(dt);
      tr.vel.lerp(v, 0.6);
      tr.pos = pos;
      if (tr.vel.length() < SMASH_SPEED) continue;
      const own = this.entries.get(b.id)?.collider;
      const shape = new RAPIER.Cuboid(b.size[0] / 2 + 0.05, b.size[1] / 2 + 0.05, b.size[2] / 2 + 0.05);
      const vel = tr.vel.clone().multiplyScalar(SMASH_TRANSFER);
      if (vel.length() > MAX_KNOCK_SPEED) vel.setLength(MAX_KNOCK_SPEED); // same cap as a hand throw
      this.world.intersectionsWithShape(
        { x: pos.x, y: pos.y, z: pos.z },
        { x: b.quat[0], y: b.quat[1], z: b.quat[2], w: b.quat[3] },
        shape,
        (c) => {
          const id = this.owner.get(c.handle);
          const hit = id !== undefined ? store.get(id) : undefined;
          if (c.handle !== own && hit && !hit.dynamic && hit.kind !== 'wall' && !hits.some((h) => h.id === id))
            hits.push({ id: id!, vel: vel.clone() });
          return true;
        },
      );
    }
    return hits;
  }

  /** Drop everything (used after undo/load so bodies are rebuilt from the store). */
  reset(): void {
    for (const e of this.entries.values()) this.world.removeRigidBody(e.body);
    this.entries.clear();
    this.walls.clear();
    this.owner.clear();
    this.wreckTrack.clear();
    this.held.clear();
    this.releaseVel.clear();
  }
}
