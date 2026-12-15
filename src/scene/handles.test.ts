import { PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import type { Block } from './blocks';
import { CENTER, HANDLE_SIGNS, handleKind, handleWorld, pickHandle } from './handles';

const block: Block = { id: 1, pos: [0, 1, 0], size: [2, 2, 2], quat: [0, 0, 0, 1], color: '#fff', dynamic: false, rev: 0 } as Block;
const cam = new PerspectiveCamera(50, 1, 0.1, 100);
cam.position.set(5, 5, 8); // three faces (+x, +y, +z) visible
cam.lookAt(0, 1, 0);
cam.updateMatrixWorld();
const vp = { w: 800, h: 800 };
const ndcOf = (i: number) => {
  const p = handleWorld(block, i).project(cam);
  return { x: p.x, y: p.y };
};

describe('block handles', () => {
  it('has a center, 6 faces and 8 corners', () => {
    expect(HANDLE_SIGNS.map((_, i) => handleKind(i)).filter((k) => k === 'face')).toHaveLength(6);
    expect(HANDLE_SIGNS.map((_, i) => handleKind(i)).filter((k) => k === 'corner')).toHaveLength(8);
  });

  it('picks the center, the front face, a corner, and falls back to center', () => {
    const front = HANDLE_SIGNS.findIndex((s) => s.join() === '0,0,1');
    const right = HANDLE_SIGNS.findIndex((s) => s.join() === '1,0,0');
    const corner = HANDLE_SIGNS.findIndex((s) => s.join() === '1,1,1');
    const back = HANDLE_SIGNS.findIndex((s) => s.join() === '0,0,-1');
    expect(pickHandle(block, cam, ndcOf(CENTER), vp)).toBe(CENTER);
    expect(pickHandle(block, cam, ndcOf(front), vp)).toBe(front);
    expect(pickHandle(block, cam, ndcOf(right), vp)).toBe(right);
    // Hidden faces can't be grabbed.
    expect(pickHandle(block, cam, ndcOf(back), vp)).not.toBe(back);
    expect(pickHandle(block, cam, ndcOf(corner), vp)).toBe(corner);
    // Somewhere on the block but away from every handle: move it.
    const c = ndcOf(CENTER), f = ndcOf(front), r = ndcOf(right);
    expect(pickHandle(block, cam, { x: (c.x * 2 + f.x + r.x) / 4, y: (c.y * 2 + f.y + r.y) / 4 - 0.06 }, vp)).toBe(CENTER);
  });

  it('a tiny block on screen only offers move', () => {
    const far = { ...block, size: [0.1, 0.1, 0.1] as [number, number, number] };
    const p = handleWorld(far, 7).project(cam);
    expect(pickHandle(far, cam, { x: p.x, y: p.y }, vp)).toBe(CENTER);
  });
});
