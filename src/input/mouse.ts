import type { PerspectiveCamera } from 'three';
import type { OrbitRig } from '../scene/orbitRig';
import { Pointer } from './pointer';

/**
 * Mouse â†’ Pointer. Left button is the "pinch". Right-drag pans and the wheel zooms directly
 * (always available); left-drag on empty space orbits via the tool manager.
 */
export class MouseInput {
  readonly pointer = new Pointer('mouse');
  private panning = false;
  private lastPan = { x: 0, y: 0 };
  /** Physical button state, plus a latch so a click shorter than one frame is never lost. */
  private down = false;
  private pressLatched = false;
  private releaseNext = false;

  constructor(
    el: HTMLElement,
    private rig: OrbitRig,
  ) {
    const toNdc = (e: PointerEvent | MouseEvent) => {
      const r = el.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1 };
    };

    el.addEventListener('pointerdown', (e) => {
      const p = toNdc(e);
      this.pointer.ndc.set(p.x, p.y);
      this.pointer.tip.set(p.x, p.y);
      this.pointer.visible = true;
      this.pointer.shift = e.shiftKey;
      this.pointer.ctrl = e.ctrlKey;
      if (e.button === 0) {
        this.down = true;
        this.pressLatched = true;
      }
      if (e.button === 2 || e.button === 1) {
        this.panning = true;
        this.lastPan = p;
      }
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic events have no capturable pointer */
      }
    });
    el.addEventListener('pointermove', (e) => {
      const p = toNdc(e);
      this.pointer.ndc.set(p.x, p.y);
      this.pointer.tip.set(p.x, p.y);
      this.pointer.visible = true;
      this.pointer.shift = e.shiftKey;
      this.pointer.ctrl = e.ctrlKey;
      if (this.panning) {
        this.rig.pan(p.x - this.lastPan.x, p.y - this.lastPan.y);
        this.lastPan = p;
      }
    });
    el.addEventListener('pointerup', (e) => {
      if (e.button === 0) this.down = false;
      if (e.button === 2 || e.button === 1) this.panning = false;
    });
    el.addEventListener('pointercancel', () => {
      this.down = false;
      this.panning = false;
    });
    el.addEventListener('pointerleave', () => {
      if (!this.down) this.pointer.visible = false;
    });
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.rig.zoom(Math.exp(e.deltaY * 0.0012));
      },
      { passive: false },
    );
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      this.pointer.shift = e.shiftKey;
      this.pointer.ctrl = e.ctrlKey;
    });
    window.addEventListener('keyup', (e) => {
      this.pointer.shift = e.shiftKey;
      this.pointer.ctrl = e.ctrlKey;
    });
    window.addEventListener('blur', () => {
      this.down = false;
      this.panning = false;
    });
  }

  update(camera: PerspectiveCamera): void {
    if (this.pressLatched) {
      // Press seen this frame; if it was already released, release on the next frame.
      this.pointer.pressed = true;
      this.pressLatched = false;
      this.releaseNext = !this.down;
    } else if (this.releaseNext) {
      this.pointer.pressed = false;
      this.releaseNext = false;
    } else {
      this.pointer.pressed = this.down;
    }
    this.pointer.endUpdate(camera);
  }
}
