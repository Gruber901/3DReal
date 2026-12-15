# Gesture Sandbox

A 3D voxel sandbox you control with webcam hand gestures, with mouse and keyboard as a full alternative.
Built with TypeScript, Vite, Three.js, MediaPipe Hand Landmarker (GPU) and Rapier physics.

**Try it:** https://gruber901.github.io/3DReal/ (Chrome or Edge, allow the webcam)

```powershell
npm install
npm run dev     # then open http://localhost:5173 in Chrome or Edge and allow the webcam
npm test        # unit tests (grid math, filters, poses, undo)
```

## Hands
Either hand can do everything, and both hands can work at the same time (for example, moving two blocks at once).

A pinch (thumb + index) acts on whatever it's over: a block gets the block action, empty space changes the view.

| Gesture | Does |
|---|---|
| Pinch on a block | The current mode's action. In **Move** (the default) it depends on the grab point: **center** moves the block, a **face** dot resizes that side (the opposite side stays put), a **corner** dot follows your hand and stretches the block on all three axes (the opposite corner stays put) |
| Pinch on empty space | Orbit the view by moving your hand; push toward the webcam to zoom in, pull back to zoom out |
| Both hands pinching empty space | Move together to pan; spread apart to zoom in, squeeze together to zoom out |
| Both hands pinching the same block | Spread or squeeze to resize it |
| Fist (held) | Opens the menu: **Create**, **Delete**, **Physics** (plus **Move** when you're in another mode) in an arc above your hand. Hold your index fingertip on one for 0.8 s; it fills up and is selected. Another fist, or taking that hand out of view, closes it. **Physics** then offers **Toggle** (per-block physics) or **Solid hand** |
| Open hand, in Solid hand | Your hand is a solid 3D skeleton (about 2 blocks wide) that shoves blocks around. Entering Solid hand makes every block physics-enabled; one undo turns them back. Pinch a block to grab and throw it (the hand isn't solid while pinching) |

- Near misses count: pinching just beside a block still acts on it. The cursor turns white whenever a pinch would hit a block.
- In Create, pinching the ground grid or a block's face builds there; pinching the sky or beyond the grid changes the view.
- Carrying a block: push your hand toward the webcam to send it deeper into the scene, pull back to bring it closer. Press **C** (or click Calibrate depth) with your hand at a comfortable distance.
- In Move, a hovered block shows its grab points: center (blue), faces (yellow), corners (pink). The one a pinch would grab is drawn white. Small or distant blocks only offer the center.
- Pinch over any on-screen button to click it.

## Mouse and keys
Left-drag does the mode's action on a block, or orbits on empty space. Right-drag pans, the wheel zooms.
Drag a block's face or corner dot to resize or scale it, Shift-drag moves a block vertically.
`1`–`5` switch modes, `Space` opens the menu (click an option), `P` toggles physics, `Del` deletes,
`Ctrl+Z`/`Ctrl+Y` undo and redo, `Ctrl+S` saves, `F` resets the view, `H` shows help.

## Layout
- `src/tracking/` — webcam and MediaPipe (`handTracker.ts`), One-Euro filter, hand features and poses
- `src/input/` — mouse and hands both fill in one `Pointer` shape, which is how they stay equal
- `src/tools/` — `ToolManager` (modes, menu, two-hand gestures) and `interactions.ts` (grab, push/pull resize, two-hand resize, orbit, pan)
- `src/scene/` — block store, grid snapping, Three.js world, orbit camera
- `src/physics/` — Rapier world: fixed voxels, dynamic bodies, kinematic bodies for held blocks, and the solid hands (`solidHand.ts`)
