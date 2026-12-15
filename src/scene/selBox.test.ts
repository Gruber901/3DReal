import { describe, expect, it } from 'vitest';
import { clampMove, containsCenter, cornerBox, duplicateOffset, footprintBox, scaleInBox, withHeight, type SelBox } from './selBox';

const box = (min: [number, number, number], max: [number, number, number]): SelBox => ({ min, max });

describe('footprintBox / withHeight', () => {
  it('covers the cells under both points, in any order', () => {
    expect(footprintBox({ x: 2.7, z: -0.2 }, { x: -1.1, z: 1.4 })).toEqual(box([-2, 0, -1], [3, 1, 2]));
  });
  it('is at least one cell', () => {
    expect(footprintBox({ x: 0.5, z: 0.5 }, { x: 0.6, z: 0.4 })).toEqual(box([0, 0, 0], [1, 1, 1]));
  });
  it('sets the height in whole cells, at least 1', () => {
    const b = box([0, 0, 0], [2, 1, 2]);
    expect(withHeight(b, 3.4).max[1]).toBe(3);
    expect(withHeight(b, -5).max[1]).toBe(1);
  });
});

describe('containsCenter', () => {
  const b = box([0, 0, 0], [2, 2, 2]);
  it('includes centers inside and on the boundary', () => {
    expect(containsCenter(b, [0.5, 0.5, 1.5])).toBe(true);
    expect(containsCenter(b, [2, 1, 1])).toBe(true); // a wall on the box edge
  });
  it('excludes centers outside', () => {
    expect(containsCenter(b, [2.5, 0.5, 0.5])).toBe(false);
  });
});

describe('clampMove', () => {
  it('rounds to whole cells and never goes below the ground', () => {
    expect(clampMove(box([0, 1, 0], [1, 2, 1]), 0, 2.4)).toBe(2);
    expect(clampMove(box([0, 1, 0], [1, 2, 1]), 1, -3)).toBe(-1);
  });
});

describe('cornerBox', () => {
  const b = box([0, 0, 0], [2, 2, 2]);
  it('moves the dragged corner, keeping the opposite one', () => {
    expect(cornerBox(b, [1, 1, 1], [4.2, 3.6, 2.9])).toEqual(box([0, 0, 0], [4, 4, 3]));
    expect(cornerBox(b, [-1, 1, -1], [-1.2, 2, 0.4])).toEqual(box([-1, 0, 0], [2, 2, 2]));
  });
  it('keeps at least one cell and stays above ground', () => {
    expect(cornerBox(b, [1, 1, 1], [-3, -3, -3])).toEqual(box([0, 0, 0], [1, 1, 1]));
    expect(cornerBox(box([0, 2, 0], [2, 4, 2]), [1, -1, 1], [2, -5, 2])).toEqual(box([0, 0, 0], [2, 4, 2]));
  });
});

describe('scaleInBox', () => {
  const from = box([0, 0, 0], [2, 2, 2]);
  const to = box([0, 0, 0], [4, 4, 4]);
  it('doubles blocks and their spacing', () => {
    const t = scaleInBox('block', { pos: [1.5, 0.5, 0.5], quat: [0, 0, 0, 1], size: [1, 1, 1] }, from, to);
    expect(t.size).toEqual([2, 2, 2]);
    expect(t.pos).toEqual([3, 1, 1]);
  });
  it('maps a rotated block along the world axes its own axes lie on', () => {
    const s = Math.SQRT1_2; // 90° about y: local x lies along world z
    const wide = box([0, 0, 0], [2, 2, 4]);
    const t = scaleInBox('block', { pos: [0.5, 0.5, 1], quat: [0, s, 0, s], size: [2, 1, 1] }, from, wide);
    expect(t.size).toEqual([4, 1, 1]);
  });
  it('keeps wall thickness', () => {
    const t = scaleInBox('wall', { pos: [1, 1, 0], quat: [0, 0, 0, 1], size: [2, 2, 0.2] }, from, to);
    expect(t.size).toEqual([4, 4, 0.2]);
  });
});

describe('duplicateOffset', () => {
  const b = box([0, 0, 0], [3, 2, 5]);
  it('steps one box-width along the axis closest to screen-right', () => {
    expect(duplicateOffset(b, { x: 0.9, z: 0.1 })).toEqual([3, 0, 0]);
    expect(duplicateOffset(b, { x: -0.9, z: 0.1 })).toEqual([-3, 0, 0]);
    expect(duplicateOffset(b, { x: 0.2, z: -0.95 })).toEqual([0, 0, -5]);
  });
});
