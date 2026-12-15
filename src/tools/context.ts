import { Quaternion, Vector3 } from 'three';
import type { History } from '../history/history';
import type { Pointer } from '../input/pointer';
import type { Physics } from '../physics/physics';
import type { Block, BlockStore } from '../scene/blocks';
import { snapTransform, worldExtents } from '../scene/grid';
import type { World } from '../scene/world';
import type { Settings } from '../settings';

export interface Ctx {
  world: World;
  store: BlockStore;
  physics: Physics;
  history: History;
  settings: Settings;
  /** Block id → emissive highlight color, rebuilt every frame by the tool manager. */
  highlights: Map<number, number>;
}

/** Where a hand's 3D cursor is: along its ray, at a distance set by palm-size depth. */
export function cursorDistance(ctx: Ctx, p: Pointer): number {
  const d = ctx.world.rig.radius * Math.pow(p.depth, ctx.settings.depthGain);
  return Math.min(300, Math.max(1, d));
}

export const quatOf = (b: Block) => new Quaternion(b.quat[0], b.quat[1], b.quat[2], b.quat[3]);
export const posOf = (b: Block) => new Vector3(b.pos[0], b.pos[1], b.pos[2]);

/** Lowest allowed center height so the block doesn't sink into the ground. */
export function minCenterY(b: Block, q: Quaternion = quatOf(b)): number {
  return worldExtents(b.size, q).y / 2;
}

export function snapped(b: Block) {
  return snapTransform({ pos: b.pos, quat: b.quat, size: b.size });
}
