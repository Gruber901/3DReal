import { Color, InstancedMesh, Matrix4, MeshStandardMaterial, SphereGeometry, Vector3, type PerspectiveCamera, type Scene } from 'three';
import { HAND_CONNECTIONS, type LM } from '../tracking/handFeatures';
import type { KinematicSpheres, Physics } from './physics';

/** Palm width (index knuckle to pinky knuckle) in world units: "about 2 blocks wide". */
const PALM_WIDTH = 2;
/** Collider/visual sphere radius (world units). */
const RADIUS = 0.2;
/** Fastest the hand may move (units/s); faster tracking jumps are slowed to this so blocks don't rocket away. */
const MAX_SPEED = 14;
/** A jump bigger than this (tracking glitch, hand re-appearing) teleports without hitting anything. */
const TELEPORT_DIST = 4;
/** Extra points between landmarks along each bone, so fingers are solid rods, not beads. */
const PER_BONE = 2;
/** Palm fill: points between the wrist and each knuckle, and across the knuckles. */
const PALM_FILL: [number, number, number][] = [
  [0, 9, 0.5], [0, 13, 0.5], [0, 5, 0.5], [0, 17, 0.5], [5, 13, 0.5], [9, 17, 0.5], [0, 9, 0.25], [0, 13, 0.75],
];

/** Sample points (as landmark lerps) that make up one solid hand. */
const SAMPLES: [number, number, number][] = [
  ...Array.from({ length: 21 }, (_, i) => [i, i, 0] as [number, number, number]),
  ...HAND_CONNECTIONS.flatMap(([a, b]) => Array.from({ length: PER_BONE }, (_, k) => [a, b, (k + 1) / (PER_BONE + 1)] as [number, number, number])),
  ...PALM_FILL,
];

export interface SolidHandInput {
  landmarks: LM[] | null;
  /** World point the pinch point should sit at (the hand's 3D cursor). */
  anchor: Vector3 | null;
  /** Solid right now (not pinching / grabbing / pointing at the menu). */
  solid: boolean;
}

/** One hand as a cloud of kinematic spheres, posed from the tracked landmarks. */
class SolidHand {
  readonly spheres: KinematicSpheres;
  readonly mesh: InstancedMesh;
  private targets = SAMPLES.map(() => new Vector3());
  private current = SAMPLES.map(() => new Vector3());
  private placed = false;
  private m = new Matrix4();

  constructor(physics: Physics, scene: Scene, color: number) {
    this.spheres = physics.createSpheres(SAMPLES.length, RADIUS);
    this.mesh = new InstancedMesh(
      new SphereGeometry(RADIUS, 12, 8),
      new MeshStandardMaterial({ color: new Color(color), transparent: true, opacity: 0.55, roughness: 0.4 }),
      SAMPLES.length,
    );
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  update(input: SolidHandInput | null, camera: PerspectiveCamera, aspect: number, dt: number): void {
    if (!input || !input.landmarks || !input.anchor) {
      this.hide();
      return;
    }
    const lm = input.landmarks;
    // Image space -> camera space. Image x is mirrored (the preview is a mirror), and
    // MediaPipe z < 0 means toward the webcam, which we treat as deeper into the scene.
    const width = Math.hypot((lm[5].x - lm[17].x) * aspect, lm[5].y - lm[17].y, (lm[5].z - lm[17].z) * aspect);
    const k = PALM_WIDTH / Math.max(1e-3, width);
    const px = (lm[4].x + lm[8].x) / 2;
    const py = (lm[4].y + lm[8].y) / 2;
    const pz = (lm[4].z + lm[8].z) / 2;
    const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const fwd = camera.getWorldDirection(new Vector3());
    SAMPLES.forEach(([a, b, t], i) => {
      const x = lm[a].x + (lm[b].x - lm[a].x) * t;
      const y = lm[a].y + (lm[b].y - lm[a].y) * t;
      const z = lm[a].z + (lm[b].z - lm[a].z) * t;
      this.targets[i]
        .copy(input.anchor!)
        .addScaledVector(right, -(x - px) * aspect * k)
        .addScaledVector(up, -(y - py) * k)
        .addScaledVector(fwd, -(z - pz) * aspect * k);
    });

    // Move toward the targets, no faster than MAX_SPEED; big jumps teleport.
    const maxStep = MAX_SPEED * Math.max(dt, 1 / 240);
    let teleport = !this.placed;
    if (!teleport) {
      for (let i = 0; i < this.targets.length; i++) {
        if (this.current[i].distanceTo(this.targets[i]) > TELEPORT_DIST) {
          teleport = true;
          break;
        }
      }
    }
    for (let i = 0; i < this.targets.length; i++) {
      const c = this.current[i];
      if (teleport) c.copy(this.targets[i]);
      else {
        const d = this.targets[i].clone().sub(c);
        const len = d.length();
        c.addScaledVector(d, len > maxStep ? maxStep / len : 1);
      }
      this.spheres.move(i, c.x, c.y, c.z, teleport);
      this.m.makeTranslation(c.x, c.y, c.z);
      this.mesh.setMatrixAt(i, this.m);
    }
    this.placed = true;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.spheres.setEnabled(input.solid);
    const mat = this.mesh.material as MeshStandardMaterial;
    mat.opacity = input.solid ? 0.55 : 0.18;
    this.mesh.visible = true;
  }

  hide(): void {
    this.spheres.setEnabled(false);
    this.mesh.visible = false;
    this.placed = false;
  }
}

/** Both hands as solid, kinematic skeletons (Physics → Solid hand). */
export class SolidHands {
  private hands: [SolidHand, SolidHand];

  constructor(physics: Physics, scene: Scene) {
    this.hands = [new SolidHand(physics, scene, 0x38e1ff), new SolidHand(physics, scene, 0xff9f43)];
  }

  /** `inputs` = [dominant, off]; pass `active = false` outside Solid hand mode. */
  update(active: boolean, inputs: [SolidHandInput, SolidHandInput], camera: PerspectiveCamera, aspect: number, dt: number): void {
    this.hands.forEach((h, i) => (active ? h.update(inputs[i], camera, aspect, dt) : h.hide()));
  }

  /** For tests/debugging: world positions of a hand's spheres and whether it's solid. */
  debug(i: 0 | 1): { solid: boolean; first: { x: number; y: number; z: number } } {
    const h = this.hands[i];
    return { solid: h.spheres.isEnabled, first: h.spheres.position(0) };
  }
}
