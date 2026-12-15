import { Vector3 } from 'three';
import type { Pointer, PointerSource } from '../input/pointer';
import { CENTER, pickHandle } from '../scene/handles';
import type { PickHit } from '../scene/world';
import type { Dweller } from '../ui/dwell';
import type { BarAction, TopBar } from '../ui/topBar';
import { cursorDistance, snapped, type Ctx } from './context';
import {
  Grab,
  HandleDrag,
  Noop,
  OrbitDrag,
  RingDrag,
  Touch,
  TwoHandPan,
  TwoHandScale,
  WallDraw,
  type Interaction,
} from './interactions';
import {
  EDIT_TOOLS,
  OBJECT_TOOLS,
  toolInfo,
  type CreateShape,
  type EditorMode,
  type EditTool,
  type ObjectTool,
  type Tool,
} from './modes';
import { SMASH_SPEED } from '../physics/physics';

type HandSource = 'dominant' | 'off';

/** Half the ground grid's size: Create builds on the grid, not out in the void. */
const GRID_HALF = 30;
/** Two taps on the same block within this long = double-pinch (enter Edit). */
const DOUBLE_TAP_MS = 380;
/** A tap is a press shorter than this that didn't move the block. */
const TAP_MS = 350;
/** Emissive highlight of the block being edited. */
const SELECTED_HL = 0xff9f1c;
/** A thrown wrecking ball's flight ends once it's this slow for this long (or after FLIGHT_MAX_MS). */
const FLIGHT_SETTLE_MS = 300;
const FLIGHT_MAX_MS = 4000;

/** A block and grab point, decided at the moment of the pinch. */
interface Aim {
  hit: PickHit | null;
  handle: number;
}

/**
 * Gesture map (either hand, both hands independently). A pinch acts on whatever it's over:
 * - Object mode: pinch a block for the tool's action (Move carries it). Double-pinch a block in
 *   Move to enter Edit mode on it. Create → Wall: pinch the ground and drag to draw a wall.
 * - Edit mode (one selected block): Resize = face/corner dots or both hands spread/squeeze,
 *   Rotate = drag a ring (any angle, clicks onto 90° when close), Recolor = palette in the top
 *   bar, Wrecking ball = toggle. "← Object" leaves.
 * - Physics switch (top bar / P): every block gets physics (on) or freezes onto the grid (off).
 *   With physics on, Move throws a block when you let go. A carried or thrown wrecking ball
 *   knocks loose the grid blocks it hits.
 * - Pinch on empty space: orbit by moving, zoom by pushing/pulling. Both hands: pan + zoom.
 * - Top bar: point the index fingertip at a button until it fills (or pinch it).
 * Mouse: left button = pinch, double-click = double-pinch, Tab toggles Edit on the hovered block.
 */
export class ToolManager {
  editorMode: EditorMode = 'object';
  objectTool: ObjectTool = 'move';
  editTool: EditTool = 'resize';
  createShape: CreateShape = 'cube';
  /** Scene physics switch: on = every block (but walls) is dynamic, and new cubes are too. */
  physicsOn = false;
  /** The block being edited (Edit mode only). */
  selected: number | null = null;
  onChange?: () => void;
  /** Block under the mouse (for keyboard shortcuts). */
  hoverMouse: number | null = null;

  private single = new Map<PointerSource, Interaction>();
  private two: { it: Interaction; members: [HandSource, HandSource] } | null = null;
  private lastNow = 0;
  private lastTap = new Map<PointerSource, { id: number; t: number }>();
  /** A thrown wrecking ball still flying: its undo step stays open until it settles. */
  private flight: { id: number; t0: number; slowSince: number | null } | null = null;

  constructor(
    private ctx: Ctx,
    private bar: TopBar,
    private dweller: Dweller,
  ) {
    bar.onAction = (a) => this.onBar(a);
    this.syncPhysicsFlag();
  }

  get tool(): Tool {
    return this.editorMode === 'edit' ? this.editTool : this.objectTool;
  }

  get busy(): boolean {
    return this.single.size > 0 || this.two !== null || this.flight !== null;
  }

  /** Can't switch tools/modes while carrying/resizing something (a swallowed press or camera drag is fine). */
  private canSwitch(): boolean {
    if (this.two?.it instanceof TwoHandScale) return false;
    return ![...this.single.values()].some((it) => it.blockId !== undefined && !(it instanceof Touch));
  }

  private notify(): void {
    const sel = this.selected !== null ? this.ctx.store.get(this.selected) : undefined;
    this.bar.render({
      mode: this.editorMode,
      tool: this.tool,
      shape: this.createShape,
      physicsOn: this.physicsOn,
      wreck: sel && sel.kind !== 'wall' ? sel.wreck : null,
      selection: sel ? `${sel.kind === 'wall' ? 'Wall' : 'Block'} ${sel.id}` : '',
      color: sel?.color ?? '',
    });
    this.onChange?.();
  }

  /** Redraw the bar (e.g. after the selected block's color changed through undo). */
  refresh(): void {
    this.notify();
  }

  private onBar(a: BarAction): void {
    switch (a.type) {
      case 'tool':
        this.setTool(a.tool);
        break;
      case 'shape':
        if (!this.canSwitch()) break;
        this.createShape = a.shape;
        this.objectTool = 'create';
        this.notify();
        break;
      case 'physics':
        this.setScenePhysics(!this.physicsOn);
        break;
      case 'color':
        this.recolor(a.color);
        break;
      case 'wreck':
        this.toggleWreck();
        break;
      case 'exitEdit':
        this.exitEdit();
        break;
    }
  }

  setTool(t: Tool): boolean {
    if (!this.canSwitch()) return false;
    if (this.editorMode === 'edit') {
      if (!EDIT_TOOLS.some((x) => x.id === t)) return false;
      this.editTool = t as EditTool;
    } else {
      if (!OBJECT_TOOLS.some((x) => x.id === t)) return false;
      this.objectTool = t as ObjectTool;
    }
    this.notify();
    return true;
  }

  /** Number keys pick from whichever bar is showing. */
  setToolByKey(key: string): boolean | null {
    const list = this.editorMode === 'edit' ? EDIT_TOOLS : OBJECT_TOOLS;
    const t = (list as { id: Tool; key: string }[]).find((x) => x.key === key);
    return t ? this.setTool(t.id) : null;
  }

  enterEdit(id: number): boolean {
    if (!this.canSwitch() || !this.ctx.store.get(id)) return false;
    if (this.editorMode === 'edit') this.exitEdit();
    this.selected = id;
    this.editorMode = 'edit';
    this.editTool = 'resize';
    this.ctx.physics.hold(id); // frozen while editing
    this.notify();
    return true;
  }

  exitEdit(): boolean {
    if (this.editorMode !== 'edit') return false;
    if (!this.canSwitch()) return false;
    const b = this.selected !== null ? this.ctx.store.get(this.selected) : undefined;
    if (b) this.ctx.physics.release(b.id, b.dynamic ? new Vector3() : undefined);
    this.selected = null;
    this.editorMode = 'object';
    this.ctx.world.showRings(null, -1);
    this.notify();
    return true;
  }

  /** Tab: edit the hovered block, or go back to Object mode. */
  toggleEdit(): boolean {
    if (this.editorMode === 'edit') return this.exitEdit();
    return this.hoverMouse !== null && this.enterEdit(this.hoverMouse);
  }

  recolor(color: string): void {
    if (this.selected === null || !this.ctx.store.get(this.selected)) return;
    const id = this.selected;
    this.instant(() => this.ctx.store.update(id, { color }));
    this.notify();
  }

  /** Edit mode: make the selected block a wrecking ball (always physics, drawn red) or a normal block again. */
  toggleWreck(): void {
    const b = this.selected !== null ? this.ctx.store.get(this.selected) : undefined;
    if (!b || b.kind === 'wall') return;
    this.instant(() => this.ctx.store.update(b.id, { wreck: !b.wreck }));
    this.notify();
  }

  /**
   * After the physics step: grid blocks hit by a fast wrecking ball become physics and fly off.
   * Knocks join the open undo step (the swing, or the throw's flight), or get their own.
   */
  applySmash(hits: { id: number; vel: Vector3 }[], now: number): void {
    const { ctx } = this;
    if (hits.length) {
      const open = ctx.history.inAction;
      if (!open) ctx.history.begin();
      for (const h of hits) {
        ctx.store.update(h.id, { dynamic: true });
        ctx.physics.release(h.id, h.vel);
      }
      if (!open) ctx.history.commit();
    }
    const f = this.flight;
    if (!f) return;
    const b = ctx.store.get(f.id);
    const slow = !b || ctx.physics.speedOf(f.id) < SMASH_SPEED;
    if (slow) f.slowSince ??= now;
    else f.slowSince = null;
    if (!b || now - f.t0 > FLIGHT_MAX_MS || (f.slowSince !== null && now - f.slowSince > FLIGHT_SETTLE_MS)) {
      this.flight = null;
      ctx.history.commit();
    }
  }

  update(mouse: Pointer, dom: Pointer, off: Pointer, now: number): void {
    const dt = Math.min(100, Math.max(0, now - this.lastNow));
    this.lastNow = now;

    // The edited block vanished (undo, load, delete): back to Object mode.
    if (this.editorMode === 'edit' && (this.selected === null || !this.ctx.store.get(this.selected))) {
      this.selected = null;
      this.editorMode = 'object';
      this.ctx.world.showRings(null, -1);
      this.notify();
    }

    this.dwell(dom, off, dt);

    for (const p of [mouse, dom, off]) {
      if (this.two && this.two.members.includes(p.source as HandSource)) continue;
      let it = this.single.get(p.source);
      const other = p === dom ? off : p === off ? dom : null;

      if (p.justPressed && !it) {
        if (other && other.pressed && this.tryStartTwo(p, other)) continue;
        it = this.start(p, now);
        this.single.set(p.source, it);
      }
      if (it) {
        if (p.pressed) it.update(now);
        else {
          // Releasing a wrecking ball throws it; its flight is part of the same undo step.
          if (it instanceof Grab && this.ctx.store.get(it.blockId)?.wreck && !this.flight) {
            it.deferCommit = true;
            this.flight = { id: it.blockId, t0: now, slowSince: null };
          }
          it.end(now);
          this.single.delete(p.source);
          // A quick tap on a block in Move: remember it, a second one enters Edit.
          if (it instanceof Grab && !it.moved && now - it.t0 < TAP_MS) this.lastTap.set(p.source, { id: it.blockId, t: now });
        }
      }
    }

    if (this.two) {
      const [a, b] = this.two.members.map((s) => (s === 'dominant' ? dom : off));
      if (a.pressed && b.pressed) this.two.it.update(now);
      else {
        this.two.it.end(now);
        // The hand still pinching is swallowed until it lets go.
        for (const h of [a, b]) if (h.pressed) this.single.set(h.source, new Noop());
        this.two = null;
      }
    }

    // Keep the edited block frozen (interactions release it when they end; undo rebuilds bodies).
    if (this.editorMode === 'edit' && this.selected !== null) this.ctx.physics.hold(this.selected);

    this.updateVisuals(mouse, [dom, off]);
  }

  // -------------------------------------------------------------------- fingertip dwell

  /** Hands pointing (index out, not pinching, not doing anything) fill top-bar/drawer buttons. */
  private dwell(dom: Pointer, off: Pointer, dt: number): void {
    const tips = new Map<PointerSource, { x: number; y: number } | null>();
    for (const h of [dom, off]) {
      const src = h.source as HandSource;
      const free = !this.single.has(src) && !this.two?.members.includes(src);
      tips.set(src, h.visible && free && !h.pressed && h.pose === 'point' ? h.tipScreen() : null);
    }
    this.dweller.update(tips, dt);
  }

  // -------------------------------------------------------------------- starting actions

  /** Hands get forgiving picking; the mouse is precise. */
  private pickFor(p: Pointer): PickHit | null {
    return p.source === 'mouse' ? this.ctx.world.pick(p.ray) : this.ctx.world.pickNear(p.ray, p.ndc);
  }

  private blockInUse(id: number): boolean {
    for (const it of this.single.values()) if (it.blockId === id) return true;
    return this.two?.it.blockId === id;
  }

  private buttonAt(p: Pointer): HTMLElement | null {
    const s = p.screen();
    return document.elementFromPoint(s.x, s.y)?.closest<HTMLElement>('[data-hand-click]') ?? null;
  }

  private viewport() {
    const el = this.ctx.world.renderer.domElement;
    return { w: el.clientWidth, h: el.clientHeight };
  }

  /** Edit → Resize: which grab point of the selected block a pointer is aimed at. */
  private resizeAim(p: Pointer): number {
    const b = this.selected !== null ? this.ctx.store.get(this.selected) : undefined;
    if (!b) return -1;
    const h = pickHandle(b, this.ctx.world.camera, p.ndc, this.viewport());
    if (h !== CENTER) return h;
    return this.pickFor(p)?.id === b.id ? CENTER : -1;
  }

  /** Edit → Rotate: which ring of the selected block a pointer is on (-1 = none). */
  private ringAim(p: Pointer): number {
    const b = this.selected !== null ? this.ctx.store.get(this.selected) : undefined;
    if (!b) return -1;
    return this.ctx.world.pickRing(b, p.ndc, p.source === 'mouse' ? 14 : 30);
  }

  private start(p: Pointer, now: number): Interaction {
    const isHand = p.source !== 'mouse';
    if (isHand) {
      // Pinching an on-screen button with a hand clicks it.
      const el = this.buttonAt(p);
      if (el) {
        el.click();
        return new Noop();
      }
    }
    const { ctx } = this;
    const nothing = () => new OrbitDrag(ctx, p);

    if (this.editorMode === 'edit') {
      const sel = this.selected;
      if (sel === null || !ctx.store.get(sel) || this.blockInUse(sel)) return nothing();
      switch (this.editTool) {
        case 'resize': {
          const h = this.resizeAim(p);
          if (h < 0) return nothing();
          return h === CENTER ? new Touch(sel) : new HandleDrag(ctx, sel, p, h);
        }
        case 'rotate': {
          const axis = this.ringAim(p);
          if (axis >= 0) return new RingDrag(ctx, sel, p, axis as 0 | 1 | 2);
          return this.pickFor(p)?.id === sel ? new Touch(sel) : nothing();
        }
        case 'recolor':
          if (this.pickFor(p)?.id !== sel) return nothing();
          this.recolor(ctx.settings.color);
          return new Touch(sel);
      }
    }

    const aim: Aim = { hit: this.pickFor(p), handle: CENTER };
    const hit = aim.hit && ctx.store.get(aim.hit.id) ? aim.hit : null;
    if (hit && this.blockInUse(hit.id) && this.objectTool !== 'create') return new Noop();

    switch (this.objectTool) {
      case 'move': {
        if (!hit) return nothing();
        const tap = this.lastTap.get(p.source);
        this.lastTap.delete(p.source);
        if (tap && tap.id === hit.id && now - tap.t < DOUBLE_TAP_MS) {
          this.enterEdit(hit.id);
          return new Noop();
        }
        return new Grab(ctx, hit.id, p, hit.point, now);
      }
      case 'create': {
        if (this.createShape === 'wall') {
          const g = ctx.world.intersectGround(p.ray);
          if (!g || Math.abs(g.x) > GRID_HALF || Math.abs(g.z) > GRID_HALF) return nothing();
          return new WallDraw(ctx, p, g);
        }
        // Build only against a face that's actually pointed at, not a "nearby" block.
        const spawn = this.spawnPoint(p, ctx.world.pick(p.ray));
        if (!spawn) return nothing();
        ctx.history.begin();
        const b = ctx.store.add({ pos: [spawn.x, spawn.y, spawn.z], color: ctx.settings.color, dynamic: this.physicsOn });
        const g = new Grab(ctx, b.id, p, spawn, now);
        g.moved = true;
        return g;
      }
      case 'delete': {
        if (!hit) return nothing();
        const id = hit.id;
        this.instant(() => ctx.store.remove(id));
        return new Noop();
      }
    }
  }

  /**
   * `p` just pinched while `other` is already pinching. Combine them into a two-hand gesture
   * when that's clearly intended; otherwise each hand acts on its own.
   */
  private tryStartTwo(p: Pointer, other: Pointer): boolean {
    const otherIt: Interaction | undefined = this.single.get(other.source);
    if (!otherIt || otherIt instanceof Noop) return false;
    const { ctx } = this;
    let two: Interaction | null = null;

    const editResize = this.editorMode === 'edit' && this.editTool === 'resize';
    if (otherIt instanceof OrbitDrag && !this.pickFor(p) && !(editResize && this.resizeAim(p) >= 0)) {
      // Both hands pinching empty space: pan + zoom.
      otherIt.end();
      two = new TwoHandPan(ctx, other, p);
    } else if (editResize && (otherIt as Interaction).blockId === this.selected && this.selected !== null) {
      // Edit → Resize, both hands: spread/squeeze resizes the block. End the first hand's
      // action first (commits it as its own undo step), then start the resize fresh.
      const id = this.selected;
      otherIt.end(performance.now());
      if (!ctx.store.get(id)) {
        this.single.set(other.source, new Noop());
        return false;
      }
      two = new TwoHandScale(ctx, id, other, p);
    }
    if (!two) return false;
    this.single.delete(other.source);
    this.two = { it: two, members: [other.source as HandSource, p.source as HandSource] };
    return true;
  }

  /**
   * Cell center for a new block: against the face that's pointed at, else on the ground grid.
   * Null when pointing at nothing (sky, or off the grid), so the pinch changes the view instead.
   */
  private spawnPoint(p: Pointer, hit: PickHit | null): Vector3 | null {
    let pt: Vector3 | null = null;
    if (hit) pt = hit.point.clone().addScaledVector(hit.normal, 0.5);
    else {
      const ground = this.ctx.world.intersectGround(p.ray);
      if (ground && Math.abs(ground.x) <= GRID_HALF && Math.abs(ground.z) <= GRID_HALF) pt = ground.setY(0.5);
    }
    if (!pt) return null;
    return new Vector3(Math.floor(pt.x) + 0.5, Math.max(0, Math.floor(pt.y)) + 0.5, Math.floor(pt.z) + 0.5);
  }

  private instant(fn: () => void): void {
    this.ctx.history.begin();
    fn();
    this.ctx.history.commit();
  }

  // -------------------------------------------------------------------- keyboard actions

  /**
   * Scene physics switch. On: every block but walls becomes physics. Off: every physics block
   * (but wrecking balls, which always are) freezes, snapped onto the grid where it lies.
   * One undo step either way. Refused (false) while a block is held or a throw is in flight.
   */
  setScenePhysics(on: boolean): boolean {
    if (!this.canSwitch() || this.flight) return false;
    const { store } = this.ctx;
    const all = [...store.blocks.values()].filter((b) => b.kind !== 'wall');
    this.instant(() => {
      if (on) for (const b of all) if (!b.dynamic) store.update(b.id, { dynamic: true });
      if (!on) for (const b of all) if (b.dynamic && !b.wreck) store.update(b.id, { ...snapped(b), dynamic: false });
    });
    this.physicsOn = on;
    this.notify();
    return true;
  }

  /**
   * After undo/load/reset: the switch is on when every block that can be switched is physics
   * (a few smashed-loose blocks don't turn it on). With none to judge by, it stays as it is.
   */
  syncPhysicsFlag(): void {
    const blocks = [...this.ctx.store.blocks.values()].filter((b) => b.kind !== 'wall' && !b.wreck);
    if (!blocks.length) return;
    const on = blocks.every((b) => b.dynamic);
    if (on === this.physicsOn) return;
    this.physicsOn = on;
    this.notify();
  }

  deleteHovered(): void {
    const id = this.editorMode === 'edit' ? this.selected : this.hoverMouse;
    if (id === null || this.busy) return;
    this.instant(() => this.ctx.store.remove(id));
  }

  // -------------------------------------------------------------------- visuals

  private updateVisuals(mouse: Pointer, hands: Pointer[]): void {
    const { world } = this.ctx;
    const hl = new Map<number, number>();
    const color = toolInfo(this.tool).highlight;
    const edit = this.editorMode === 'edit';

    this.hoverMouse = mouse.visible ? world.pick(mouse.ray)?.id ?? null : null;
    if (!edit && this.hoverMouse !== null && !this.single.has('mouse')) hl.set(this.hoverMouse, color);

    let ring = -1;
    let drag: RingDrag | null = null;
    for (const p of [mouse, ...hands]) {
      const it = this.single.get(p.source);
      if (it instanceof RingDrag) drag = it;
      else if (ring < 0 && !it && p.visible && edit && this.editTool === 'rotate') ring = this.ringAim(p);
    }
    if (drag) ring = drag.axis;
    const sel = this.selected !== null ? this.ctx.store.get(this.selected) ?? null : null;
    // While a ring is being dragged, only that ring shows, with the angle next to the block.
    world.showRings(edit && this.editTool === 'rotate' ? sel : null, ring, !!drag);
    world.showAngle(drag ? drag.center : null, drag?.angleDeg, drag?.snappedNow);

    this.showHandlesFor('mouse', mouse);
    for (const h of hands) {
      const role = h.source as HandSource;
      this.showHandlesFor(role, h);
      if (!h.visible) {
        world.setCursor(role, null, false);
        continue;
      }
      const acting = this.single.has(role) || !!this.two?.members.includes(role);
      let hover: number | null = null;
      if (!acting) {
        if (edit) hover = this.selected !== null && this.pickFor(h)?.id === this.selected ? this.selected : null;
        else hover = this.pickFor(h)?.id ?? null;
      }
      if (hover !== null && !edit) hl.set(hover, color);
      world.setCursor(role, h.ray.at(cursorDistance(this.ctx, h), new Vector3()), h.pressed, hover !== null);
    }

    for (const it of [...this.single.values(), this.two?.it]) {
      if (it?.blockId !== undefined) hl.set(it.blockId, 0x9fb7ff);
    }
    if (edit && this.selected !== null) hl.set(this.selected, SELECTED_HL);
    this.ctx.highlights = hl;
  }

  /** Edit → Resize: grab points of the selected block for this pointer. */
  private showHandlesFor(slot: PointerSource, p: Pointer): void {
    const { world, store } = this.ctx;
    const it = this.single.get(slot);
    if (it instanceof HandleDrag) return world.showHandles(slot, store.get(it.blockId) ?? null, it.handle);
    const sel = this.selected !== null ? store.get(this.selected) ?? null : null;
    const show = this.editorMode === 'edit' && this.editTool === 'resize' && sel && (slot === 'mouse' || p.visible);
    if (!show) return world.showHandles(slot, null, -1);
    // Draw the set once (the mouse's), and let hands only mark their own aim.
    if (slot !== 'mouse' && !p.visible) return world.showHandles(slot, null, -1);
    const free = !it && !this.two?.members.includes(slot as HandSource);
    world.showHandles(slot, sel, free && p.visible ? this.resizeAim(p) : -1);
  }
}
