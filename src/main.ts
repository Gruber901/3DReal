import './style.css';
import { History } from './history/history';
import { HandInput } from './input/hands';
import { MouseInput } from './input/mouse';
import { demoScene, exportJSON, loadLocal, pickJSONFile, saveLocal } from './persist';
import { Physics } from './physics/physics';
import { BlockStore, type BlockJSON } from './scene/blocks';
import { World } from './scene/world';
import { loadSettings, saveSettings } from './settings';
import type { Ctx } from './tools/context';
import { MODES } from './tools/modes';
import { ToolManager } from './tools/toolManager';
import { HandTracker } from './tracking/handTracker';
import { Hud, type HudAction } from './ui/hud';
import { HandOverlay, type OverlayHand } from './ui/overlay';
import { SolidHands, type SolidHandInput } from './physics/solidHand';
import { cursorDistance } from './tools/context';
import { Vector3 } from 'three';
import { RadialMenu } from './ui/radialMenu';

async function main(): Promise<void> {
  const app = document.getElementById('app')!;
  const settings = loadSettings();
  const world = new World(app);
  const store = new BlockStore();
  store.load(loadLocal() ?? demoScene());
  const physics = await Physics.create();

  let autosaveTimer = 0;
  const history = new History(
    () => JSON.stringify(store.toJSON()),
    (s) => {
      store.load(JSON.parse(s));
      physics.reset();
    },
  );
  const ctx: Ctx = { world, store, physics, history, settings, highlights: new Map() };

  const ui = document.createElement('div');
  ui.className = 'ui';
  app.appendChild(ui);

  const tracker = new HandTracker();
  const overlay = new HandOverlay(ui, tracker.video);
  const menu = new RadialMenu(ui);
  const tools = new ToolManager(ctx, menu);
  const solidHands = new SolidHands(physics, world.scene);
  const mouse = new MouseInput(world.renderer.domElement, world.rig);
  const hands = new HandInput(settings);

  const replaceScene = (blocks: BlockJSON[]) => {
    if (tools.busy) return;
    history.begin();
    store.load(blocks);
    physics.reset();
    history.commit();
  };

  const refreshCameras = async () => {
    const cams = await HandTracker.listCameras();
    hud.setCameras(cams, tracker.activeCamera?.deviceId ?? settings.cameraId);
  };

  const startCamera = async () => {
    try {
      await tracker.start((m) => hud.setStatus(m), settings.cameraId);
    } catch (e) {
      console.error(e);
      tracker.stop();
      const err = e as Error;
      const why =
        err.name === 'NotAllowedError'
          ? 'permission denied (allow the camera in the address bar)'
          : err.name === 'NotFoundError'
            ? 'no camera found'
            : err.name === 'NotReadableError'
              ? 'camera is in use by another app'
              : err.message || String(e);
      hud.setStatus(`Webcam unavailable: ${why}. Mouse still works.`);
    }
    hud.setCameraRunning(tracker.running);
    await refreshCameras(); // labels only appear after permission is granted
  };

  const switchCamera = async (deviceId: string) => {
    settings.cameraId = deviceId;
    saveSettings(settings);
    tracker.stop();
    await startCamera();
  };
  navigator.mediaDevices?.addEventListener?.('devicechange', () => void refreshCameras());

  const onAction = async (a: HudAction) => {
    switch (a) {
      case 'undo':
        if (!tools.busy && history.undo()) hud.flash('Undo');
        break;
      case 'redo':
        if (!tools.busy && history.redo()) hud.flash('Redo');
        break;
      case 'save':
        saveLocal(store);
        hud.flash('Saved to browser storage');
        break;
      case 'load': {
        const data = loadLocal();
        if (data) {
          replaceScene(data);
          hud.flash('Loaded');
        } else hud.flash('Nothing saved yet');
        break;
      }
      case 'export':
        exportJSON(store);
        break;
      case 'import':
        try {
          replaceScene(await pickJSONFile());
          hud.flash('Imported');
        } catch (e) {
          hud.flash(`Import failed: ${(e as Error).message}`);
        }
        break;
      case 'clear':
        replaceScene([]);
        hud.flash('Cleared (Ctrl+Z to undo)');
        break;
      case 'calibrate':
        if (hands.calibrate()) {
          saveSettings(settings);
          hud.flash('Depth calibrated: this hand distance is now neutral');
        } else hud.flash('Show your hand to the webcam, then calibrate');
        break;
      case 'camera':
        if (tracker.running) {
          tracker.stop();
          hud.setStatus('Webcam off');
          hud.setCameraRunning(false);
        } else await startCamera();
        break;
      case 'resetView':
        world.rig.reset();
        break;
      case 'help':
        hud.toggleHelp();
        break;
    }
  };

  const hud = new Hud(ui, settings, {
    onMode: (m) => {
      if (!tools.setMode(m)) hud.flash('Finish the current action first');
    },
    onAction: (a) => void onAction(a),
    onSettings: () => saveSettings(settings),
    onCamera: (id) => void switchCamera(id),
  });
  tools.onModeChange = (m) => hud.setMode(m);
  hud.setMode(tools.mode);
  history.onChange = () => {
    hud.setHistory(history.canUndo, history.canRedo);
    clearTimeout(autosaveTimer);
    autosaveTimer = window.setTimeout(() => saveLocal(store), 500);
  };
  hud.setHistory(false, false);
  window.addEventListener('beforeunload', () => saveLocal(store));

  // ---- keyboard
  window.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === 'z' && !e.shiftKey) void onAction('undo');
      else if (k === 'y' || (k === 'z' && e.shiftKey)) void onAction('redo');
      else if (k === 's') void onAction('save');
      else return;
      e.preventDefault();
      return;
    }
    const mode = MODES.find((m) => m.key === e.key);
    if (mode) hud.setMode(tools.setMode(mode.id) ? mode.id : tools.mode);
    else if (k === ' ') {
      e.preventDefault();
      if (menu.isOpen) menu.close();
      else {
        const s = mouse.pointer.screen();
        tools.openMenu(s.x, s.y, 'mouse');
      }
    } else if (k === 'escape') {
      menu.close();
      hud.toggleHelp(false);
    } else if (k === 'delete' || k === 'backspace') tools.deleteHovered();
    else if (k === 'p') tools.togglePhysicsHovered();
    else if (k === 'c') void onAction('calibrate');
    else if (k === 'f') void onAction('resetView');
    else if (k === 'h' || k === '?') hud.toggleHelp();
  });
  window.addEventListener('pointerdown', (e) => {
    if (menu.isOpen && menu.opener === 'mouse' && !(e.target as HTMLElement).closest('.radial')) menu.close();
  });

  // Dev-only handle for debugging from the console.
  if (import.meta.env.DEV) Object.assign(window, { sandbox: { store, tools, world, hands, physics, history, settings, tracker, menu, solidHands } });

  // ---- main loop
  let last = performance.now();
  const frameTimes: number[] = [];
  let lastStats = 0;
  let lastError = '';
  const frame = (now: number) => {
    // Always schedule the next frame first, so one bad frame can't freeze the app.
    requestAnimationFrame(frame);
    try {
      step(now);
    } catch (e) {
      const msg = String(e);
      if (msg !== lastError) console.error(e);
      lastError = msg;
    }
  };
  const step = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;

    mouse.update(world.camera);
    hands.update(tracker.frame, tracker.aspect, world.camera, now);
    tools.update(mouse.pointer, hands.dominant.pointer, hands.off.pointer, now);
    const solidInput = (r: typeof hands.dominant): SolidHandInput => ({
      landmarks: r.pointer.visible ? r.landmarks : null,
      anchor: r.pointer.visible ? r.pointer.ray.at(cursorDistance(ctx, r.pointer), new Vector3()) : null,
      solid: tools.handSolid(r.pointer),
    });
    solidHands.update(tools.mode === 'solid', [solidInput(hands.dominant), solidInput(hands.off)], world.camera, tracker.aspect, dt);
    physics.sync(store);
    physics.step(dt, store);
    world.syncBlocks(store, ctx.highlights);

    const oh: OverlayHand[] = [];
    for (const r of [hands.dominant, hands.off])
      if (r.landmarks && r.pointer.visible) oh.push({ landmarks: r.landmarks, role: r.pointer.source as 'dominant' | 'off', pinched: r.pointer.pressed });
    overlay.draw(oh, settings.reach, settings.showSkeleton);
    world.render();

    frameTimes.push(now);
    while (frameTimes.length && now - frameTimes[0] > 1000) frameTimes.shift();
    if (now - lastStats > 250) {
      lastStats = now;
      const age = tracker.running ? Math.max(0, now - tracker.frame.time) : 0;
      hud.setStats(
        `<b>${frameTimes.length}</b> fps · ` +
          (tracker.running
            ? `track <b>${tracker.trackFps}</b> fps · infer <b>${tracker.inferMs.toFixed(1)}</b> ms · age <b>${age.toFixed(0)}</b> ms`
            : 'tracking off') +
          ` · ${store.blocks.size} blocks`,
      );
      const desc = (label: string, r: typeof hands.dominant) =>
        r.pointer.visible
          ? `<span class="${r.pointer.pressed ? 'on' : ''}">${label}: ${r.pointer.pressed ? 'pinch' : r.rawPose}</span>`
          : `<span class="dim">${label}: –</span>`;
      const other = settings.dominant === 'Right' ? 'Left' : 'Right';
      hud.setHands(`${desc(`${other} hand`, hands.off)} ${desc(`${settings.dominant} hand`, hands.dominant)}`);
    }
  };
  requestAnimationFrame(frame);

  void startCamera();
}

main().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML('beforeend', `<pre class="fatal">Failed to start: ${String(e)}</pre>`);
});
