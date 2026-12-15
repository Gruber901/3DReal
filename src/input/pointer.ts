import { Ray, Raycaster, Vector2, type PerspectiveCamera } from 'three';
import type { Pose } from '../tracking/handFeatures';

export type PointerSource = 'mouse' | 'dominant' | 'off';

const raycaster = new Raycaster();

/**
 * The one input shape every tool reads. Mouse and hands both fill it in, which is what
 * keeps them interchangeable.
 */
export class Pointer {
  visible = false;
  /** Screen position in NDC (-1..1, y up). */
  ndc = new Vector2();
  /** Hands: index fingertip in NDC (used to point at the menu). The mouse: same as ndc. */
  tip = new Vector2();
  ray = new Ray();
  /** Hands have a depth estimate; the mouse doesn't. */
  hasDepth = false;
  /**
   * Relative reach into the scene: 1 = calibrated neutral distance, >1 = hand pushed toward
   * the webcam (reaching deeper), <1 = hand pulled back toward you.
   */
  depth = 1;
  pressed = false;
  justPressed = false;
  justReleased = false;
  shift = false;
  ctrl = false;
  /** Hands: thumb + index + middle pinch (camera) vs. thumb + index only (block actions). */
  twoFinger = false;
  /** Hands: thumb-middle distance / palm size; small means the middle finger is joining a pinch. */
  middleRatio = Infinity;
  /** Hands only: stable pose and whether it changed this frame. */
  pose: Pose = 'other';
  poseChanged = false;
  private wasPressed = false;

  constructor(readonly source: PointerSource) {}

  /** Call once per render frame after `pressed`/`ndc` are updated. */
  endUpdate(camera: PerspectiveCamera): void {
    this.justPressed = this.pressed && !this.wasPressed;
    this.justReleased = !this.pressed && this.wasPressed;
    this.wasPressed = this.pressed;
    raycaster.setFromCamera(this.ndc, camera);
    this.ray.copy(raycaster.ray);
  }

  /** Screen position in CSS pixels. */
  screen(): { x: number; y: number } {
    return { x: ((this.ndc.x + 1) / 2) * window.innerWidth, y: ((1 - this.ndc.y) / 2) * window.innerHeight };
  }

  /** Index fingertip in CSS pixels. */
  tipScreen(): { x: number; y: number } {
    return { x: ((this.tip.x + 1) / 2) * window.innerWidth, y: ((1 - this.tip.y) / 2) * window.innerHeight };
  }
}
