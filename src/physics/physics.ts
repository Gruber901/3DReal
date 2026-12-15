import RAPIER from '@dimforge/rapier3d-compat';
import type { Vector3 } from 'three';
import type { BlockStore } from '../scene/blocks';

type BodyType = RAPIER.RigidBodyType;

interface Entry {
  body: RAPIER.RigidBody;
  rev: number;
  type: BodyType;
}

const STEP = 1 / 60;

/**
 * Kinematic spheres moved to targets each frame. Kinematic = infinite mass: they always win
 * against dynamic blocks. Disabled spheres don't collide (and are parked out of the way).
 */
export class KinematicSpheres {
  private bodies: RAPIER.RigidBody[] = [];
  private colliders: RAPIER.Collider[] = [];
  private enabled = true;

  constructor(world: RAPIER.World, count: number, radius: number) {
    for (let i = 0; i < count; i++) {
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -100, 0));
      const col = world.createCollider(RAPIER.ColliderDesc.ball(radius).setFriction(0.9).setRestitution(0.05), body);
      this.bodies.push(body);
      this.colliders.push(col);
    }
    this.setEnabled(false);
  }

  get count(): number {
    return this.bodies.length;
  }

  /** Move sphere i toward (x, y, z) this step; `teleport` jumps there without pushing anything. */
  move(i: number, x: number, y: number, z: number, teleport: boolean): void {
    const b = this.bodies[i];
    if (teleport) b.setTranslation({ x, y, z }, true);
    b.setNextKinematicTranslation({ x, y, z });
  }

  position(i: number): { x: number; y: number; z: number } {
    return this.bodies[i].translation();
  }

  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    for (const c of this.colliders) c.setEnabled(on);
  }

  get isEnabled(): boolean {
    return this.enabled;
  }
}

/**
 * Rapier world mirroring the block store.
 * - static blocks  -> fixed bodies (so dynamic blocks can land on them)
 * - dynamic blocks -> dynamic rigid bodies
 * - held blocks    -> kinematic bodies that follow the hand and push things around
 */
export class Physics {
  private world: RAPIER.World;
  private entries = new Map<number, Entry>();
  private held = new Set<number>();
  private releaseVel = new Map<number, Vector3>();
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

  private desiredType(id: number, dynamic: boolean): BodyType {
    if (this.held.has(id)) return RAPIER.RigidBodyType.KinematicPositionBased;
    return dynamic ? RAPIER.RigidBodyType.Dynamic : RAPIER.RigidBodyType.Fixed;
  }

  /** Create, rebuild or remove bodies so they match the store. */
  sync(store: BlockStore): void {
    for (const [id, e] of this.entries) {
      if (!store.blocks.has(id)) {
        this.world.removeRigidBody(e.body);
        this.entries.delete(id);
        this.held.delete(id);
      }
    }
    for (const b of store.blocks.values()) {
      const type = this.desiredType(b.id, b.dynamic);
      let e = this.entries.get(b.id);
      if (!e || e.rev !== b.rev) {
        if (e) this.world.removeRigidBody(e.body);
        const desc = new RAPIER.RigidBodyDesc(type)
          .setTranslation(b.pos[0], b.pos[1], b.pos[2])
          .setRotation({ x: b.quat[0], y: b.quat[1], z: b.quat[2], w: b.quat[3] });
        const body = this.world.createRigidBody(desc);
        // Fixed voxels are shrunk a hair so face-adjacent blocks never report contact.
        const shrink = b.dynamic ? 0 : 0.002;
        this.world.createCollider(
          RAPIER.ColliderDesc.cuboid(b.size[0] / 2 - shrink, b.size[1] / 2 - shrink, b.size[2] / 2 - shrink)
            .setFriction(0.7)
            .setRestitution(0.1),
          body,
        );
        e = { body, rev: b.rev, type };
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

  /** A set of kinematic spheres that push dynamic blocks (the solid hand). */
  createSpheres(count: number, radius: number): KinematicSpheres {
    return new KinematicSpheres(this.world, count, radius);
  }

  /** Drop everything (used after undo/load so bodies are rebuilt from the store). */
  reset(): void {
    for (const e of this.entries.values()) this.world.removeRigidBody(e.body);
    this.entries.clear();
    this.held.clear();
    this.releaseVel.clear();
  }
}
