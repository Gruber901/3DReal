import { describe, expect, it } from 'vitest';
import { classifyPose, imageToNdc } from './handFeatures';
import { OneEuro } from './oneEuro';
import { PoseTracker } from './poses';

describe('OneEuro', () => {
  it('smooths jitter on a still signal', () => {
    const f = new OneEuro(1, 0.007);
    let maxDev = 0;
    for (let i = 0; i < 120; i++) {
      const noisy = 100 + (i % 2 ? 2 : -2);
      const out = f.filter(noisy, i / 30);
      if (i > 30) maxDev = Math.max(maxDev, Math.abs(out - 100));
    }
    expect(maxDev).toBeLessThan(1);
  });

  it('follows fast motion with little lag', () => {
    const f = new OneEuro(1, 0.05);
    let out = 0;
    for (let i = 0; i < 30; i++) out = f.filter(i * 20, i / 30);
    expect(Math.abs(out - 29 * 20)).toBeLessThan(40);
  });
});

describe('poses', () => {
  it('classifies finger states', () => {
    expect(classifyPose([true, true, true, true], false)).toBe('open');
    expect(classifyPose([false, false, false, false], false)).toBe('fist');
    expect(classifyPose([true, false, false, false], false)).toBe('point');
    expect(classifyPose([true, true, false, false], false)).toBe('other');
    expect(classifyPose([true, true, true, true], true)).toBe('pinch');
  });

  it('pinch uses hysteresis', () => {
    const t = new PoseTracker();
    const open = [true, true, true, true];
    expect(t.updateFrom(0.8, open, 0).pinched).toBe(false);
    expect(t.updateFrom(0.25, open, 16).pinched).toBe(true);
    expect(t.updateFrom(0.4, open, 32).pinched).toBe(true); // between thresholds: stays pinched
    expect(t.updateFrom(0.5, open, 48).pinched).toBe(false);
  });

  it('tells 1-finger from 2-finger pinches', () => {
    const t = new PoseTracker();
    const open = [true, true, true, true];
    let u = t.updateFrom(0.15, open, 0, 1.2, 0.9);
    expect([u.pinched, u.twoFinger]).toEqual([true, false]);
    u = t.updateFrom(0.15, open, 16, 1.2, 0.3);
    expect([u.pinched, u.twoFinger]).toEqual([true, true]);
    u = t.updateFrom(0.15, open, 32, 1.2, 0.5); // between middle thresholds: stays 2-finger
    expect(u.twoFinger).toBe(true);
    u = t.updateFrom(0.8, open, 48, 1.2, 0.3); // index let go: no pinch at all
    expect([u.pinched, u.twoFinger]).toEqual([false, false]);
  });

  it('a curled index (fist) never counts as a pinch', () => {
    const t = new PoseTracker();
    const fist = [false, false, false, false];
    expect(t.updateFrom(0.15, fist, 0, 0.7).pinched).toBe(false);
    expect(t.updateFrom(0.15, fist, 16, 1.2).pinched).toBe(true);
    expect(t.updateFrom(0.15, fist, 32, 0.7).pinched).toBe(false);
  });

  it('a pose must be held before it becomes stable', () => {
    const t = new PoseTracker(300);
    const open = [true, true, true, true];
    const fist = [false, false, false, false];
    expect(t.updateFrom(1, open, 0).stable).toBe('other');
    expect(t.updateFrom(1, open, 200).stable).toBe('other');
    const u = t.updateFrom(1, open, 320);
    expect(u.stable).toBe('open');
    expect(u.changed).toBe(true);
    // A brief flicker to fist doesn't change the stable pose.
    expect(t.updateFrom(1, fist, 350).stable).toBe('open');
    expect(t.updateFrom(1, open, 400).changed).toBe(false);
  });
});

describe('imageToNdc', () => {
  it('mirrors x and flips y', () => {
    expect(imageToNdc(0.5, 0.5, 1)).toEqual({ x: 0, y: 0 });
    const p = imageToNdc(0.25, 0.25, 1);
    expect(p.x).toBeCloseTo(0.5);
    expect(p.y).toBeCloseTo(0.5);
    expect(imageToNdc(0, 1, 2)).toEqual({ x: 1, y: -1 });
  });
});
