import { describe, expect, it } from 'vitest';
import { HAND_TAP, MOUSE_TAP, isDoubleTap, isTap } from './tap';

describe('isTap', () => {
  it('accepts a short, still press', () => {
    expect(isTap(MOUSE_TAP, 120, 2, 0)).toBe(true);
    expect(isTap(HAND_TAP, 450, 30, 0.1)).toBe(true);
  });

  it('rejects long or travelling presses', () => {
    expect(isTap(MOUSE_TAP, 400, 2, 0)).toBe(false);
    expect(isTap(MOUSE_TAP, 120, 10, 0)).toBe(false);
    expect(isTap(HAND_TAP, 700, 10, 0)).toBe(false);
    expect(isTap(HAND_TAP, 300, 60, 0)).toBe(false);
    expect(isTap(HAND_TAP, 300, 10, 0.4)).toBe(false);
  });

  it('gives hands slack the mouse does not get', () => {
    // A typical pinch: ~450 ms with the pinch point sliding ~25 px as the fingers close.
    expect(isTap(HAND_TAP, 450, 25, 0.05)).toBe(true);
    expect(isTap(MOUSE_TAP, 450, 25, 0)).toBe(false);
  });
});

describe('isDoubleTap', () => {
  const first = { id: 3, t: 1000, x: 400, y: 300 };

  it('matches the same block in time', () => {
    expect(isDoubleTap(MOUSE_TAP, first, 1300, 500, 500, 3)).toBe(true);
  });

  it('matches a nearby press even when picking lands on a neighbour block or nothing', () => {
    expect(isDoubleTap(HAND_TAP, first, 1500, 440, 330, 4)).toBe(true);
    expect(isDoubleTap(HAND_TAP, first, 1500, 440, 330, null)).toBe(true);
  });

  it('rejects late or far presses on other blocks', () => {
    expect(isDoubleTap(HAND_TAP, first, 1800, 400, 300, 3)).toBe(false);
    expect(isDoubleTap(HAND_TAP, first, 1500, 600, 300, 4)).toBe(false);
    expect(isDoubleTap(MOUSE_TAP, first, 1300, 430, 300, 4)).toBe(false);
  });
});
