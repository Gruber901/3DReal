import { classifyPose, fingersExtended, indexReach, middlePinchRatio, pinchRatio, type LM, type Pose } from './handFeatures';

export interface PoseUpdate {
  /** Thumb + index touching (any pinch). */
  pinched: boolean;
  /** Middle finger is in the pinch too (thumb + index + middle). */
  twoFinger: boolean;
  raw: Pose;
  stable: Pose;
  /** True on the update where `stable` changed. */
  changed: boolean;
  ratio: number;
  /** Thumb-middle distance / palm size (small = middle finger is in or joining the pinch). */
  middleRatio: number;
}

/**
 * Stateful pose tracker: pinches use hysteresis (separate on/off thresholds) so they react
 * instantly without flicker; poses must be held for `holdMs` before they become stable.
 */
export class PoseTracker {
  pinched = false;
  middle = false;
  stable: Pose = 'other';
  private candidate: Pose = 'other';
  private since = 0;

  constructor(
    public holdMs = 300,
    public pinchOn = 0.3,
    public pinchOff = 0.45,
    /** The middle finger can't sit quite as tight as the index, so its thresholds are looser. */
    public middleOn = 0.4,
    public middleOff = 0.55,
  ) {}

  update(lm: LM[], aspect: number, tMs: number): PoseUpdate {
    return this.updateFrom(
      pinchRatio(lm, aspect),
      fingersExtended(lm, aspect),
      tMs,
      indexReach(lm, aspect),
      middlePinchRatio(lm, aspect),
    );
  }

  /** Same as update() but from precomputed features (used by tests). */
  updateFrom(ratio: number, extended: boolean[], tMs: number, reach = Infinity, middleRatio = Infinity): PoseUpdate {
    if (this.pinched) {
      if (ratio > this.pinchOff || reach < 0.75) this.pinched = false;
    } else if (ratio < this.pinchOn && reach > 0.9) {
      this.pinched = true;
    }
    if (this.middle) {
      if (middleRatio > this.middleOff) this.middle = false;
    } else if (middleRatio < this.middleOn) {
      this.middle = true;
    }
    const raw = classifyPose(extended, this.pinched);
    if (raw !== this.candidate) {
      this.candidate = raw;
      this.since = tMs;
    }
    let changed = false;
    if (this.candidate !== this.stable && tMs - this.since >= this.holdMs) {
      this.stable = this.candidate;
      changed = true;
    }
    return { pinched: this.pinched, twoFinger: this.pinched && this.middle, raw, stable: this.stable, changed, ratio, middleRatio };
  }

  reset(): void {
    this.pinched = false;
    this.middle = false;
    this.stable = 'other';
    this.candidate = 'other';
    this.since = 0;
  }
}
