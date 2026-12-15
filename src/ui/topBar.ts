import { CREATE_SHAPES, EDIT_TOOLS, OBJECT_TOOLS, PALETTE, type CreateShape, type EditorMode, type Tool } from '../tools/modes';
import type { Dweller } from './dwell';

export type BarAction =
  | { type: 'tool'; tool: Tool }
  | { type: 'shape'; shape: CreateShape }
  | { type: 'physics' }
  | { type: 'color'; color: string }
  | { type: 'wreck' }
  | { type: 'exitEdit' };

export interface BarState {
  mode: EditorMode;
  tool: Tool;
  shape: CreateShape;
  /** Scene physics switch. */
  physicsOn: boolean;
  /** Edit mode: is the selected block a wrecking ball (null = can't be one, e.g. a wall). */
  wreck: boolean | null;
  /** Edit mode: what's selected ("Block 3", "Wall 5"). */
  selection: string;
  /** Edit mode: the selected block's color. */
  color: string;
}

/**
 * The always-visible menu at the top of the screen. A hand selects a button by pointing its
 * index fingertip at it until it fills up (the shared `Dweller`), or by pinching over it like
 * any HUD button; the mouse clicks. Object mode shows the scene tools and the physics switch,
 * Edit mode the tools for the selected block.
 */
export class TopBar {
  readonly el: HTMLDivElement;
  private buttons: HTMLButtonElement[] = [];
  private key = '';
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
    const key = JSON.stringify(s);
    if (key === this.key) return;
    this.key = key;
    this.el.innerHTML = '';
    this.buttons = [];
    this.el.classList.toggle('edit', s.mode === 'edit');

    const badge = document.createElement('div');
    badge.className = 'badge';
    badge.innerHTML = s.mode === 'edit' ? `EDIT<small>${s.selection}</small>` : 'OBJECT';
    this.el.appendChild(badge);

    const add = (html: string, action: BarAction, cls: string, active: boolean, title = '') => {
      const b = document.createElement('button');
      b.className = `bar-btn ${cls}`;
      b.classList.toggle('active', active);
      b.dataset.handClick = '';
      b.dataset.dwell = '';
      b.title = title;
      b.innerHTML = `<span class="fill"></span>${html}`;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onAction?.(action);
      });
      this.el.appendChild(b);
      this.buttons.push(b);
      return b;
    };

    if (s.mode === 'object') {
      for (const t of OBJECT_TOOLS) {
        add(`<span class="ico">${t.icon}</span><span class="lbl">${t.label}</span><kbd>${t.key}</kbd>`, { type: 'tool', tool: t.id }, '', s.tool === t.id, t.hint);
        if (t.id === 'create' && s.tool === 'create') {
          for (const sh of CREATE_SHAPES)
            add(`<span class="ico">${sh.icon}</span><span class="lbl">${sh.label}</span>`, { type: 'shape', shape: sh.id }, 'sub', s.shape === sh.id);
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
    } else {
      for (const t of EDIT_TOOLS) {
        add(`<span class="ico">${t.icon}</span><span class="lbl">${t.label}</span><kbd>${t.key}</kbd>`, { type: 'tool', tool: t.id }, '', s.tool === t.id, t.hint);
        if (t.id === 'recolor' && s.tool === 'recolor') {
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
      add('<span class="ico">←</span><span class="lbl">Object</span><kbd>Tab</kbd>', { type: 'exitEdit' }, 'exit', false, 'Back to Object mode');
    }
    this.dweller.disarm();
  }

  /** Labels of the buttons currently shown (for debugging/tests). */
  labels(): string[] {
    return this.buttons.map((b) => b.textContent ?? '');
  }
}
