import type { Settings } from '../settings';
import { MODES, modeInfo, type Mode } from '../tools/modes';

export type HudAction =
  | 'undo'
  | 'redo'
  | 'save'
  | 'load'
  | 'export'
  | 'import'
  | 'clear'
  | 'calibrate'
  | 'camera'
  | 'resetView'
  | 'help';

const PALETTE = ['#4f9dff', '#ff6b6b', '#ffd166', '#06d6a0', '#b388ff', '#ff9f1c', '#f4f4f4', '#3d4454'];

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (html) el.innerHTML = html;
  return el;
};

/**
 * Screen UI. Every button carries data-hand-click so a dominant-hand pinch over it clicks it,
 * just like the mouse.
 */
export class Hud {
  private modeLabel: HTMLElement;
  private hint: HTMLElement;
  private stats: HTMLElement;
  private hands: HTMLElement;
  private status: HTMLElement;
  private toast: HTMLElement;
  private modeButtons = new Map<Mode, HTMLButtonElement>();
  private swatches: HTMLButtonElement[] = [];
  private colorInput: HTMLInputElement;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private camBtn!: HTMLButtonElement;
  private help: HTMLElement;
  private camSel: HTMLSelectElement;
  private toastTimer = 0;

  constructor(
    root: HTMLElement,
    private settings: Settings,
    private handlers: {
      onMode: (m: Mode) => void;
      onAction: (a: HudAction) => void;
      onSettings: () => void;
      onCamera: (deviceId: string) => void;
    },
  ) {
    // --- top-left: mode + hint
    const top = h('div', 'panel top-left');
    top.appendChild(h('div', 'title', 'Gesture Sandbox'));
    this.modeLabel = h('div', 'mode');
    this.hint = h('div', 'hint');
    this.status = h('div', 'status');
    top.append(this.modeLabel, this.hint, this.status);
    root.appendChild(top);

    // --- left: toolbar
    const tools = h('div', 'panel toolbar');
    for (const m of MODES) {
      const b = h('button', 'tool', `<span class="ico">${m.icon}</span><span class="lbl">${m.label}</span><kbd>${m.key}</kbd>`);
      b.dataset.handClick = '';
      b.title = m.hint;
      b.addEventListener('click', () => handlers.onMode(m.id));
      tools.appendChild(b);
      this.modeButtons.set(m.id, b);
    }
    root.appendChild(tools);

    // --- bottom-left: palette
    const pal = h('div', 'panel palette');
    for (const c of PALETTE) {
      const b = h('button', 'swatch');
      b.style.background = c;
      b.dataset.color = c;
      b.dataset.handClick = '';
      b.addEventListener('click', () => this.setColor(c));
      pal.appendChild(b);
      this.swatches.push(b);
    }
    this.colorInput = h('input', 'color-input');
    this.colorInput.type = 'color';
    this.colorInput.addEventListener('input', () => this.setColor(this.colorInput.value));
    pal.appendChild(this.colorInput);
    const dyn = h('label', 'check', `<input type="checkbox"> spawn with physics`);
    const dynInput = dyn.querySelector('input')!;
    dynInput.checked = settings.spawnDynamic;
    dynInput.addEventListener('change', () => {
      settings.spawnDynamic = dynInput.checked;
      handlers.onSettings();
    });
    pal.appendChild(dyn);
    root.appendChild(pal);

    // --- top-right: stats + hands
    const right = h('div', 'panel top-right');
    this.stats = h('div', 'stats');
    this.hands = h('div', 'hands');
    right.append(this.stats, this.hands);

    const actions = h('div', 'actions');
    const btn = (label: string, a: HudAction, title = '') => {
      const b = h('button', 'act', label);
      b.dataset.handClick = '';
      b.title = title;
      b.addEventListener('click', () => handlers.onAction(a));
      actions.appendChild(b);
      return b;
    };
    this.undoBtn = btn('↶ Undo', 'undo', 'Ctrl+Z');
    this.redoBtn = btn('↷ Redo', 'redo', 'Ctrl+Y');
    btn('Save', 'save', 'Ctrl+S (browser storage)');
    btn('Load', 'load', 'Load from browser storage');
    btn('Export', 'export', 'Download scene as JSON');
    btn('Import', 'import', 'Load scene from a JSON file');
    btn('Clear', 'clear', 'Remove all blocks');
    btn('Reset view', 'resetView', 'F');
    btn('Calibrate depth', 'calibrate', 'C: hold your dominant hand at a comfortable distance and press');
    this.camBtn = btn('Camera off', 'camera', 'Start/stop webcam tracking');
    btn('? Help', 'help', 'H');
    right.appendChild(actions);

    // settings
    const set = h('div', 'settings');
    const camRow = h('label', 'cam-row', '<span>Webcam</span>');
    this.camSel = h('select');
    this.camSel.innerHTML = '<option value="">Default camera</option>';
    this.camSel.addEventListener('change', () => handlers.onCamera(this.camSel.value));
    camRow.appendChild(this.camSel);
    set.appendChild(camRow);
    const slider = (label: string, key: 'depthGain' | 'reach', min: number, max: number, step: number) => {
      const row = h('label', 'slider', `<span>${label}</span>`);
      const inp = h('input');
      inp.type = 'range';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(settings[key]);
      inp.addEventListener('input', () => {
        settings[key] = Number(inp.value);
        handlers.onSettings();
      });
      row.appendChild(inp);
      set.appendChild(row);
    };
    slider('Depth gain', 'depthGain', 0.5, 3, 0.1);
    slider('Reach', 'reach', 1, 2, 0.05);
    const sk = h('label', 'check', `<input type="checkbox"> skeleton overlay`);
    const skIn = sk.querySelector('input')!;
    skIn.checked = settings.showSkeleton;
    skIn.addEventListener('change', () => {
      settings.showSkeleton = skIn.checked;
      handlers.onSettings();
    });
    set.appendChild(sk);
    right.appendChild(set);
    root.appendChild(right);

    this.toast = h('div', 'toast');
    root.appendChild(this.toast);

    this.help = h(
      'div',
      'help',
      `<h2>Controls</h2>
      <div class="cols"><div>
      <h3>Hands</h3>
      <ul>
        <li>Either hand does everything, and both hands can work at the same time</li>
        <li><b>Pinch</b> (thumb + index) <b>on a block</b>: the mode's action. In Move, the dot you grab decides: <b>center</b> moves the block, a <b>face</b> dot (yellow) resizes that side, a <b>corner</b> dot (pink) follows your hand. The cursor turns white when a pinch would hit a block</li>
        <li><b>Pinch on empty space</b>: move to orbit the view, push toward the webcam to zoom in, pull back to zoom out</li>
        <li>Carrying a block: push your hand toward the webcam to send it deeper, pull back to bring it closer</li>
        <li><b>Both hands on empty space</b>: move together to pan, spread apart to zoom in, squeeze together to zoom out. <b>Both hands on one block</b>: spread or squeeze to resize</li>
        <li><b>Fist</b>: opens the menu above your hand. Point at an option with your index finger and hold until it fills up. Another fist closes it. <b>Physics</b> opens a second choice: <b>Toggle</b> (per-block physics) or <b>Solid hand</b></li>
        <li><b>Solid hand</b>: everything becomes physics and your open hands are solid, so you can shove, sweep and flick blocks. Pinch a block to grab and throw it; your hand isn't solid while pinching</li>
        <li>Pinch over any on-screen button to click it</li>
      </ul></div><div>
      <h3>Mouse / keys</h3>
      <ul>
        <li>Left-drag: mode action on a block, orbit on empty space · Right-drag: pan · Wheel: zoom</li>
        <li>Drag a block's face or corner dot: resize · <kbd>Shift</kbd>-drag: move vertically · <kbd>Space</kbd> menu: click an option</li>
        <li><kbd>1</kbd>–<kbd>5</kbd> modes · <kbd>Space</kbd> menu · <kbd>P</kbd> toggle physics · <kbd>Del</kbd> delete</li>
        <li><kbd>Ctrl+Z</kbd>/<kbd>Ctrl+Y</kbd> undo/redo · <kbd>Ctrl+S</kbd> save · <kbd>C</kbd> calibrate depth · <kbd>F</kbd> reset view</li>
      </ul></div></div>
      <p class="dim">Click anywhere or press H to close.</p>`,
    );
    this.help.addEventListener('click', () => this.toggleHelp(false));
    root.appendChild(this.help);

    this.setColor(settings.color, false);
  }

  setMode(m: Mode): void {
    const info = modeInfo(m);
    this.modeLabel.innerHTML = `<span class="ico">${info.icon}</span> ${info.label}`;
    this.hint.textContent = info.hint;
    for (const [id, b] of this.modeButtons) b.classList.toggle('active', id === m);
  }

  setColor(c: string, notify = true): void {
    this.settings.color = c;
    this.colorInput.value = c;
    for (const s of this.swatches) s.classList.toggle('active', s.dataset.color === c);
    if (notify) this.handlers.onSettings();
  }

  setStats(html: string): void {
    this.stats.innerHTML = html;
  }

  setHands(html: string): void {
    this.hands.innerHTML = html;
  }

  setStatus(msg: string): void {
    this.status.textContent = msg;
  }

  setHistory(canUndo: boolean, canRedo: boolean): void {
    this.undoBtn.disabled = !canUndo;
    this.redoBtn.disabled = !canRedo;
  }

  /** Fill the webcam dropdown. `selected` is the deviceId in use ('' = default). */
  setCameras(cams: MediaDeviceInfo[], selected: string): void {
    this.camSel.innerHTML = '';
    const opt = (value: string, label: string) => {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = label;
      this.camSel.appendChild(o);
    };
    opt('', 'Default camera');
    cams.forEach((c, i) => opt(c.deviceId, c.label || `Camera ${i + 1}`));
    this.camSel.value = cams.some((c) => c.deviceId === selected) ? selected : '';
  }

  setCameraRunning(on: boolean): void {
    this.camBtn.textContent = on ? 'Camera off' : 'Camera on';
  }

  flash(msg: string): void {
    this.toast.textContent = msg;
    this.toast.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toast.classList.remove('show'), 1600);
  }

  toggleHelp(force?: boolean): void {
    this.help.classList.toggle('show', force);
  }
}
