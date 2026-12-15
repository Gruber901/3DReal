import type { Quat, Vec3 } from './grid';

let revCounter = 1;

/** 'block' = a voxel box; 'wall' = a thin glass barrier (never physics, local z is its thin axis). */
export type BlockKind = 'block' | 'wall';

/** How a wrecking ball looks (its own color comes back when the flag is turned off). */
export const WRECK_COLOR = '#ff2a2a';

export interface Block {
  id: number;
  kind: BlockKind;
  /** Center position (world units; 1 unit = 1 grid cell). */
  pos: Vec3;
  quat: Quat;
  /** Local box size in cells (integers for static blocks). */
  size: Vec3;
  color: string;
  /** Simulated by physics (true) or a fixed voxel (false). */
  dynamic: boolean;
  /** Wrecking ball: always physics, smashes what it hits while moving fast (never a wall). */
  wreck: boolean;
  /** Bumped whenever shape/type/placement changes, so physics knows to rebuild. */
  rev: number;
}

/** Saved form. `kind`/`wreck` are optional so older saved scenes still load. */
export type BlockJSON = Omit<Block, 'rev' | 'kind' | 'wreck'> & { kind?: BlockKind; wreck?: boolean };
export type BlockPatch = Partial<Omit<Block, 'id' | 'rev' | 'kind'>>;

export class BlockStore {
  readonly blocks = new Map<number, Block>();
  private nextId = 1;

  add(init: Partial<BlockJSON> & { pos: Vec3 }): Block {
    const id = init.id ?? this.nextId;
    this.nextId = Math.max(this.nextId, id + 1);
    const kind = init.kind ?? 'block';
    const wreck = kind !== 'wall' && !!init.wreck;
    const b: Block = {
      id,
      kind,
      pos: [...init.pos],
      quat: init.quat ? [...init.quat] : [0, 0, 0, 1],
      size: init.size ? [...init.size] : [1, 1, 1],
      color: init.color ?? '#4f9dff',
      dynamic: kind === 'wall' ? false : wreck || (init.dynamic ?? false),
      wreck,
      rev: revCounter++,
    };
    this.blocks.set(id, b);
    return b;
  }

  get(id: number): Block | undefined {
    return this.blocks.get(id);
  }

  remove(id: number): void {
    this.blocks.delete(id);
  }

  /** Change a block's shape, type or placement (bumps rev). */
  update(id: number, patch: BlockPatch): void {
    const b = this.blocks.get(id);
    if (!b) return;
    if (patch.pos) b.pos = [...patch.pos];
    if (patch.quat) b.quat = [...patch.quat];
    if (patch.size) b.size = [...patch.size];
    if (patch.color !== undefined) b.color = patch.color;
    if (patch.wreck !== undefined && b.kind !== 'wall') b.wreck = patch.wreck;
    // Walls are always fixed; wrecking balls are always physics.
    if (patch.dynamic !== undefined && b.kind !== 'wall') b.dynamic = patch.dynamic;
    if (b.wreck) b.dynamic = true;
    b.rev = revCounter++;
  }

  /** Move without bumping rev (for held blocks and physics read-back). */
  setPose(id: number, pos: Vec3, quat?: Quat): void {
    const b = this.blocks.get(id);
    if (!b) return;
    b.pos = [...pos];
    if (quat) b.quat = [...quat];
  }

  clear(): void {
    this.blocks.clear();
  }

  toJSON(): BlockJSON[] {
    const r = (n: number) => Math.round(n * 1e4) / 1e4;
    return [...this.blocks.values()].map((b) => ({
      id: b.id,
      kind: b.kind,
      pos: b.pos.map(r) as Vec3,
      quat: b.quat.map(r) as Quat,
      size: b.size.map(r) as Vec3,
      color: b.color,
      dynamic: b.dynamic,
      ...(b.wreck ? { wreck: true } : {}),
    }));
  }

  load(list: BlockJSON[]): void {
    this.blocks.clear();
    this.nextId = 1;
    for (const b of list) this.add(b);
  }
}

export function isBlockList(v: unknown): v is BlockJSON[] {
  const isNums = (a: unknown, n: number) => Array.isArray(a) && a.length === n && a.every((x) => typeof x === 'number' && Number.isFinite(x));
  return (
    Array.isArray(v) &&
    v.every(
      (b) =>
        b &&
        typeof b === 'object' &&
        typeof b.id === 'number' &&
        isNums(b.pos, 3) &&
        isNums(b.quat, 4) &&
        isNums(b.size, 3) &&
        typeof b.color === 'string' &&
        typeof b.dynamic === 'boolean' &&
        (b.kind === undefined || b.kind === 'block' || b.kind === 'wall') &&
        (b.wreck === undefined || typeof b.wreck === 'boolean'),
    )
  );
}
