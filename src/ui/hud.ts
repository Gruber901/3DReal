import type { Settings } from '../settings';
import { PALETTE } from '../tools/modes';
import type { ModeSummary } from '../tools/toolManager';

export type HudAction =
  | 'undo'
  | 'redo'
  | 'save'
  | 'load'
  | 'export'
  | 'import'
  | 'clear'
  | 'resetDefault'
  | 'calibrate'
  | 'camera'
  | 'resetView'
  | 'help';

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
  private swatches: HTMLButtonElement[] = [];
  private colorInput: HTMLInputElement;
  private camBtn!: HTMLButtonElement;
  private drawer: HTMLElement;
  private gear: HTMLButtonElement;
  private help: HTMLElement;
  private camSel: HTMLSelectElement;
  private toastTimer = 0;
  private modeHtml = '';

  constructor(
    root: HTMLElement,
    private settings: Settings,
    private handlers: {
      onAction: (a: HudAction) => void;
      onSettings: () => void;
      onCamera: (deviceId: string) => void;
    },
  ) {
    // --- top-left: mode + hint
    const top = h('div', 'panel top-left');
    const titleRow = h('div', 'title-row');
    titleRow.appendChild(h('div', 'title', 'Gesture Sandbox'));
    const hintBtn = h('button', 'hint-toggle');
    hintBtn.dataset.handClick = '';
    hintBtn.dataset.dwell = '';
    titleRow.appendChild(hintBtn);
    this.modeLabel = h('div', 'mode');
    this.hint = h('div', 'hint');
    this.status = h('div', 'status');
    top.append(titleRow, this.modeLabel, this.hint, this.status);
    root.appendChild(top);
    const showHint = (on: boolean) => {
      top.classList.toggle('no-hint', !on);
      hintBtn.innerHTML = `<span class="fill"></span>${on ? 'Hide tips' : 'Show tips'}`;
      hintBtn.title = on ? 'Hide the gesture description' : 'Show the gesture description';
    };
    showHint(settings.showHint);
    hintBtn.addEventListener('click', () => {
      settings.showHint = !settings.showHint;
      showHint(settings.showHint);
      handlers.onSettings();
    });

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
    root.appendChild(pal);

    // --- top-right: stats + hands always; the mouse-oriented actions + settings fold into a drawer
    const right = h('div', 'panel top-right');
    const head = h('div', 'right-head');
    const info = h('div', 'right-info');
    this.stats = h('div', 'stats');
    this.hands = h('div', 'hands');
    info.append(this.stats, this.hands);
    this.gear = h('button', 'gear', '⚙');
    this.gear.dataset.handClick = '';
    this.gear.title = 'More: save/load, import/export, camera, settings';
    this.gear.addEventListener('click', () => this.setDrawerOpen(!settings.rightDrawerOpen));
    head.append(info, this.gear);
    right.appendChild(head);
    this.drawer = h('div', 'drawer-body');

    const actions = h('div', 'actions');
    const btn = (label: string, a: HudAction, title = '') => {
      const b = h('button', 'act', label);
      b.dataset.handClick = '';
      b.title = title;
      b.addEventListener('click', () => handlers.onAction(a));
      actions.appendChild(b);
      return b;
    };
    btn('Save', 'save', 'Ctrl+S (browser storage)');
    btn('Load', 'load', 'Load from browser storage');
    btn('Export', 'export', 'Download scene as JSON');
    btn('Import', 'import', 'Load scene from a JSON file');
    btn('Clear', 'clear', 'Remove all blocks');
    btn('Reset view', 'resetView', 'F');
    this.camBtn = btn('Camera off', 'camera', 'Start/stop webcam tracking');
    btn('? Help', 'help', 'H');
    this.drawer.appendChild(actions);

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
    this.drawer.appendChild(set);
    right.appendChild(this.drawer);
    root.appendChild(right);
    this.setDrawerOpen(settings.rightDrawerOpen, false);

    this.toast = h('div', 'toast');
    root.appendChild(this.toast);

    this.help = h(
      'div',
      'help',
      `<h2>Controls</h2>
      <div class="cols"><div>
      <h3>Hands</h3>
      <ul>
        <li>Either hand does everything, and both hands can work at the same time. <b>Each hand has its own tool</b> (and the mouse its own): e.g. left Moves while right Deletes. Badges (L / R / 🖱) on the bar and the tag by each cursor show who uses what</li>
        <li><b>Top bar</b>: point your index finger (other fingers curled) at a button and hold until it fills up, or pinch over it: it sets the tool of that hand. <b>Object</b> mode tools: Move, Create (Cube / Wall), Delete, and the <b>Physics</b> on/off switch</li>
        <li><b>Left menu</b> (☰, same point-and-hold): Undo, Redo, Calibrate depth, Reset scene (back to the original scene, asks first)</li>
        <li><b>Pinch on a block</b>: the tool's action. <b>Move</b> carries it. The cursor turns white when a pinch would hit a block</li>
        <li><b>Double-pinch a block</b> (in Move): that hand enters <b>Edit</b> mode for that block (one selected block, shared; each hand in Edit has its own Edit tool; picking an Object tool takes that hand out). Resize: pinch a face dot (yellow) or corner dot (pink), or spread/squeeze with both hands (both in Resize). Rotate: pinch a ring and drag around it, to any angle (it clicks onto 90° when close). Recolor: pick a color in the bar. <b>Wrecking ball</b>: the block turns red and smashes what it hits while moving fast. <b>← Object</b> takes everyone back</li>
        <li><b>Select</b>: pinch the ground and drag an area, then pinch again and raise/lower your hand to set the height: everything inside is selected. Face <b>arrows</b> slide the group, <b>pink corner dots</b> scale it; other pinches only move the view. Bar: Delete all, Duplicate, Clear (clear it to draw a new box)</li>
        <li><b>Walls</b>: Create → Wall, then pinch the ground and drag. Walls are glass barriers that stop thrown and carried blocks, and never get physics</li>
        <li><b>Pinch on empty space</b>: move to orbit the view, push toward the webcam to zoom in, pull back to zoom out</li>
        <li>Carrying a block: push your hand toward the webcam to send it deeper, pull back to bring it closer</li>
        <li><b>Both hands on empty space</b>: move together to pan, spread apart to zoom in, squeeze together to zoom out</li>
        <li><b>Physics on</b>: every block falls and can be thrown: pinch it in Move, let go to throw it. <b>Physics off</b>: blocks freeze onto the grid where they lie. Each switch is one undo step</li>
        <li><b>Wrecking balls</b> are always physics. Carry one and swing it through blocks: grid blocks it hits come loose and fly off; let go to throw it. Walls stop it</li>
        <li>Pinch over any on-screen button to click it</li>
      </ul></div><div>
      <h3>Mouse / keys</h3>
      <ul>
        <li>Left-drag: tool action on a block, orbit on empty space · Right-drag: pan · Wheel: zoom · Click a top-bar button to pick the mouse's own tool · ⚙ (top right): save/load, import/export, camera, settings</li>
        <li><kbd>Shift</kbd>-drag: move a block vertically · <b>Double-click</b> a block or <kbd>Tab</kbd> over it: Edit mode · <kbd>Tab</kbd> again: everyone back to Object</li>
        <li><kbd>1</kbd>–<kbd>4</kbd> the mouse's tool (Edit tools while it edits) · <kbd>Esc</kbd> clear the selection box · <kbd>P</kbd> physics on/off · <kbd>Del</kbd> delete</li>
        <li><kbd>Ctrl+Z</kbd>/<kbd>Ctrl+Y</kbd> undo/redo · <kbd>Ctrl+S</kbd> save · <kbd>C</kbd> calibrate depth · <kbd>F</kbd> reset view</li>
      </ul></div></div>
      <p class="dim">Click anywhere or press H to close.</p>`,
    );
    this.help.addEventListener('click', () => this.toggleHelp(false));
    root.appendChild(this.help);

    this.setColor(settings.color, false);
  }

  /** Mode line: each shown pointer's badge and tool; `hint` describes the last one picked. */
  setModes(items: ModeSummary[], hint: string): void {
    const html = items
      .map((m) => `<span class="who ${m.source}">${m.name}</span> <span class="ico">${m.icon}</span> ${m.edit ? 'Edit · ' : ''}${m.label}`)
      .join('<span class="sep"></span>');
    if (html !== this.modeHtml) {
      this.modeHtml = html;
      this.modeLabel.innerHTML = html;
    }
    if (this.hint.textContent !== hint) this.hint.textContent = hint;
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

  setDrawerOpen(open: boolean, save = true): void {
    this.settings.rightDrawerOpen = open;
    this.drawer.classList.toggle('open', open);
    this.gear.classList.toggle('active', open);
    if (save) this.handlers.onSettings();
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
