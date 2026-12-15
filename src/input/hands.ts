import type { PerspectiveCamera } from 'three';
import type { Settings } from '../settings';
import { imageToNdc, palmSize, pinchPoint, type LM } from '../tracking/handFeatures';
import type { TrackedHand, TrackingFrame } from '../tracking/handTracker';
import { OneEuro } from '../tracking/oneEuro';
import { PoseTracker } from '../tracking/poses';
import { Pointer } from './pointer';

/** If a hand drops out for less than this, keep its last state (so brief tracking loss doesn't drop a held block). */
const GRACE_MS = 220;

class HandRole {
  readonly pointer: Pointer;
  // Pinch point filtered in "pixel-like" units (x1000) so standard One-Euro params apply.
  private fx = new OneEuro(1.2, 0.012);
  private fy = new OneEuro(1.2, 0.012);
  private fs = new OneEuro(0.6, 0.004);
  private tx = new OneEuro(1.2, 0.012);
  private ty = new OneEuro(1.2, 0.012);
  readonly poses = new PoseTracker(300);
  lastSeen = -Infinity;
  palm = 0;
  landmarks: LM[] | null = null;
  lastWrist: { x: number; y: number } | null = null;
  rawPose = '';

  constructor(source: 'dominant' | 'off') {
    this.pointer = new Pointer(source);
  }

  ingest(hand: TrackedHand, tMs: number, aspect: number, s: Settings): void {
    const lm = hand.landmarks;
    const t = tMs / 1000;
    const pp = pinchPoint(lm);
    const x = this.fx.filter(pp.x * 1000 * aspect, t) / 1000 / aspect;
    const y = this.fy.filter(pp.y * 1000, t) / 1000;
    const ndc = imageToNdc(x, y, s.reach);
    this.pointer.ndc.set(ndc.x, ndc.y);
    const tip = lm[8];
    const tn = imageToNdc(this.tx.filter(tip.x * 1000 * aspect, t) / 1000 / aspect, this.ty.filter(tip.y * 1000, t) / 1000, s.reach);
    this.pointer.tip.set(tn.x, tn.y);
    this.palm = this.fs.filter(palmSize(lm, aspect) * 1000, t) / 1000;
    // Bigger palm = hand closer to the webcam = reaching deeper into the scene.
    this.pointer.depth = Math.max(0.02, this.palm) / s.palmRef;
    this.pointer.hasDepth = true;
    this.pointer.visible = true;
    const pu = this.poses.update(lm, aspect, tMs);
    this.pointer.pressed = pu.pinched;
    this.pointer.twoFinger = pu.twoFinger;
    this.pointer.middleRatio = pu.middleRatio;
    this.pointer.pose = pu.stable;
    this.pointer.poseChanged = pu.changed;
    this.rawPose = pu.pinched ? 'pinch' : pu.raw;
    this.landmarks = lm;
    this.lastWrist = { x: lm[0].x, y: lm[0].y };
    this.lastSeen = tMs;
  }

  lost(tMs: number): void {
    if (tMs - this.lastSeen < GRACE_MS) return;
    if (!this.pointer.visible && !this.pointer.pressed) return;
    this.pointer.visible = false;
    this.pointer.pressed = false;
    this.pointer.twoFinger = false;
    this.pointer.pose = 'other';
    this.landmarks = null;
    this.lastWrist = null;
    this.fx.reset();
    this.fy.reset();
    this.fs.reset();
    this.tx.reset();
    this.ty.reset();
    this.poses.reset();
  }
}

/** Tracking frames → dominant/off-hand Pointers. */
export class HandInput {
  readonly dominant = new HandRole('dominant');
  readonly off = new HandRole('off');
  private lastSeq = -1;

  constructor(private settings: Settings) {}

  update(frame: TrackingFrame, aspect: number, camera: PerspectiveCamera, nowMs: number): void {
    for (const r of [this.dominant, this.off]) r.pointer.poseChanged = false;

    if (frame.seq !== this.lastSeq) {
      this.lastSeq = frame.seq;
      const assigned = this.assign(frame.hands);
      for (const role of [this.dominant, this.off]) {
        const h = role === this.dominant ? assigned.dominant : assigned.off;
        if (h) role.ingest(h, frame.time, aspect, this.settings);
        else role.lost(frame.time);
      }
    } else {
      // No new frame: still expire hands if the tracker stalls/stops.
      for (const role of [this.dominant, this.off]) if (nowMs - role.lastSeen > GRACE_MS) role.lost(nowMs);
    }

    this.dominant.pointer.endUpdate(camera);
    this.off.pointer.endUpdate(camera);
  }

  /**
   * Which detected hand is which. Continuity first: a hand keeps its role by matching it to
   * where each role's wrist was last frame (so hands can cross, e.g. to reach a menu slice).
   * Without history, use the classifier's label, and if both labels agree, screen side.
   */
  private assign(hands: TrackedHand[]): { dominant?: TrackedHand; off?: TrackedHand } {
    const s = this.settings;
    const dom = this.dominant;
    const off = this.off;
    const wrist = (h: TrackedHand) => h.landmarks[0];
    const d = (h: TrackedHand, r: HandRole) => (r.lastWrist ? Math.hypot(wrist(h).x - r.lastWrist.x, wrist(h).y - r.lastWrist.y) : Infinity);
    const isDom = (h: TrackedHand) => {
      let label = h.label;
      if (s.swapHandedness) label = label === 'Left' ? 'Right' : 'Left';
      return label === s.dominant;
    };

    if (hands.length >= 2) {
      const [a, b] = hands;
      if (dom.pointer.visible && off.pointer.visible) {
        return d(a, dom) + d(b, off) <= d(a, off) + d(b, dom) ? { dominant: a, off: b } : { dominant: b, off: a };
      }
      if (isDom(a) !== isDom(b)) return isDom(a) ? { dominant: a, off: b } : { dominant: b, off: a };
      // Raw image x: smaller x = user's right side after mirroring.
      const [right, left] = [...hands].sort((h1, h2) => wrist(h1).x - wrist(h2).x);
      return s.dominant === 'Right' ? { dominant: right, off: left } : { dominant: left, off: right };
    }
    if (hands.length === 1) {
      const h = hands[0];
      const near = 0.15;
      if (dom.pointer.visible && d(h, dom) < near && !(off.pointer.visible && d(h, off) < d(h, dom))) return { dominant: h };
      if (off.pointer.visible && d(h, off) < near) return { off: h };
      return isDom(h) ? { dominant: h } : { off: h };
    }
    return {};
  }

  /** Make the dominant hand's current distance the neutral depth. */
  calibrate(): boolean {
    const r = this.dominant.pointer.visible ? this.dominant : this.off.pointer.visible ? this.off : null;
    if (!r || r.palm <= 0) return false;
    this.settings.palmRef = r.palm;
    return true;
  }
}
