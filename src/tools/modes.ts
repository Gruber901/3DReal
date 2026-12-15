export type Mode = 'move' | 'create' | 'delete' | 'physics' | 'solid';

export interface ModeInfo {
  id: Mode;
  label: string;
  icon: string;
  key: string;
  hint: string;
  /** Emissive highlight for hovered blocks in this mode. */
  highlight: number;
}

export const MODES: ModeInfo[] = [
  {
    id: 'move',
    label: 'Move',
    icon: '✋',
    key: '1',
    highlight: 0x3a6fff,
    hint: 'Pinch a block: center = move it, face dot = resize, corner dot = stretch. Pinch empty space: orbit + zoom. Fist: menu.',
  },
  {
    id: 'create',
    label: 'Create',
    icon: '➕',
    key: '2',
    highlight: 0x2bd47a,
    hint: 'Pinch the ground or a block face to spawn a block, keep holding to place it. Fist: menu.',
  },
  {
    id: 'delete',
    label: 'Delete',
    icon: '🗑',
    key: '3',
    highlight: 0xff3030,
    hint: 'Pinch a block to delete it. Pinch empty space: orbit + zoom. Fist: menu.',
  },
  {
    id: 'physics',
    label: 'Physics',
    icon: '⚛',
    key: '4',
    highlight: 0xffe14a,
    hint: 'Pinch a block to toggle physics (off = snaps back to the grid). Fist: menu.',
  },
  {
    id: 'solid',
    label: 'Solid hand',
    icon: '🖐',
    key: '5',
    highlight: 0x38e1ff,
    hint: 'Your hands are solid: push blocks around (everything is physics now). Pinch a block to grab and throw it, pinch empty space to orbit. Fist: menu.',
  },
];

/** The Physics sub-menu: per-block toggle, or solid hands. */
export const PHYSICS_SUBMODES: ModeInfo[] = [
  { ...MODES.find((m) => m.id === 'physics')!, label: 'Toggle' },
  MODES.find((m) => m.id === 'solid')!,
];

/** What the fist menu always offers (Move is added when you're in another mode). */
export const MENU_MODES = MODES.filter((m) => m.id !== 'move' && m.id !== 'solid');

export const modeInfo = (m: Mode): ModeInfo => MODES.find((x) => x.id === m)!;
