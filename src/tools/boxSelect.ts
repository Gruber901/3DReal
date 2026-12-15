import { Plane, Vector3 } from 'three';
import type { Pointer } from '../input/pointer';
import type { BlockKind } from '../scene/blocks';
import { closestLineParam, type Transform, type Vec3 } from '../scene/grid';
import { HANDLE_SIGNS, handleWorld } from '../scene/handles';
import {
  boxAsBlock,
  boxCenter,
  clampMove,
  containsCenter,
  cornerBox,
  duplicateOffset,
  footprintBox,
  scaleInBox,
  translateBox,
  withHeight,
  type SelBox,
} from '../scene/selBox';
import type { Ctx } from './context';
import type { Interaction } from './interactions';

/** The footprint is drawn on the ground grid, not out in the void. */
const GRID_HALF = 30;

/**
 * The scene's one box selection (shared by every pointer in the Select tool). Drawn in two
 * steps: a footprint on the ground (`draft` until then), then its height. Its members are
 * captured when the height is set and stay the same until a new box is drawn. Physics blocks
 * among them are held frozen while it exists.
 */
export class BoxSelection {
  box: SelBox | null = null;
  /** Footprint drawn, waiting for the height drag. */
  draft = false;
  ids: number[] = [];
  /** Shown instead of `box` while a move is being dragged (smooth, before snapping). */
  view: SelBox | null = null;
  /** A box gesture is in progress (only one pointer works the box at a time). */
  busy = false;

  get exists(): boolean {
    return this.box !== null;
  }

  get ready(): boolean {
    return this.box !== null && !this.draft;
  }

  /** Every block and wall whose center is inside the box joins. */
  capture(ctx: Ctx): void {
    const b = this.box;
    this.ids = b ? [...ctx.store.blocks.values()].filter((x) => containsCenter(b, x.pos)).map((x) => x.id) : [];
  }

  /** Drop the box; frozen physics members fall again. */
  clear(ctx: Ctx): void {
    for (const id of this.ids) if (ctx.store.get(id)?.dynamic) ctx.physics.release(id, new Vector3());
    this.box = null;
    this.draft = false;
    this.ids = [];
    this.view = null;
  }

  /** Every frame: forget deleted members, keep physics members frozen. */
  hold(ctx: Ctx): void {
    this.ids = this.ids.filter((id) => ctx.store.get(id));
    for (const id of this.ids) if (ctx.store.get(id)!.dynamic) ctx.physics.hold(id);
  }

  /** Delete every member: one undo step. */
  deleteAll(ctx: Ctx): void {
    if (!this.ready) return;
    const ids = this.ids;
    ctx.history.begin();
    for (const id of ids) ctx.store.remove(id);
    ctx.history.commit();
    this.ids = [];
    this.clear(ctx);
  }

  /** Copy the members one box-width toward screen-right; the box moves onto the copy. */
  duplicate(ctx: Ctx): void {
    if (!this.ready) return;
    const right = new Vector3().setFromMatrixColumn(ctx.world.camera.matrixWorld, 0);
    const d = duplicateOffset(this.box!, right);
    ctx.history.begin();
    const copies: number[] = [];
    for (const id of this.ids) {
      const b = ctx.store.get(id);
      if (!b) continue;
      const pos: Vec3 = [b.pos[0] + d[0], b.pos[1] + d[1], b.pos[2] + d[2]];
      copies.push(ctx.store.add({ kind: b.kind, pos, quat: b.quat, size: b.size, color: b.color, dynamic: b.dynamic, wreck: b.wreck }).id);
    }
    ctx.history.commit();
    // The originals fall again if they're physics; the copies are frozen in the box instead.
    for (const id of this.ids) if (ctx.store.get(id)?.dynamic) ctx.physics.release(id, new Vector3());
    this.ids = copies;
    this.box = translateBox(this.box!, d);
  }
}

// ---------------------------------------------------------------------------- drawing

/** Select, step 1: pinch the ground and drag a rectangle of cells. */
export class BoxFootprint implements Interaction {
  private start: Vector3;

  constructor(
    private ctx: Ctx,
    private p: Pointer,
    private sel: BoxSelection,
    ground: Vector3,
  ) {
    this.start = ground.clone();
    sel.clear(ctx);
    sel.box = footprintBox(ground, ground);
    sel.draft = true;
    sel.busy = true;
  }

  update(): void {
    const g = this.ctx.world.intersectGround(this.p.ray);
    if (!g) return;
    const c = (v: number) => Math.max(-GRID_HALF, Math.min(GRID_HALF - 0.01, v));
    this.sel.box = footprintBox(this.start, { x: c(g.x), z: c(g.z) });
  }

  end(): void {
    this.sel.busy = false;
  }
}

/** Select, step 2: the next pinch sets the height; raise/lower the pointer and the top follows. */
export class BoxHeight implements Interaction {
  private plane = new Plane();

  constructor(
    private ctx: Ctx,
    private p: Pointer,
    private sel: BoxSelection,
  ) {
    // A vertical plane through the box, facing the camera: the top follows the pointer's height.
    const n = ctx.world.camera.getWorldDirection(new Vector3()).setY(0);
    if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
    this.plane.setFromNormalAndCoplanarPoint(n.normalize(), new Vector3(...boxCenter(sel.box!)));
    sel.busy = true;
  }

  update(): void {
    const hit = this.p.ray.intersectPlane(this.plane, new Vector3());
    if (hit && this.sel.box) this.sel.box = withHeight(this.sel.box, hit.y);
  }

  end(): void {
    const { sel, ctx } = this;
    sel.busy = false;
    if (!sel.box) return;
    sel.draft = false;
    sel.capture(ctx);
  }
}

// ---------------------------------------------------------------------------- moving & scaling

interface Member {
  id: number;
  kind: BlockKind;
  t: Transform;
  dynamic: boolean;
}

const snapshot = (ctx: Ctx, ids: number[]): Member[] =>
  ids.flatMap((id) => {
    const b = ctx.store.get(id);
    return b ? [{ id, kind: b.kind, t: { pos: [...b.pos], quat: [...b.quat], size: [...b.size] }, dynamic: b.dynamic }] : [];
  });

/**
 * Drag a face arrow: the box and everything in it slide along that axis, smoothly while
 * dragging, then snap to whole cells on release. One undo step.
 */
export class BoxMove implements Interaction {
  private axis: number;
  private dir: Vector3;
  private handle0: Vector3;
  private t0: number;
  private box0: SelBox;
  private members: Member[];
  private d = 0;

  constructor(
    private ctx: Ctx,
    private p: Pointer,
    private sel: BoxSelection,
    readonly handle: number,
  ) {
    const s = HANDLE_SIGNS[handle];
    this.axis = s.findIndex((v) => v !== 0);
    this.dir = new Vector3().setComponent(this.axis, 1);
    this.box0 = sel.box!;
    this.handle0 = handleWorld(boxAsBlock(this.box0), handle);
    this.t0 = closestLineParam(p.ray.origin, p.ray.direction, this.handle0, this.dir);
    this.members = snapshot(ctx, sel.ids);
    ctx.history.begin();
    for (const m of this.members) ctx.physics.hold(m.id);
    sel.busy = true;
  }

  get memberIds(): number[] {
    return this.members.map((m) => m.id);
  }

  private place(d: number): void {
    for (const m of this.members) {
      const pos = [...m.t.pos] as Vec3;
      pos[this.axis] += d;
      this.ctx.store.setPose(m.id, pos);
    }
    const off: Vec3 = [0, 0, 0];
    off[this.axis] = d;
    this.sel.view = translateBox(this.box0, off);
  }

  update(): void {
    const t = closestLineParam(this.p.ray.origin, this.p.ray.direction, this.handle0, this.dir);
    let d = t - this.t0;
    if (this.axis === 1) d = Math.max(-this.box0.min[1], d);
    this.d = Math.max(-200, Math.min(200, d));
    this.place(this.d);
  }

  end(): void {
    const { ctx, sel } = this;
    const d = clampMove(this.box0, this.axis, this.d);
    for (const m of this.members) {
      if (!ctx.store.get(m.id)) continue;
      const pos = [...m.t.pos] as Vec3;
      pos[this.axis] += d;
      ctx.store.update(m.id, { pos });
      // Static members go back to fixed bodies; physics members stay frozen by the selection.
      if (!m.dynamic) ctx.physics.release(m.id);
    }
    const off: Vec3 = [0, 0, 0];
    off[this.axis] = d;
    sel.box = translateBox(this.box0, off);
    sel.view = null;
    sel.busy = false;
    ctx.history.commit();
  }
}

/**
 * Drag a corner dot: the opposite corner stays put and the whole group scales with the box,
 * in whole cells (positions and sizes snap to the grid). One undo step.
 */
export class BoxScale implements Interaction {
  private signs: Vec3;
  private box0: SelBox;
  private members: Member[];
  private plane = new Plane();
  private offset: Vector3;
  private key = '';

  constructor(
    private ctx: Ctx,
    private p: Pointer,
    private sel: BoxSelection,
    readonly handle: number,
  ) {
    this.signs = [...HANDLE_SIGNS[handle]] as Vec3;
    this.box0 = sel.box!;
    const corner = handleWorld(boxAsBlock(this.box0), handle);
    // The corner moves on the grid plane that faces the camera most (e.g. z = const when looking
    // along z), so the side running away from you never changes by accident; orbit to scale it.
    const view = ctx.world.camera.getWorldDirection(new Vector3());
    const v = [Math.abs(view.x), Math.abs(view.y), Math.abs(view.z)];
    const depth = v[0] >= v[1] && v[0] >= v[2] ? 0 : v[1] >= v[2] ? 1 : 2;
    this.plane.setFromNormalAndCoplanarPoint(new Vector3().setComponent(depth, 1), corner);
    const hit = p.ray.intersectPlane(this.plane, new Vector3()) ?? corner.clone();
    this.offset = corner.clone().sub(hit);
    this.members = snapshot(ctx, sel.ids);
    this.key = JSON.stringify(this.box0);
    ctx.history.begin();
    for (const m of this.members) ctx.physics.hold(m.id);
    sel.busy = true;
  }

  get memberIds(): number[] {
    return this.members.map((m) => m.id);
  }

  update(): void {
    const hit = this.p.ray.intersectPlane(this.plane, new Vector3());
    if (!hit) return;
    const target = hit.add(this.offset);
    const box = cornerBox(this.box0, this.signs, [target.x, target.y, target.z]);
    const key = JSON.stringify(box);
    if (key === this.key) return;
    this.key = key;
    this.sel.box = box;
    for (const m of this.members) {
      if (!this.ctx.store.get(m.id)) continue;
      const t = scaleInBox(m.kind, m.t, this.box0, box);
      this.ctx.store.update(m.id, { pos: t.pos, quat: t.quat, size: t.size });
    }
  }

  end(): void {
    const { ctx, sel } = this;
    for (const m of this.members) if (!m.dynamic && ctx.store.get(m.id)) ctx.physics.release(m.id);
    sel.busy = false;
    ctx.history.commit();
  }
}
