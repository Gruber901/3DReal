# Gesture Sandbox

A 3D voxel sandbox you control with webcam hand gestures, with mouse and keyboard as a full alternative.
Built with TypeScript, Vite, Three.js, MediaPipe Hand Landmarker (GPU) and Rapier physics.

**Try it:** https://gruber901.github.io/3DReal/ (Chrome or Edge, allow the webcam)

```powershell
npm install
npm run dev     # then open http://localhost:5173 in Chrome or Edge and allow the webcam
npm test        # unit tests (grid math, filters, poses, undo)
```

## Modes
Like Blender, there are two modes, picked from the **top bar** (always open):
- **Object** mode works on the scene: **Move**, **Create** (**Cube** or **Wall**), **Delete**, **Select** (box select), and the **Physics** on/off switch.
- **Edit** mode works on one selected block: **Resize**, **Rotate**, **Recolor**, the **Wrecking ball** switch, and **← Object** to go back.

**Each hand has its own mode and tool**, and so does the mouse: your left hand can Move while your right hand Deletes or Creates,
or one hand can Rotate the selected block while the other keeps building. A top-bar button sets the tool of the hand that picked it,
and carries a badge for each hand using it (**L** / **R**, from the dominant-hand setting; **🖱** for the mouse, shown while no hand
is tracked or just after the mouse moved). Each hand's cursor takes its tool's color, with a tag showing the hand and tool.
Every pointer starts in Move on each load.

Enter Edit mode by double-pinching a block in Move (mouse: double-click it, or point at it and press `Tab`): that hand edits it.
There is one selected block: another hand joins by double-pinching it or picking an Edit tool, and double-pinching a different
block moves the selection there for everyone in Edit. Each hand in Edit has its own Edit tool. Picking an Object tool takes that
hand back out; **← Object** (or `Tab`) takes everyone out. The Edit buttons appear after the Object tools while a block is selected.
While you edit a physics block it's frozen in place; it falls again when nobody is editing it.
No tool can be switched while a block is being carried or resized.

To pick a top-bar button with a hand, point your index finger at it (other fingers curled) and hold for 0.8 s until it fills up, or pinch over it.
A hand that's pinching or carrying something never fills a button by accident.

**Select** draws a 3D box around a group of blocks and walls, then moves, scales, copies or deletes them all at once:
1. Pinch the ground and drag to outline the area (a white footprint, whole cells).
2. Pinch again (anywhere) and raise or lower your hand: the box's top follows, in whole cells. When you let go, every block and wall
   whose center is inside is selected (highlighted). That set stays the same until you draw a new box (**Clear** it first:
   while a box is up, a pinch only grabs its handles, and anywhere else just orbits the view).
3. **Arrows** on the box's faces (red x, green y, blue z) slide the box and everything in it along that axis; it lands on whole cells when you let go.
   **Pink corner dots** scale the whole group from the opposite corner, in whole cells (blocks grow and spread out; walls keep their thickness).
4. The bar shows **Delete all**, **Duplicate** (a copy one box-width to the right on screen; the box moves onto it) and **Clear** (`Esc`).

There is one box, shared by all hands: one hand can draw it while the other slides it. It stays when you switch tools, physics blocks
inside it are frozen while it exists, and undo/redo/load drop it. Moved or scaled groups may overlap other blocks. Each move, scale,
duplicate or delete is one undo step.

**Physics** switches the whole scene: on, every block (but walls) falls and can be thrown; new cubes have physics too.
Off, every block freezes and snaps onto the grid where it lies (wrecking balls stay physics). Each switch is one undo step.

The **left menu** (☰, works with point-and-hold too) has **Undo**, **Redo**, **Calibrate** depth and **Reset scene**, which goes back
to the original scene after asking (one undo step). The less-used mouse actions (save/load, import/export, clear, reset view,
camera, help) and the settings fold away behind **⚙** at the top right.
The tool's gesture description (top left) can be hidden with **Hide tips** (remembered across reloads).

## Hands
Either hand can do everything, and both hands can work at the same time, each with its own tool (for example, moving one block while deleting another).

A pinch (thumb + index) acts on whatever it's over: a block gets the tool's action, empty space changes the view.

| Gesture | Does |
|---|---|
| Point at the top bar | Hold your index fingertip on a button until it fills: picks that tool for this hand |
| Pinch on a block | This hand's tool's action. **Move** carries the block |
| Double-pinch a block (Move) | This hand enters Edit mode on that block. Two quick pinches (each under ~0.6 s, the second within ~0.7 s, close to the first); a quick pinch never moves the block, and the second may land on a neighbouring block |
| Edit → Resize | Pinch a **face** dot (yellow) to resize that side, a **corner** dot (pink) to stretch it on all three axes (the opposite side/corner stays put). Both hands in Resize, pinching: spread or squeeze to resize |
| Edit → Rotate | Three rings (red/green/blue) surround the block. Pinch one and drag around it: the other rings hide, the block turns about that axis to any angle (shown next to it), and clicks onto 90° orientations when within 5°. Grid blocks keep odd angles and still sit on grid cells |
| Edit → Recolor | Pick a color in the top bar (or pinch the block to paint it with the palette color) |
| Edit → Wrecking ball | Turns the block bright red and makes it a wrecking ball (tap again to turn it back; its color returns). It's always a physics block |
| Carry a wrecking ball | Swing it through things: grid blocks it hits come loose and fly off in the direction of the swing, physics blocks get shoved. Let go to throw it; it keeps smashing until it slows down. Walls stop it. One swing or throw is one undo step |
| Physics on, pinch a block (Move) | Grab it; let go to throw it with your hand's motion |
| Create → Wall, pinch the ground and drag | Draws a glass wall along the grid line, 4 cells tall. Walls stop thrown and carried blocks, never get physics, and can be moved, deleted, resized and rotated like blocks (their thickness stays fixed) |
| Select: pinch the ground and drag, then pinch and raise/lower | Draws the selection box: footprint first, then height |
| Select: pinch a box arrow / corner dot | Slide the group along that axis / scale it from the opposite corner |
| Pinch on empty space | Orbit the view by moving your hand; push toward the webcam to zoom in, pull back to zoom out |
| Both hands pinching empty space (any tools) | Move together to pan; spread apart to zoom in, squeeze together to zoom out |

- Near misses count: pinching just beside a block still acts on it. The cursor turns white whenever a pinch would hit a block.
- In Create → Cube, pinching the ground grid or a block's face builds there; pinching the sky or beyond the grid changes the view.
- Carrying a block: push your hand toward the webcam to send it deeper into the scene, pull back to bring it closer. Press **C** (or Calibrate in the left menu) with your hand at a comfortable distance.
- Pinch over any on-screen button to click it.

## Mouse and keys
The mouse has its own tool, separate from the hands'. Left-drag does its action on a block, or orbits on empty space.
Right-drag pans, the wheel zooms. Click a top-bar button to pick the mouse's tool.
Shift-drag moves a block vertically. Double-click a block (or `Tab` over it) to edit it; `Tab` again takes everyone back to Object mode.
`1`–`4` pick the mouse's tool (Object tools; `1`–`3` Edit tools while it's editing), `Esc` clears the selection box, `P` switches physics on/off, `Del` deletes,
`Ctrl+Z`/`Ctrl+Y` undo and redo, `Ctrl+S` saves, `F` resets the view, `H` shows help.

## Layout
- `src/tracking/` — webcam and MediaPipe (`handTracker.ts`), One-Euro filter, hand features and poses
- `src/input/` — mouse and hands both fill in one `Pointer` shape, which is how they stay equal
- `src/tools/` — `ToolManager` (per-pointer Object/Edit modes and tools, two-hand gestures), `interactions.ts` (grab, resize, rotate rings, wall drawing, two-hand resize, orbit, pan) and `boxSelect.ts` (box selection: footprint, height, move, scale, duplicate, delete)
- `src/scene/` — block store (blocks and walls), grid snapping, Three.js world, orbit camera
- `src/ui/` — HUD (with the ⚙ drawer), the top bar (`topBar.ts`), the left drawer (`sideDrawer.ts`), fingertip dwell (`dwell.ts`), confirm dialog, hand-skeleton overlay
- `src/physics/` — Rapier world: fixed voxels, dynamic bodies, kinematic bodies for held blocks, wall clamping and wrecking-ball smashing
