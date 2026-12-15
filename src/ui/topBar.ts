import type { PointerSource } from '../input/pointer';
import { CREATE_SHAPES, EDIT_TOOLS, OBJECT_TOOLS, PALETTE, type CreateShape, type PointerMode, type Tool } from '../tools/modes';
import type { Dweller } from './dwell';

export type BarAction =
  | { type: 'tool'; tool: Tool; src: PointerSource }
  | { type: 'shape'; shape: CreateShape; src: PointerSource }
  | { type: 'physics' }
  | { type: 'color'; color: string }
  | { type: 'wreck' }
  | { type: 'exitEdit' }
  | { type: 'boxDelete' }
  | { type: 'boxDuplicate' }
  | { type: 'boxClear' };

/** Bar actions that set the tool of the pointer that clicked. */
type PickAction = { type: 'tool'; tool: Tool } | { type: 'shape'; shape: CreateShape };

export interface BarState {
  /** Every pointer's own mode. */
  modes: Record<PointerSource, PointerMode>;
  /** Pointers whose badges show (and whose tools light their buttons up). */
  shown: PointerSource[];
  /** Badge text per pointer ("R", "L", "🖱"). */
  names: Record<PointerSource, string>;
  /** Scene physics switch. */
  physicsOn: boolean;
  /** Is the selected block a wrecking ball (null = nothing selected, or a wall). */
  wreck: boolean | null;
  /** What's selected for Edit ("Block 3", "Wall 5"; empty = nothing). */
  selection: string;
  /** The selected block's color. */
  color: string;
  /** Box selection: none, a footprint waiting for its height, or a finished box. */
  box: 'none' | 'draft' | 'set';
}

interface Marked {
  el: HTMLButtonElement;
  who: HTMLElement;
  /** Does a pointer in this mode use the button's tool? */
  uses: (m: PointerMode) => boolean;
}

const SOURCES: PointerSource[] = ['mouse', 'dominant', 'off'];

/**
 * The always-visible menu at the top of the screen. A hand selects a button by pointing its
 * index fingertip at it until it fills up (the shared `Dweller`), or by pinching over it like
 * any HUD button; the mouse clicks. A tool button sets the tool of the pointer that picked it
 * only, and carries a badge (L / R / 🖱) for each pointer using it. The Object tools and the
 * physics switch always show; while a block is selected the Edit group follows them.
 */
export class TopBar {
  readonly el: HTMLDivElement;
  private buttons: HTMLButtonElement[] = [];
  private marked: Marked[] = [];
  private key = '';
  private marksKey = '';
  onAction?: (a: BarAction) => void;

  constructor(
    parent: HTMLElement,
    private dweller: Dweller,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'topbar';
    parent.appendChild(this.el);
  }

  render(s: BarState): void {
    const all = SOURCES.map((src) => s.modes[src]);
    const creating = all.some((m) => !m.editing && m.objectTool === 'create');
    const recoloring = all.some((m) => m.editing && m.editTool === 'recolor');
    // Rebuild only when the set of buttons changes; badges and highlights update in place.
    const key = JSON.stringify([creating, recoloring, s.physicsOn, s.wreck, s.selection, s.color, s.box]);
    if (key !== this.key) {
      this.key = key;
      this.build(s, creating, recoloring);
    }
    this.mark(s);
  }

  private build(s: BarState, creating: boolean, recoloring: boolean): void {
    this.el.innerHTML = '';
    this.buttons = [];
    this.marked = [];
    this.marksKey = '';

    const add = (html: string, action: BarAction | PickAction, cls: string, active: boolean, title = '') => {
      const b = document.createElement('button');
      b.className = `bar-btn ${cls}`;
      b.classList.toggle('active', active);
      b.dataset.handClick = '';
      b.dataset.dwell = '';
      b.title = title;
      b.innerHTML = `<span class="fill"></span>${html}`;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        // Hands click through the Dweller (point-and-hold or pinch), which says which hand it was.
        const src = this.dweller.clicker ?? 'mouse';
        this.onAction?.(action.type === 'tool' || action.type === 'shape' ? { ...action, src } : action);
      });
      this.el.appendChild(b);
      this.buttons.push(b);
      return b;
    };
    const addTool = (html: string, action: PickAction, cls: string, uses: Marked['uses'], title = '') => {
      const el = add(`${html}<span class="who"></span>`, action, cls, false, title);
      this.marked.push({ el, who: el.querySelector('.who')!, uses });
    };
    const toolHtml = (t: { icon: string; label: string; key: string }) =>
      `<span class="ico">${t.icon}</span><span class="lbl">${t.label}</span><kbd>${t.key}</kbd>`;

    for (const t of OBJECT_TOOLS) {
      addTool(toolHtml(t), { type: 'tool', tool: t.id }, '', (m) => !m.editing && m.objectTool === t.id, t.hint);
      if (t.id === 'create' && creating) {
        for (const sh of CREATE_SHAPES)
          addTool(
            `<span class="ico">${sh.icon}</span><span class="lbl">${sh.label}</span>`,
            { type: 'shape', shape: sh.id },
            'sub',
            (m) => !m.editing && m.objectTool === 'create' && m.createShape === sh.id,
          );
      }
      if (t.id === 'select' && s.box !== 'none') {
        if (s.box === 'set') {
          add('<span class="ico">🗑</span><span class="lbl">Delete all</span>', { type: 'boxDelete' }, 'sub', false, 'Delete everything in the box (one undo step)');
          add('<span class="ico">⧉</span><span class="lbl">Duplicate</span>', { type: 'boxDuplicate' }, 'sub', false, 'Copy everything in the box one box-width over; the box moves onto the copy');
        }
        add('<span class="ico">✕</span><span class="lbl">Clear</span><kbd>Esc</kbd>', { type: 'boxClear' }, 'sub', false, 'Drop the selection box');
      }
    }
    add(
      `<span class="ico">⚛</span><span class="lbl">Physics ${s.physicsOn ? 'on' : 'off'}</span><kbd>P</kbd>`,
      { type: 'physics' },
      'toggle physics',
      s.physicsOn,
      s.physicsOn
        ? 'Physics is on: blocks fall and can be thrown (Move, let go). Turn off to freeze them onto the grid where they lie.'
        : 'Turn physics on for the whole scene: every block falls and can be thrown. Walls stay put.',
    );

    if (s.selection) {
      const badge = document.createElement('div');
      badge.className = 'badge edit';
      badge.innerHTML = `EDIT<small>${s.selection}</small>`;
      this.el.appendChild(badge);
      for (const t of EDIT_TOOLS) {
        addTool(toolHtml(t), { type: 'tool', tool: t.id }, 'edit-btn', (m) => m.editing && m.editTool === t.id, t.hint);
        if (t.id === 'recolor' && recoloring) {
          for (const c of PALETTE) {
            const b = add('', { type: 'color', color: c }, 'sub swatch-btn', c.toLowerCase() === s.color.toLowerCase());
            b.style.setProperty('--swatch', c);
          }
        }
      }
      if (s.wreck !== null) {
        add(
          `<span class="ico">💥</span><span class="lbl">Wrecking ball</span>`,
          { type: 'wreck' },
          'toggle wreck',
          s.wreck,
          'Make this block a wrecking ball: it smashes whatever it hits while moving fast',
        );
      }
      add('<span class="ico">←</span><span class="lbl">Object</span><kbd>Tab</kbd>', { type: 'exitEdit' }, 'exit', false, 'Everyone back to Object mode');
    }
    this.dweller.disarm();
  }

  /** Light up the buttons the shown pointers use, with a badge per pointer. */
  private mark(s: BarState): void {
    const key = JSON.stringify([s.shown, s.names, s.shown.map((src) => s.modes[src])]);
    if (key === this.marksKey) return;
    this.marksKey = key;
    for (const { el, who, uses } of this.marked) {
      const users = s.shown.filter((src) => uses(s.modes[src]));
      el.classList.toggle('active', users.length > 0);
      who.innerHTML = users.map((src) => `<i class="${src}">${s.names[src]}</i>`).join('');
    }
  }

  /** Labels of the buttons currently shown (for debugging/tests). */
  labels(): string[] {
    return this.buttons.map((b) => b.textContent ?? '');
  }
}
