/**
 * Blender-style: Object mode works on the whole scene, Edit mode on the one selected block.
 * Every pointer (mouse, each hand) has its own mode: one hand can Move while the other Deletes,
 * or Rotate the selected block while the other keeps building.
 */
export type EditorMode = 'object' | 'edit';
export type ObjectTool = 'move' | 'create' | 'delete' | 'select';
export type EditTool = 'resize' | 'rotate' | 'recolor';
export type Tool = ObjectTool | EditTool;
export type CreateShape = 'cube' | 'wall';

export interface ToolInfo<T extends Tool = Tool> {
  id: T;
  label: string;
  icon: string;
  key: string;
  hint: string;
  /** Emissive highlight for hovered blocks with this tool. */
  highlight: number;
}

const PICK = 'Each hand picks its own tool: point its index finger at the top bar and hold until a button fills (or pinch it).';

export const OBJECT_TOOLS: ToolInfo<ObjectTool>[] = [
  {
    id: 'move',
    label: 'Move',
    icon: '✋',
    key: '1',
    highlight: 0x3a6fff,
    hint: `Pinch a block to carry it (with Physics on, let go to throw it). Double-pinch a block to edit it. Pinch empty space: orbit + zoom. ${PICK}`,
  },
  {
    id: 'create',
    label: 'Create',
    icon: '➕',
    key: '2',
    highlight: 0x2bd47a,
    hint: 'Cube: pinch the ground or a block face to spawn a block, keep holding to place it. Wall: pinch the ground and drag to draw a wall.',
  },
  {
    id: 'delete',
    label: 'Delete',
    icon: '🗑',
    key: '3',
    highlight: 0xff3030,
    hint: 'Pinch a block or wall to delete it. Pinch empty space: orbit + zoom.',
  },
  {
    id: 'select',
    label: 'Select',
    icon: '⬚',
    key: '4',
    highlight: 0x38e1ff,
    hint: 'Pinch the ground and drag to outline an area, then pinch again and raise/lower your hand to set the height: everything inside is selected. Arrows slide it along that axis, pink corner dots scale it (other pinches just move the view). Bar: Delete all, Duplicate, Clear (Esc) — clear it to draw a new box.',
  },
];

export const EDIT_TOOLS: ToolInfo<EditTool>[] = [
  {
    id: 'resize',
    label: 'Resize',
    icon: '⤡',
    key: '1',
    highlight: 0xffc233,
    hint: 'Pinch a face dot to resize that side, a corner dot to stretch it. Both hands on the block: spread/squeeze. "← Object" when done.',
  },
  {
    id: 'rotate',
    label: 'Rotate',
    icon: '⟳',
    key: '2',
    highlight: 0xb388ff,
    hint: 'Pinch a ring and drag around it to turn the block to any angle (it clicks onto 90° steps when close). "← Object" when done.',
  },
  {
    id: 'recolor',
    label: 'Recolor',
    icon: '🎨',
    key: '3',
    highlight: 0xff6bd5,
    hint: 'Pick a color in the top bar to paint the block. "← Object" when done.',
  },
];

export const CREATE_SHAPES: { id: CreateShape; label: string; icon: string }[] = [
  { id: 'cube', label: 'Cube', icon: '⬛' },
  { id: 'wall', label: 'Wall', icon: '▮' },
];

export const PALETTE =['#4f9dff', '#ff6b6b', '#ffd166', '#06d6a0', '#b388ff', '#ff9f1c', '#f4f4f4', '#3d4454'];

export const toolInfo = (t: Tool): ToolInfo =>
  (OBJECT_TOOLS as ToolInfo[]).concat(EDIT_TOOLS).find((x) => x.id === t)!;

/** One pointer's mode. Edit mode always works on `ToolManager.selected`, shared by all pointers. */
export interface PointerMode {
  objectTool: ObjectTool;
  createShape: CreateShape;
  editing: boolean;
  editTool: EditTool;
}

export const newPointerMode = (): PointerMode => ({ objectTool: 'move', createShape: 'cube', editing: false, editTool: 'resize' });

export const modeTool = (m: PointerMode): Tool => (m.editing ? m.editTool : m.objectTool);

export const isEditTool = (t: Tool): t is EditTool => EDIT_TOOLS.some((x) => x.id === t);
export const isObjectTool = (t: Tool): t is ObjectTool => OBJECT_TOOLS.some((x) => x.id === t);
