import { Vector3 } from 'three';
import type { Pointer, PointerSource } from '../input/pointer';
import { CENTER, pickHandle } from '../scene/handles';
import type { PickHit } from '../scene/world';
import type { RadialMenu } from '../ui/radialMenu';
import { cursorDistance, snapped, type Ctx } from './context';
import { Grab, HandleDrag, Noop, OrbitDrag, TwoHandPan, TwoHandScale, type Interaction } from './interactions';
import { MENU_MODES, modeInfo, PHYSICS_SUBMODES, type Mode } from './modes';

type HandSource = 'dominant' | 'off';

/** Close the menu if the hand that opened it is gone this long. */
const MENU_LOST_MS = 500;
/** Ignore a "new" fist this soon after opening the menu (it's the same fist). */
const MENU_REFIST_MS = 400;
/** Half the ground grid's size: Create builds on the grid, not out in the void. */
const GRID_HALF = 30;

/** A block and grab point, decided at the moment of the pinch. */
interface Aim {
  hit: PickHit | null;
  handle: number;
}

/**
 * Gesture map (either hand, both hands independently). A pinch acts on whatever it's over:
 * - Pinch on a block: the mode's action. In Move the grab point decides: center = move it,
 *   face = resize along that axis, corner = stretch on all three axes (opposite side stays put).
 * - Pinch on empty space: orbit by moving, zoom by pushing/pulling.
 * - Both hands on the same block: resize it. Both hands on empty space: pan + spread/squeeze zoom.
 * - Fist: opens the menu above the hand. Hold the index fingertip on an option until it fills.
 * Mouse: left button = pinch; the menu (Space) is picked by clicking.
 */
export class ToolManager {
  mode: Mode = 'move';
  onModeChange?: (m: Mode) => void;
  /** Block under the mouse (for keyboard shortcuts). */
  hoverMouse: number | null = null;

  private single = new Map<PointerSource, Interaction>();
  private two: { it: Interaction; members: [HandSource, HandSource] } | null = null;
  private lastNow = 0;
  private menuSub = false;
  private menuLostSince: number | null = null;

  constructor(
    private ctx: Ctx,
    private menu: RadialMenu,
  ) {
    menu.onSelect = (m) => {
      // Physics has sub-modes: show them in the same spot.
      if (m === 'physics' && !this.menuSub) {
        this.menuSub = true;
        menu.reopen(PHYSICS_SUBMODES);
        return;
      }
      this.menuSub = false;
      this.setMode(m);
    };
  }

  /** Open the menu above screen point (x, y). Offers Move too when you're in another mode. */
  openMenu(x: number, y: number, opener: PointerSource): void {
    const options = MENU_MODES.slice();
    if (this.mode !== 'move') options.push(modeInfo('move'));
    this.menuSub = false;
    this.menu.open(x, y, opener, options);
    this.menuLostSince = null;
  }

  get busy(): boolean {
    return this.single.size > 0 || this.two !== null;
  }

  setMode(m: Mode): boolean {
    // Can't switch while carrying/resizing something (a swallowed press or camera drag is fine).
    if (this.two?.it instanceof TwoHandScale) return false;
    if ([...this.single.values()].some((it) => it.blockId !== undefined)) return false;
    if (m === 'solid' && this.mode !== 'solid') this.makeAllDynamic();
    this.mode = m;
    this.onModeChange?.(m);
    return true;
  }

  update(mouse: Pointer, dom: Pointer, off: Pointer, now: number): void {
    const dt = Math.min(100, Math.max(0, now - this.lastNow));
    this.lastNow = now;
    this.handleMenuAndFist(dom, off, now, dt);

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
          it.end(now);
          this.single.delete(p.source);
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

    this.updateVisuals(mouse, [dom, off]);
  }

  // -------------------------------------------------------------------- menu + fist

  private handleMenuAndFist(dom: Pointer, off: Pointer, now: number, dt: number): void {
    const menu = this.menu;
    if (menu.isOpen) {
      if (menu.opener === 'mouse') return;
      const h = menu.opener === 'off' ? off : dom;
      // The hand that opened it is gone: close after a moment.
      if (!h.visible) {
        this.menuLostSince ??= now;
        if (now - this.menuLostSince > MENU_LOST_MS) menu.close();
        menu.dwell(null, dt);
        return;
      }
      this.menuLostSince = null;
      // Another fist closes it without picking.
      if (h.poseChanged && h.pose === 'fist' && performance.now() - menu.openedAt > MENU_REFIST_MS) return menu.close();
      // Pinching while pointing at the menu does nothing else.
      if (h.justPressed && !this.single.has(h.source)) this.single.set(h.source, new Noop());
      menu.dwell(h.tipScreen(), dt);
      return;
    }

    for (const h of [dom, off]) {
      const src = h.source as HandSource;
      const idle = !this.single.has(src) && !(this.two && this.two.members.includes(src));
      if (!(h.poseChanged && h.pose === 'fist' && idle)) continue;
      const s = h.screen();
      this.openMenu(s.x, s.y, src);
      return;
    }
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

  /** Which block and grab point (center/face/corner) a pointer is aimed at. */
  private aimFor(p: Pointer): Aim {
    const hit = this.pickFor(p);
    if (!hit || this.mode !== 'move') return { hit, handle: CENTER };
    const b = this.ctx.store.get(hit.id)!;
    const el = this.ctx.world.renderer.domElement;
    return { hit, handle: pickHandle(b, this.ctx.world.camera, p.ndc, { w: el.clientWidth, h: el.clientHeight }) };
  }

  private start(p: Pointer, now: number, aimed?: Aim): Interaction {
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
    const aim = aimed ?? this.aimFor(p);
    const hit = aim.hit && ctx.store.get(aim.hit.id) ? aim.hit : null;
    // Not over anything: change the view.
    const nothing = () => new OrbitDrag(ctx, p);

    if (hit && this.blockInUse(hit.id) && this.mode !== 'create') return new Noop();

    switch (this.mode) {
      case 'move':
        if (!hit) return nothing();
        return aim.handle === CENTER ? new Grab(ctx, hit.id, p, hit.point, now) : new HandleDrag(ctx, hit.id, p, aim.handle);
      case 'create': {
        // Build only against a face that's actually pointed at, not a "nearby" block.
        const spawn = this.spawnPoint(p, ctx.world.pick(p.ray));
        if (!spawn) return nothing();
        ctx.history.begin();
        const b = ctx.store.add({ pos: [spawn.x, spawn.y, spawn.z], color: ctx.settings.color, dynamic: ctx.settings.spawnDynamic });
        return new Grab(ctx, b.id, p, spawn, now);
      }
      case 'delete': {
        if (!hit) return nothing();
        const id = hit.id;
        this.instant(() => ctx.store.remove(id));
        return new Noop();
      }
      case 'solid':
        // Pinch a block to grab and throw it (everything is dynamic here).
        return hit ? new Grab(ctx, hit.id, p, hit.point, now) : nothing();
      case 'physics': {
        if (!hit) return nothing();
        const id = hit.id;
        this.instant(() => this.togglePhysics(id));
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

    if (otherIt instanceof OrbitDrag && !this.pickFor(p)) {
      // Both hands pinching empty space: pan + zoom.
      otherIt.end();
      two = new TwoHandPan(ctx, other, p);
    } else if ((otherIt as Interaction).blockId !== undefined && this.pickFor(p)?.id === (otherIt as Interaction).blockId) {
      // Both hands on the same block: resize. End the first hand's action first (commits it
      // as its own undo step and releases the block), then start the resize fresh.
      const id = (otherIt as Interaction).blockId!;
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

  /** Solid hand: everything has to be able to move. One undo step turns it back. */
  private makeAllDynamic(): void {
    const statics = [...this.ctx.store.blocks.values()].filter((b) => !b.dynamic);
    if (!statics.length) return;
    this.instant(() => statics.forEach((b) => this.ctx.store.update(b.id, { dynamic: true })));
  }

  /** Is this hand solid right now? (Not pinching, not doing anything, not using the menu.) */
  handSolid(p: Pointer): boolean {
    if (this.mode !== 'solid' || !p.visible || p.pressed) return false;
    const src = p.source as HandSource;
    if (this.single.has(src) || this.two?.members.includes(src)) return false;
    return !(this.menu.isOpen && this.menu.opener === src);
  }

  togglePhysics(id: number): void {
    const b = this.ctx.store.get(id);
    if (!b) return;
    if (b.dynamic) {
      const s = snapped(b);
      this.ctx.store.update(id, { ...s, dynamic: false });
    } else {
      this.ctx.store.update(id, { dynamic: true });
    }
  }

  deleteHovered(): void {
    const id = this.hoverMouse;
    if (id === null || this.busy) return;
    this.instant(() => this.ctx.store.remove(id));
  }

  togglePhysicsHovered(): void {
    const id = this.hoverMouse;
    if (id === null || this.busy) return;
    this.instant(() => this.togglePhysics(id));
  }

  // -------------------------------------------------------------------- visuals

  private updateVisuals(mouse: Pointer, hands: Pointer[]): void {
    const { world } = this.ctx;
    const hl = new Map<number, number>();
    const color = modeInfo(this.mode).highlight;

    this.hoverMouse = mouse.visible ? world.pick(mouse.ray)?.id ?? null : null;
    if (this.hoverMouse !== null && !this.single.has('mouse')) hl.set(this.hoverMouse, color);
    this.showHandlesFor('mouse', mouse);

    for (const h of hands) {
      const role = h.source as HandSource;
      this.showHandlesFor(role, h);
      if (!h.visible) {
        world.setCursor(role, null, false);
        continue;
      }
      const acting = this.single.has(role) || !!this.two?.members.includes(role);
      const hover = !acting && !this.menu.isOpen ? this.pickFor(h)?.id ?? null : null;
      if (hover !== null) hl.set(hover, color);
      world.setCursor(role, h.ray.at(cursorDistance(this.ctx, h), new Vector3()), h.pressed, hover !== null);
    }

    for (const it of [...this.single.values(), this.two?.it]) {
      if (it?.blockId !== undefined) hl.set(it.blockId, 0x9fb7ff);
    }
    this.ctx.highlights = hl;
  }

  /** Grab points of the block this pointer is aimed at (Move only), or of the block it's resizing. */
  private showHandlesFor(slot: PointerSource, p: Pointer): void {
    const { world, store } = this.ctx;
    const it = this.single.get(slot);
    if (it instanceof HandleDrag) return world.showHandles(slot, store.get(it.blockId) ?? null, it.handle);
    if (it instanceof Grab) return world.showHandles(slot, store.get(it.blockId) ?? null, CENTER);
    const free = !it && !this.two?.members.includes(slot as HandSource) && !this.menu.isOpen;
    if (!free || !p.visible || this.mode !== 'move') return world.showHandles(slot, null, -1);
    const aim = this.aimFor(p);
    const b = aim.hit ? store.get(aim.hit.id) ?? null : null;
    world.showHandles(slot, b, b ? aim.handle : -1);
  }
}
