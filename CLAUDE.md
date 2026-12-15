# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Gesture Sandbox: a browser-only 3D voxel sandbox driven by webcam hand gestures (MediaPipe Hand Landmarker, GPU delegate), with mouse/keyboard as a full equal alternative. TypeScript + Vite + Three.js + Rapier (`@dimforge/rapier3d-compat`). No backend; scene and settings persist in `localStorage`. The README documents the full gesture/key map — keep it in sync when changing interactions (the in-app hints live in `src/tools/modes.ts`, the top bar in `src/ui/topBar.ts`, the left drawer in `src/ui/sideDrawer.ts`, and the HUD help in `src/ui/hud.ts`).

## Commands

```powershell
npm install            # postinstall copies MediaPipe wasm into public/mediapipe/wasm
npm run dev            # Vite on http://localhost:5173 (Chrome/Edge, needs webcam permission)
npm run typecheck      # tsc --noEmit (strict, noUnusedLocals/Parameters)
npm run build          # typecheck + vite build to dist/
npm test               # vitest run (node environment)
npx vitest run src/scene/grid.test.ts      # single test file
npx vitest run -t "snaps"                  # tests matching a name
```

`.claude/launch.json` defines the `sandbox` preview config (`npm run dev`, port 5173). In dev builds, `window.sandbox` exposes `store, tools, world, hands, physics, history, settings, tracker, bar, dweller, side, confirmDlg` for console debugging.

`public/mediapipe/` is generated (gitignored) by `scripts/copy-mediapipe.mjs`; the hand model `.task` file is fetched at runtime from Google's storage URL in `src/tracking/handTracker.ts`.

## Deployment

Live at https://gruber901.github.io/3DReal/ (repo `Gruber901/3DReal`). `.github/workflows/deploy.yml` runs tests and `npm run build -- --base=/3DReal/` on every push to `main`, then deploys `dist/` to Pages. Because the site lives under `/3DReal/`, any runtime asset URL must go through `import.meta.env.BASE_URL` (as the MediaPipe wasm path in `handTracker.ts` does), never a bare `/...` path.

Unit tests cover only pure logic (grid snapping, handles, One-Euro filter/poses, history, tap/double-tap limits in `tools/tap.ts`, box-select math in `scene/selBox.ts`). Anything touching Three.js rendering, the webcam, or Rapier must be verified in the running app.

## Architecture

**Frame loop (`src/main.ts`)** wires everything and runs one `requestAnimationFrame` step in a fixed order: mouse → hands → `ToolManager.update` → `physics.sync`/`physics.step` → `tools.applySmash(physics.smash())` → `world.syncBlocks` → overlay + render. Each step is wrapped in try/catch so one bad frame can't stop the loop. Hand detection is decoupled: `HandTracker` runs inference per new video frame (`requestVideoFrameCallback`) and the render loop just reads `tracker.frame`.

**Unified input via `Pointer` (`src/input/pointer.ts`)** — the key design rule. Mouse (`MouseInput`) and each hand (`HandInput.dominant` / `HandInput.off`) all fill the same `Pointer` (ndc, ray, pressed/justPressed/justReleased, depth, pose). Tools read only `Pointer`s, never raw mouse events or landmarks, which is what keeps mouse and hands interchangeable. Hand-specific signals (depth from palm size relative to calibrated `settings.palmRef`, `twoFinger`, stable `pose`) are optional fields the mouse leaves at defaults. Hand pointers are smoothed with One-Euro filters and have a short grace period on tracking loss so held blocks aren't dropped.

**Tools (`src/tools/`)**: `ToolManager` owns the Blender-style editor modes, **one per pointer** (`modes: Record<PointerSource, PointerMode>`, see `modes.ts`: object tool, create shape, `editing`, edit tool). `object` = scene tools, `edit` = tools for the one shared `selected` block (set exactly while some pointer is editing), entered per pointer by double-pinch/double-click/Tab; picking an Object tool takes that pointer out, "← Object"/Tab takes everyone out. Top-bar clicks carry the clicking pointer (`Dweller.clicker`, set by `Dweller.clickAs` for dwell and pinch clicks; null = mouse), and the bar shows L/R/🖱 badges for the `ToolManager.shown` pointers. It drives the always-open `TopBar` and feeds fingertips to the shared `Dweller` (`ui/dwell.ts`: point-and-hold fills any visible `[data-dwell]` button and clicks it, only for hands in the `point` pose that aren't busy; a visible `[data-dwell-modal]` restricts it to its own buttons), and per-pointer `Interaction`s (`interactions.ts`: `Grab`, `HandleDrag`, `RingDrag`, `WallDraw`, `OrbitDrag`, `TwoHandPan`, `TwoHandScale`, `Touch`, `Noop`). The selected block is held kinematic (frozen) every frame while anyone edits it. On `justPressed` it decides what the press targets (block + grab handle, or empty space → camera) and creates an Interaction that receives `update`/`end` until release. When both hands press, it tries a two-hand interaction first. Tool/mode changes (for any pointer) are refused while a block is held (`setTool`/`enterEdit`/`exitEdit` return false). `Ctx` (`context.ts`) is the shared bag passed to tools: `world, store, physics, history, settings, highlights`.

**Box select (`src/tools/boxSelect.ts`, math in `src/scene/selBox.ts`)**: `ToolManager.sel` is the one shared `BoxSelection` (cell-aligned `SelBox`, `draft` while the footprint waits for its height drag, `ids` captured once when the height is set and only re-captured by drawing a new box, which needs Clear first: with a box up, a Select press only grabs handles via `world.pickSelHandle`, else orbits). Interactions `BoxFootprint`, `BoxHeight`, `BoxMove` (face handles 1..6, smooth then snapped on release), `BoxScale` (corner handles 7..14, `scaleInBox` per member from a snapshot). Its dynamic members are `physics.hold`-frozen every frame while it exists; `clearBox()` releases them and must run before undo/redo/scene replacement (main.ts does).

**Data model (`src/scene/blocks.ts`)**: `BlockStore` is the single source of truth. Blocks have `kind` (`'block'` or `'wall'`), `pos/quat/size` (1 unit = 1 grid cell), `color`, `dynamic`. Walls are thin (`WALL_T`, local z), sit on grid lines (`snapWall`; use `snapKind`/`snapped` to snap either kind), are never dynamic, and stop carried blocks via `physics.clampMove`. `rev` is bumped by `store.update()` whenever shape/type/placement changes, which tells `Physics` to rebuild that body; `store.setPose()` moves without bumping `rev` (used for held blocks and physics read-back). Use the right one or physics will desync. Static blocks are snapped to the grid (`scene/grid.ts`): whole-cell sizes and cell-aligned positions, at any angle, soft-snapped onto the 24 axis-aligned orientations within `SOFT_SNAP_DEG`; `scene/handles.ts` defines center/face/corner grab points.

**Physics (`src/physics/physics.ts`)** mirrors the store into Rapier: static → fixed bodies, dynamic → dynamic bodies, held → kinematic bodies that follow the hand and push others. `physics.reset()` must be called after replacing the store contents (load/undo/import). Wrecking balls (`wreck` flag, always dynamic, drawn red): `physics.smash()` measures their velocity from pose changes and returns the static non-wall blocks they overlap while faster than `SMASH_SPEED`; `ToolManager.applySmash` makes those dynamic with the ball's velocity. A thrown wrecker's `Grab` defers its undo commit (`deferCommit`) and `ToolManager.flight` commits once it settles, so a throw is one undo step (`busy` meanwhile). The scene physics switch (`ToolManager.setScenePhysics`, top bar / P) makes every non-wall block dynamic, or freezes dynamic non-wreckers snapped where they lie; `physicsOn` also decides whether new cubes are dynamic, and `syncPhysicsFlag` (on every `history.onChange`) re-derives it after undo/load.

**Undo (`src/history/history.ts`)**: whole-scene JSON snapshots. Wrap any scene mutation in `history.begin()` … `history.commit()`; nested `begin` is ignored and no-op actions record nothing. `history.onChange` also triggers a debounced autosave. Undo/redo/scene replacement are blocked while `tools.busy`.

**Rendering/UI**: `scene/world.ts` (Three.js scene, picking via `PickHit`, `syncBlocks` with per-frame `ctx.highlights`), `scene/orbitRig.ts` (orbit camera; its `radius` also scales the hand cursor's 3D distance), `ui/` (DOM HUD with the ⚙ right drawer, `SideDrawer` on the left with Undo/Redo/Calibrate/Reset scene, `ConfirmDialog` for hand-answerable yes/no, 2D hand-skeleton overlay canvas). Pinching over `[data-hand-click]` buttons clicks them.

**Persistence**: `persist.ts` (scene key `gesture-sandbox/scene/v1`, JSON import/export validated by `isBlockList`) and `settings.ts` (`gesture-sandbox/settings/v1`, merged over `DEFAULT_SETTINGS` so new fields need a default).
