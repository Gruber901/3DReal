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
  isEditTool,
  isObjectTool,
  modeTool,
  newPointerMode,
  toolInfo,
  type PointerMode,
  type Tool,
} from './modes';
import { SMASH_SPEED } from '../physics/physics';
import { isDoubleTap, tapLimits, type TapRecord } from './tap';
import { BoxFootprint, BoxHeight, BoxMove, BoxScale, BoxSelection } from './boxSelect';

type HandSource = 'dominant' | 'off';

/** Half the ground grid's size: Create builds on the grid, not out in the void. */
const GRID_HALF = 30;
/** Emissive highlight of the block being edited. */
const SELECTED_HL = 0xff9f1c;
/** How close (screen px) a pointer must be to a selection-box handle to grab it. */
const BOX_HANDLE_PX = { mouse: 30, hand: 60 };
/** Emissive highlight of the blocks in the box selection. */
const BOX_HL = 0x1d8fb0;
/** A thrown wrecking ball's flight ends once it's this slow for this long (or after FLIGHT_MAX_MS). */
const FLIGHT_SETTLE_MS = 300;
const FLIGHT_MAX_MS = 4000;
/** A hand's badge stays on the top bar this long after it was last tracked. */
const HAND_SHOWN_MS = 10000;
/** The mouse's badge shows this long after it moved (or whenever no hand is tracked). */
const MOUSE_SHOWN_MS = 3000;
const SOURCES: PointerSource[] = ['mouse', 'dominant', 'off'];

/** One pointer's mode, for the HUD's mode line. */
export interface ModeSummary {
  source: PointerSource;
  name: string;
  icon: string;
  label: string;
  edit: boolean;
}

/** A block and grab point, decided at the moment of the pinch. */
interface Aim {
  hit: PickHit | null;
  handle: number;
}

/**
 * Gesture map (either hand, both hands independently). Every pointer (mouse, each hand) has its
 * own mode and tool, picked from the shared top bar by whichever pointer clicks/dwells/pinches
 * the button. A pinch acts on whatever it's over:
 * - Object mode: pinch a block for the tool's action (Move carries it). Double-pinch a block in
 *   Move to enter Edit mode on it. Create → Wall: pinch the ground and drag to draw a wall.
 * - Edit mode (one selected block, shared by every pointer that enters Edit; each has its own
 *   Edit tool. A double-pinch on another block moves the selection for everyone): Resize = face/corner dots or both hands spread/squeeze,
 *   Rotate = drag a ring (any angle, clicks onto 90° when close), Recolor = palette in the top
 *   bar, Wrecking ball = toggle. "← Object" / Tab takes every pointer out of Edit. Picking an
 *   Object tool takes just that pointer out (the selection clears once nobody edits it).
 * - Physics switch (top bar / P): every block gets physics (on) or freezes onto the grid (off).
 *   With physics on, Move throws a block when you let go. A carried or thrown wrecking ball
 *   knocks loose the grid blocks it hits.
 * - Pinch on empty space: orbit by moving, zoom by pushing/pulling. Both hands: pan + zoom.
 * - Top bar: point the index fingertip at a button until it fills (or pinch it).
 * Mouse: left button = pinch, double-click = double-pinch, Tab toggles Edit on the hovered block,
 * 1–3 pick the mouse's own tool.
 */
export class ToolManager {
  /** Each pointer's own mode and tools. */
  readonly modes: Record<PointerSource, PointerMode> = { mouse: newPointerMode(), dominant: newPointerMode(), off: newPointerMode() };
  /** Scene physics switch: on = every block (but walls) is dynamic, and new cubes are too. */
  physicsOn = false;
  /** Select tool: the one box selection, shared by all pointers. */
  readonly sel = new BoxSelection();
  /** The block being edited; set exactly while at least one pointer is in Edit mode. */
  selected: number | null = null;
  /** Pointers whose badges show on the top bar / HUD right now. */
  shown: PointerSource[] = ['mouse'];
  /** The pointer whose mode changed last: its hint is the one the HUD shows. */
  private lastChanged: PointerSource = 'mouse';
  private lastSeen: Record<PointerSource, number> = { mouse: -Infinity, dominant: -Infinity, off: -Infinity };
  private lastMouse = { x: NaN, y: NaN };
  onChange?: () => void;
  /** Block under the mouse (for keyboard shortcuts). */
  hoverMouse: number | null = null;

  private single = new Map<PointerSource, Interaction>();
  private two: { it: Interaction; members: [HandSource, HandSource] } | null = null;
  private lastNow = 0;
  /** Each pointer's last tap on a block in Move: a second one nearby soon after enters Edit. */
  private lastTap = new Map<PointerSource, TapRecord>();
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

  /** The tool a pointer is using right now. */
  toolOf(src: PointerSource): Tool {
    return modeTool(this.modes[src]);
  }

  /** Is any pointer in Edit mode? */
  get editing(): boolean {
    return this.selected !== null;
  }

  /** Badge names: the hands are L/R by the dominant-hand setting. */
  names(): Record<PointerSource, string> {
    const d = this.ctx.settings.dominant === 'Left' ? 'L' : 'R';
    return { mouse: '🖱', dominant: d, off: d === 'L' ? 'R' : 'L' };
  }

  /** The shown pointers' modes (HUD mode line) and the hint to show. */
  summary(): { items: ModeSummary[]; hint: string } {
    const names = this.names();
    const items = this.shown.map((source) => {
      const info = toolInfo(this.toolOf(source));
      return { source, name: names[source], icon: info.icon, label: info.label, edit: this.modes[source].editing };
    });
    const hintSrc = this.shown.includes(this.lastChanged) ? this.lastChanged : this.shown[0];
    return { items, hint: toolInfo(this.toolOf(hintSrc)).hint };
  }

  get busy(): boolean {
    return this.single.size > 0 || this.two !== null || this.flight !== null;
  }

  /** Can't switch tools/modes while carrying/resizing something (a swallowed press or camera drag is fine). */
  private canSwitch(): boolean {
    if (this.two?.it instanceof TwoHandScale) return false;
    return ![...this.single.values()].some(
      (it) => (it.blockId !== undefined && !(it instanceof Touch)) || it instanceof BoxMove || it instanceof BoxScale,
    );
  }

  private notify(): void {
    const sel = this.selected !== null ? this.ctx.store.get(this.selected) : undefined;
    this.bar.render({
      modes: this.modes,
      shown: this.shown,
      names: this.names(),
      physicsOn: this.physicsOn,
      wreck: sel && sel.kind !== 'wall' ? sel.wreck : null,
      box: this.sel.exists ? (this.sel.draft ? 'draft' : 'set') : 'none',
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
        this.setTool(a.src, a.tool);
        break;
      case 'shape': {
        if (!this.canSwitch()) break;
        const m = this.modes[a.src];
        m.createShape = a.shape;
        m.objectTool = 'create';
        this.leaveEdit(a.src);
        this.lastChanged = a.src;
        this.notify();
        break;
      }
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
      case 'boxDelete':
        if (this.sel.busy || !this.canSwitch()) break;
        this.sel.deleteAll(this.ctx);
        this.notify();
        break;
      case 'boxDuplicate':
        if (this.sel.busy || !this.canSwitch()) break;
        this.sel.duplicate(this.ctx);
        this.notify();
        break;
      case 'boxClear':
        this.clearBox();
        break;
    }
  }

  /**
   * Set one pointer's tool. An Edit tool makes it join Edit on the selected block (refused when
   * nothing is selected); an Object tool takes it out of Edit.
   */
  setTool(src: PointerSource, t: Tool): boolean {
    if (!this.canSwitch()) return false;
    const m = this.modes[src];
    if (isEditTool(t)) {
      if (this.selected === null) return false;
      m.editing = true;
      m.editTool = t;
    } else if (isObjectTool(t)) {
      m.objectTool = t;
      this.leaveEdit(src);
    } else return false;
    this.lastChanged = src;
    this.notify();
    return true;
  }

  /** Number keys pick the mouse's tool from the group it's in. */
  setToolByKey(key: string): boolean | null {
    const list = this.modes.mouse.editing ? EDIT_TOOLS : OBJECT_TOOLS;
    const t = (list as { id: Tool; key: string }[]).find((x) => x.key === key);
    return t ? this.setTool('mouse', t.id) : null;
  }

  /**
   * `src` enters Edit on block `id`. Another block already selected? The selection moves, and
   * the pointers editing it follow (keeping their Edit tools).
   */
  enterEdit(id: number, src: PointerSource = 'mouse'): boolean {
    if (!this.canSwitch() || !this.ctx.store.get(id)) return false;
    if (this.selected !== id) {
      this.releaseSelected();
      this.selected = id;
      this.ctx.world.showRings(null, -1);
    }
    this.ctx.physics.hold(id); // frozen while editing
    const m = this.modes[src];
    if (!m.editing) {
      m.editing = true;
      m.editTool = 'resize';
    }
    this.lastChanged = src;
    this.notify();
    return true;
  }

  /** "← Object" / Tab: every pointer leaves Edit mode. */
  exitEdit(): boolean {
    if (this.selected === null) return false;
    if (!this.canSwitch()) return false;
    this.releaseSelected();
    this.clearSelection();
    return true;
  }

  /** Tab: edit the hovered block, or take everyone back to Object mode. */
  toggleEdit(): boolean {
    if (this.selected !== null) return this.exitEdit();
    return this.hoverMouse !== null && this.enterEdit(this.hoverMouse, 'mouse');
  }

  /** One pointer leaves Edit; the last one out clears the selection. */
  private leaveEdit(src: PointerSource): void {
    if (!this.modes[src].editing) return;
    this.modes[src].editing = false;
    if (this.selected !== null && !SOURCES.some((s) => this.modes[s].editing)) {
      this.releaseSelected();
      this.clearSelection();
    }
  }

  /** Drop the box selection (Clear, Esc, undo/redo/load). Refused while it's being worked. */
  clearBox(): boolean {
    if (this.sel.busy) return false;
    if (!this.sel.exists) return true;
    this.sel.clear(this.ctx);
    this.notify();
    return true;
  }

  /** Which handle of the box selection a pointer is on: 1..6 face arrows, 7..14 corners, else -1. */
  private boxAim(p: Pointer): number {
    if (!this.sel.ready) return -1;
    return this.ctx.world.pickSelHandle(this.sel.box!, p.ndc, p.source === 'mouse' ? BOX_HANDLE_PX.mouse : BOX_HANDLE_PX.hand);
  }

  /** Unfreeze the selected block (it falls again if it's physics). */
  private releaseSelected(): void {
    const b = this.selected !== null ? this.ctx.store.get(this.selected) : undefined;
    if (b) this.ctx.physics.release(b.id, b.dynamic ? new Vector3() : undefined);
  }

  private clearSelection(): void {
    this.selected = null;
    for (const s of SOURCES) this.modes[s].editing = false;
    this.ctx.world.showRings(null, -1);
    this.notify();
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

    // The edited block vanished (undo, load, delete): everyone back to Object mode.
    if (this.selected !== null && !this.ctx.store.get(this.selected)) this.clearSelection();
    this.updateShown(mouse, dom, off, now);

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
          if (it instanceof Grab && it.tapped) this.lastTap.set(p.source, { id: it.blockId, t: now, ...it.press });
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
    if (this.selected !== null) this.ctx.physics.hold(this.selected);
    // ...and the box selection's physics members.
    this.sel.hold(this.ctx);

    this.updateVisuals(mouse, [dom, off]);
    this.notify(); // badges follow which pointers are around (the bar and HUD skip no-op redraws)
  }

  /** Hands show on the bar while tracked (and a while after); the mouse when no hand is, or it just moved. */
  private updateShown(mouse: Pointer, dom: Pointer, off: Pointer, now: number): void {
    for (const h of [dom, off]) if (h.visible) this.lastSeen[h.source] = now;
    if (mouse.visible && (mouse.ndc.x !== this.lastMouse.x || mouse.ndc.y !== this.lastMouse.y || mouse.pressed)) {
      if (!Number.isNaN(this.lastMouse.x)) this.lastSeen.mouse = now;
      this.lastMouse = { x: mouse.ndc.x, y: mouse.ndc.y };
    }
    const handNow = dom.visible || off.visible;
    this.shown = SOURCES.filter((s) =>
      s === 'mouse' ? !handNow || now - this.lastSeen.mouse < MOUSE_SHOWN_MS : now - this.lastSeen[s] < HAND_SHOWN_MS,
    );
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
    for (const it of this.single.values()) {
      if (it.blockId === id) return true;
      if ((it instanceof BoxMove || it instanceof BoxScale) && it.memberIds.includes(id)) return true;
    }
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
        this.dweller.clickAs(el, p.source);
        return new Noop();
      }
    }
    const { ctx } = this;
    const nothing = () => new OrbitDrag(ctx, p);
    const mode = this.modes[p.source];

    if (mode.editing) {
      const sel = this.selected;
      if (sel === null || !ctx.store.get(sel) || this.blockInUse(sel)) return nothing();
      switch (mode.editTool) {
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
    if (hit && this.blockInUse(hit.id) && mode.objectTool !== 'create' && mode.objectTool !== 'select') return new Noop();

    switch (mode.objectTool) {
      case 'move': {
        // Double-pinch: matched by block or by screen distance, since a hand's second pinch
        // often picks the neighbouring block (or nothing) as the pinch point slides.
        const tap = this.lastTap.get(p.source);
        this.lastTap.delete(p.source);
        const s = p.screen();
        if (tap && ctx.store.get(tap.id) && !this.blockInUse(tap.id) && isDoubleTap(tapLimits(p.source), tap, now, s.x, s.y, hit?.id ?? null)) {
          this.enterEdit(tap.id, p.source);
          return new Noop();
        }
        if (!hit) return nothing();
        return new Grab(ctx, hit.id, p, hit.point, now);
      }
      case 'create': {
        if (mode.createShape === 'wall') {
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
        g.tappable = false;
        return g;
      }
      case 'select': {
        const { sel } = this;
        if (sel.busy) return nothing(); // another pointer is working the box
        if (sel.draft) return new BoxHeight(ctx, p, sel);
        if (sel.ready) {
          // With a box up, a pinch only works its handles; missing them just changes the view.
          // (Clear it first to draw a new one.)
          const h = this.boxAim(p);
          if (h >= 1 && h <= 6) return new BoxMove(ctx, p, sel, h);
          if (h >= 7) return new BoxScale(ctx, p, sel, h);
          return nothing();
        }
        // A new footprint, on the ground (or under the block that's pointed at).
        const g = ctx.world.pick(p.ray)?.point ?? ctx.world.intersectGround(p.ray);
        if (!g || Math.abs(g.x) > GRID_HALF || Math.abs(g.z) > GRID_HALF) return nothing();
        const it = new BoxFootprint(ctx, p, sel, g);
        this.notify();
        return it;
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

    if (otherIt instanceof OrbitDrag && !this.pickFor(p) && !(this.resizing(p.source) && this.resizeAim(p) >= 0)) {
      // Both hands pinching empty space: pan + zoom.
      otherIt.end();
      two = new TwoHandPan(ctx, other, p);
    } else if (
      this.resizing(p.source) &&
      this.resizing(other.source) &&
      (otherIt as Interaction).blockId === this.selected &&
      this.selected !== null
    ) {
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
    const id = this.modes.mouse.editing ? this.selected : this.hoverMouse;
    if (id === null || this.busy) return;
    this.instant(() => this.ctx.store.remove(id));
  }

  // -------------------------------------------------------------------- visuals

  private resizing(src: PointerSource): boolean {
    const m = this.modes[src];
    return m.editing && m.editTool === 'resize';
  }

  private rotating(src: PointerSource): boolean {
    const m = this.modes[src];
    return m.editing && m.editTool === 'rotate';
  }

  private updateVisuals(mouse: Pointer, hands: Pointer[]): void {
    const { world } = this.ctx;
    const hl = new Map<number, number>();
    const colorOf = (src: PointerSource) => toolInfo(this.toolOf(src)).highlight;
    const sel = this.selected !== null ? this.ctx.store.get(this.selected) ?? null : null;

    this.hoverMouse = mouse.visible ? world.pick(mouse.ray)?.id ?? null : null;
    const selecting = (src: PointerSource) => this.toolOf(src) === 'select';
    if (!this.modes.mouse.editing && !selecting('mouse') && this.hoverMouse !== null && !this.single.has('mouse')) hl.set(this.hoverMouse, colorOf('mouse'));

    // Box selection: its frame, members, and (for pointers in Select) its handles.
    const boxActive = new Set<number>();
    let boxHandles = false;
    for (const p of [mouse, ...hands]) {
      if (!selecting(p.source) || (p.source !== 'mouse' && !p.visible)) continue;
      boxHandles = true;
      const it = this.single.get(p.source);
      if (it instanceof BoxMove || it instanceof BoxScale) boxActive.add(it.handle);
      else if (!it) {
        const h = this.boxAim(p);
        if (h > 0) boxActive.add(h);
      }
    }
    world.showSelBox(this.sel.view ?? this.sel.box, this.sel.draft, boxHandles, boxActive);
    for (const id of this.sel.ids) hl.set(id, BOX_HL);

    // Rotation rings: shown while any pointer around is in Edit → Rotate.
    let ring = -1;
    let drag: RingDrag | null = null;
    let rotateShown = false;
    for (const p of [mouse, ...hands]) {
      const it = this.single.get(p.source);
      if (it instanceof RingDrag) drag = it;
      else if (ring < 0 && !it && p.visible && this.rotating(p.source)) ring = this.ringAim(p);
      if ((p.source === 'mouse' || p.visible) && this.rotating(p.source)) rotateShown = true;
    }
    if (drag) ring = drag.axis;
    // While a ring is being dragged, only that ring shows, with the angle next to the block.
    world.showRings(rotateShown || drag ? sel : null, ring, !!drag);
    world.showAngle(drag ? drag.center : null, drag?.angleDeg, drag?.snappedNow);

    const names = this.names();
    this.showHandlesFor('mouse', mouse);
    for (const h of hands) {
      const role = h.source as HandSource;
      this.showHandlesFor(role, h);
      if (!h.visible) {
        world.setCursor(role, null, false);
        continue;
      }
      const m = this.modes[role];
      const acting = this.single.has(role) || !!this.two?.members.includes(role);
      let hover: number | null = null;
      if (!acting) {
        if (m.editing) hover = this.selected !== null && this.pickFor(h)?.id === this.selected ? this.selected : null;
        else if (selecting(role)) hover = this.boxAim(h) > 0 ? -1 : null; // on a box handle
        else hover = this.pickFor(h)?.id ?? null;
      }
      if (hover !== null && hover >= 0 && !m.editing) hl.set(hover, colorOf(role));
      const info = toolInfo(this.toolOf(role));
      const pos = h.ray.at(cursorDistance(this.ctx, h), new Vector3());
      world.setCursor(role, pos, h.pressed, hover !== null, info.highlight, `${names[role]} ${info.icon}`);
    }

    for (const it of [...this.single.values(), this.two?.it]) {
      if (it?.blockId !== undefined) hl.set(it.blockId, 0x9fb7ff);
    }
    if (this.selected !== null) hl.set(this.selected, SELECTED_HL);
    this.ctx.highlights = hl;
  }

  /** Edit → Resize: grab points of the selected block for this pointer. */
  private showHandlesFor(slot: PointerSource, p: Pointer): void {
    const { world, store } = this.ctx;
    const it = this.single.get(slot);
    if (it instanceof HandleDrag) return world.showHandles(slot, store.get(it.blockId) ?? null, it.handle);
    const sel = this.selected !== null ? store.get(this.selected) ?? null : null;
    const show = sel && this.resizing(slot) && (slot === 'mouse' || p.visible);
    if (!show) return world.showHandles(slot, null, -1);
    const free = !it && !this.two?.members.includes(slot as HandSource);
    world.showHandles(slot, sel, free && p.visible ? this.resizeAim(p) : -1);
  }
}
