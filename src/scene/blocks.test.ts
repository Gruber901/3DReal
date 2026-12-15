import { describe, expect, it } from 'vitest';
import { BlockStore, isBlockList } from './blocks';

describe('block store', () => {
  const old = { id: 1, pos: [0.5, 0.5, 0.5], quat: [0, 0, 0, 1], size: [1, 1, 1], color: '#fff', dynamic: false };

  it('loads scenes saved before walls existed as plain blocks', () => {
    expect(isBlockList([old])).toBe(true);
    const s = new BlockStore();
    s.load([old as never]);
    expect(s.get(1)!.kind).toBe('block');
  });

  it('rejects unknown kinds', () => {
    expect(isBlockList([{ ...old, kind: 'sphere' }])).toBe(false);
  });

  it('never gives walls physics, and saves their kind', () => {
    const s = new BlockStore();
    const w = s.add({ kind: 'wall', pos: [0, 2, 0], size: [3, 4, 0.2], dynamic: true });
    expect(w.dynamic).toBe(false);
    s.update(w.id, { dynamic: true });
    expect(s.get(w.id)!.dynamic).toBe(false);
    expect(s.toJSON()[0].kind).toBe('wall');
  });

  it('keeps wrecking balls physics, and saves the flag only when set', () => {
    const s = new BlockStore();
    const b = s.add({ pos: [0, 0.5, 0] });
    s.update(b.id, { wreck: true });
    expect(s.get(b.id)!.dynamic).toBe(true);
    s.update(b.id, { dynamic: false });
    expect(s.get(b.id)!.dynamic).toBe(true);
    expect(s.toJSON()[0].wreck).toBe(true);
    s.update(b.id, { wreck: false });
    expect('wreck' in s.toJSON()[0]).toBe(false);
    expect(isBlockList([{ ...old, wreck: 'yes' }])).toBe(false);
  });

  it('never makes a wall a wrecking ball', () => {
    const s = new BlockStore();
    const w = s.add({ kind: 'wall', pos: [0, 2, 0], wreck: true });
    expect(w.wreck).toBe(false);
  });
});
