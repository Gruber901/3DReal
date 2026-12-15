import type { PointerSource } from '../input/pointer';

/** Hold a fingertip on a button this long to select it; leaving drains it this fast. */
export const FILL_MS = 800;
const DRAIN_MS = 300;
/** A fingertip within this many px of a button's edge counts as on it. */
const SLACK_PX = 6;
/** The fingertip dot shows when the tip is this close to any dwell button. */
const NEAR_PX = 90;

export type Tips = Map<PointerSource, { x: number; y: number } | null>;

/**
 * Fingertip "point and hold" selection for every visible `[data-dwell]` element under `root`
 * (top bar, left drawer, confirm dialog). A button fills while a pointing fingertip rests on it
 * and is clicked (`el.click()`) when full, so it does exactly what a mouse click does. When an
 * element marked `[data-dwell-modal]` is visible, only the buttons inside it count.
 */
export class Dweller {
  private fill = new Map<HTMLElement, number>();
  private dots = new Map<PointerSource, HTMLDivElement>();
  /** False until no fingertip is on any button (so new buttons don't pick what's under a tip). */
  private armed = true;
  /** The hand whose fingertip/pinch is clicking a button right now (null = the mouse). */
  clicker: PointerSource | null = null;

  constructor(private root: HTMLElement) {}

  /** Whatever is under a fingertip right now must be left once before it can fill. */
  disarm(): void {
    this.armed = false;
    for (const el of this.fill.keys()) this.reset(el);
    this.fill.clear();
  }

  /** Click `el` on behalf of a hand, so the bar knows whose tool to set. */
  clickAs(el: HTMLElement, src: PointerSource): void {
    this.clicker = src;
    try {
      el.click();
    } finally {
      this.clicker = null;
    }
  }

  update(tips: Tips, dtMs: number): void {
    const els = this.targets();
    const rects = els.map((el) => el.getBoundingClientRect());
    const hot = new Map<HTMLElement, PointerSource>();
    for (const [src, tip] of tips) {
      const dot = this.dot(src);
      const near = !!tip && rects.some((r) => within(tip, r, NEAR_PX));
      dot.style.display = near ? 'block' : 'none';
      if (!tip || !near) continue;
      dot.style.left = `${tip.x}px`;
      dot.style.top = `${tip.y}px`;
      const i = rects.findIndex((r) => within(tip, r, SLACK_PX));
      if (i >= 0 && !hot.has(els[i])) hot.set(els[i], src);
    }
    if (hot.size === 0) this.armed = true;

    // Buttons that disappeared (re-rendered bar, closed drawer) just drop their fill.
    for (const el of [...this.fill.keys()]) if (!els.includes(el)) this.fill.delete(el);

    let picked: { el: HTMLElement; src: PointerSource } | null = null;
    for (const el of els) {
      const on = this.armed && hot.has(el);
      const prev = this.fill.get(el) ?? 0;
      const f = on ? Math.min(1, prev + dtMs / FILL_MS) : Math.max(0, prev - dtMs / DRAIN_MS);
      if (f > 0) this.fill.set(el, f);
      else this.fill.delete(el);
      el.style.setProperty('--fill', String(f));
      el.classList.toggle('hot', on);
      if (f >= 1) picked = { el, src: hot.get(el) ?? 'dominant' };
    }
    if (!picked) return;
    this.disarm();
    this.clickAs(picked.el, picked.src);
  }

  private targets(): HTMLElement[] {
    const visible = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && !(el as HTMLButtonElement).disabled;
    };
    const modal = [...this.root.querySelectorAll<HTMLElement>('[data-dwell-modal]')].find(visible);
    return [...(modal ?? this.root).querySelectorAll<HTMLElement>('[data-dwell]')].filter(visible);
  }

  private reset(el: HTMLElement): void {
    el.style.setProperty('--fill', '0');
    el.classList.remove('hot');
  }

  private dot(src: PointerSource): HTMLDivElement {
    let d = this.dots.get(src);
    if (!d) {
      d = document.createElement('div');
      d.className = `bar-tip ${src}`;
      this.root.appendChild(d);
      this.dots.set(src, d);
    }
    return d;
  }
}

const within = (p: { x: number; y: number }, r: DOMRect, slack: number) =>
  p.x >= r.left - slack && p.x <= r.right + slack && p.y >= r.top - slack && p.y <= r.bottom + slack;
