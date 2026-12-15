import type { PointerSource } from '../input/pointer';
import type { Mode, ModeInfo } from '../tools/modes';

/** Distance from the fist to the options (px), and how wide the arc above it is. */
const RADIUS = 140;
const ARC = (130 * Math.PI) / 180;
/** An option counts as pointed at within this distance of its center (px). */
const HIT_R = 56;
/** Hold the fingertip on an option this long to select it; leaving drains it this fast. */
export const FILL_MS = 800;
const DRAIN_MS = 300;

/**
 * Mode menu: options fanned out in an arc above where the fist was. A hand selects by
 * holding its index fingertip on an option until it fills up; the mouse clicks.
 */
export class RadialMenu {
  readonly el: HTMLDivElement;
  private tipDot: HTMLDivElement;
  private items: { mode: Mode; el: HTMLButtonElement; x: number; y: number; fill: number }[] = [];
  private center = { x: 0, y: 0 };
  isOpen = false;
  highlighted: number | null = null;
  opener: PointerSource | null = null;
  openedAt = 0;
  /** False until the fingertip has been off every option once (so a sub-menu doesn't pick what's under it). */
  private armed = true;
  private last: { x: number; y: number; opener: PointerSource } | null = null;
  onSelect?: (m: Mode) => void;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'radial';
    const hub = document.createElement('div');
    hub.className = 'radial-hub';
    hub.textContent = '✊';
    hub.addEventListener('click', () => this.close());
    this.el.appendChild(hub);
    this.tipDot = document.createElement('div');
    this.tipDot.className = 'radial-tip';
    this.el.appendChild(this.tipDot);
    parent.appendChild(this.el);
  }

  get modes(): Mode[] {
    return this.items.map((i) => i.mode);
  }

  /** Open with `options` fanned out above (x, y). */
  open(x: number, y: number, opener: PointerSource, options: ModeInfo[], requireLeave = false): void {
    this.armed = !requireLeave;
    for (const it of this.items) it.el.remove();
    this.items = [];
    const mx = RADIUS + 60;
    this.center = {
      x: Math.min(window.innerWidth - mx, Math.max(mx, x)),
      y: Math.min(window.innerHeight - 50, Math.max(RADIUS + 50, y)),
    };
    const n = options.length;
    options.forEach((m, i) => {
      // Spread evenly over the arc, centered straight up.
      const a = -Math.PI / 2 + (n === 1 ? 0 : -ARC / 2 + (i * ARC) / (n - 1));
      const ox = Math.cos(a) * RADIUS;
      const oy = Math.sin(a) * RADIUS;
      const b = document.createElement('button');
      b.className = 'radial-slice';
      b.innerHTML = `<span class="fill"></span><span class="ico">${m.icon}</span><span>${m.label}</span>`;
      b.style.left = `${ox}px`;
      b.style.top = `${oy}px`;
      b.addEventListener('pointerenter', () => this.opener === 'mouse' && this.setHighlight(i));
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.select(i);
      });
      this.el.appendChild(b);
      this.items.push({ mode: m.id, el: b, x: ox, y: oy, fill: 0 });
    });
    this.el.style.left = `${this.center.x}px`;
    this.el.style.top = `${this.center.y}px`;
    this.el.classList.add('open');
    this.el.classList.toggle('hand', opener !== 'mouse');
    this.isOpen = true;
    this.opener = opener;
    this.last = { x: this.center.x, y: this.center.y, opener };
    this.openedAt = performance.now();
    this.setHighlight(null);
    this.tipDot.style.display = 'none';
  }

  /** Open new options where the last menu was, for the same pointer (a sub-menu). */
  reopen(options: ModeInfo[]): void {
    if (this.last) this.open(this.last.x, this.last.y, this.last.opener, options, true);
  }

  close(): void {
    this.el.classList.remove('open');
    this.isOpen = false;
    this.opener = null;
    this.setHighlight(null);
  }

  /**
   * A hand's index fingertip is at screen (x, y) (null = not visible). Fills the option under
   * it over FILL_MS and drains the rest; a full option is selected. Returns the selection.
   */
  dwell(tip: { x: number; y: number } | null, dtMs: number): Mode | null {
    if (!this.isOpen) return null;
    let hot: number | null = null;
    if (tip) {
      const lx = tip.x - this.center.x;
      const ly = tip.y - this.center.y;
      this.tipDot.style.display = 'block';
      this.tipDot.style.left = `${lx}px`;
      this.tipDot.style.top = `${ly}px`;
      let best = HIT_R;
      this.items.forEach((it, i) => {
        const d = Math.hypot(lx - it.x, ly - it.y);
        if (d < best) {
          best = d;
          hot = i;
        }
      });
    } else {
      this.tipDot.style.display = 'none';
    }
    if (hot === null) this.armed = true;
    if (!this.armed) hot = null;
    this.setHighlight(hot);
    let picked: number | null = null;
    this.items.forEach((it, i) => {
      it.fill = i === hot ? Math.min(1, it.fill + dtMs / FILL_MS) : Math.max(0, it.fill - dtMs / DRAIN_MS);
      it.el.style.setProperty('--fill', String(it.fill));
      if (it.fill >= 1) picked = i;
    });
    if (picked === null) return null;
    const m = this.items[picked].mode;
    this.select(picked);
    return m;
  }

  private select(i: number): void {
    const m = this.items[i].mode;
    this.close();
    this.onSelect?.(m);
  }

  /** Mode shown at option i (for tests). */
  optionLabels(): string[] {
    return this.items.map((it) => it.el.textContent ?? '');
  }

  private setHighlight(i: number | null): void {
    this.highlighted = i;
    this.items.forEach((it, j) => it.el.classList.toggle('hot', j === i));
  }
}
