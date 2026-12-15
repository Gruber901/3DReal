import type { Settings } from '../settings';
import type { HudAction } from './hud';

/**
 * Left-edge drawer of hand-friendly actions: Undo, Redo, Calibrate depth, Reset to Default.
 * The ☰ tab and every button take a click, a pinch, or fingertip point-and-hold (`data-dwell`).
 * Open/closed is remembered in settings.
 */
export class SideDrawer {
  readonly el: HTMLDivElement;
  private undoBtn: HTMLButtonElement;
  private redoBtn: HTMLButtonElement;
  private tab: HTMLButtonElement;

  constructor(
    root: HTMLElement,
    private settings: Settings,
    private handlers: { onAction: (a: HudAction) => void; onSettings: () => void },
  ) {
    this.el = document.createElement('div');
    this.el.className = 'side-drawer';

    const button = (html: string, cls: string, title: string, onClick: () => void) => {
      const b = document.createElement('button');
      b.className = `bar-btn side-btn ${cls}`;
      b.dataset.handClick = '';
      b.dataset.dwell = '';
      b.title = title;
      b.innerHTML = `<span class="fill"></span>${html}`;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick();
      });
      return b;
    };
    const item = (ico: string, label: string, a: HudAction, title: string) =>
      button(`<span class="ico">${ico}</span><span class="lbl">${label}</span>`, '', title, () => handlers.onAction(a));

    this.tab = button('<span class="ico">☰</span>', 'side-tab', 'Show/hide this menu', () => this.setOpen(!this.settings.leftDrawerOpen));
    const body = document.createElement('div');
    body.className = 'side-body';
    this.undoBtn = item('↶', 'Undo', 'undo', 'Ctrl+Z');
    this.redoBtn = item('↷', 'Redo', 'redo', 'Ctrl+Y');
    body.append(
      this.undoBtn,
      this.redoBtn,
      item('🎯', 'Calibrate', 'calibrate', 'C: hold your dominant hand at a comfortable distance and press'),
      item('⟲', 'Reset scene', 'resetDefault', 'Go back to the original scene (asks first; Ctrl+Z undoes it)'),
    );
    this.el.append(this.tab, body);
    root.appendChild(this.el);
    this.setOpen(settings.leftDrawerOpen, false);
  }

  setOpen(open: boolean, save = true): void {
    this.settings.leftDrawerOpen = open;
    this.el.classList.toggle('open', open);
    this.tab.classList.toggle('active', open);
    if (save) this.handlers.onSettings();
  }

  setHistory(canUndo: boolean, canRedo: boolean): void {
    this.undoBtn.disabled = !canUndo;
    this.redoBtn.disabled = !canRedo;
  }
}
