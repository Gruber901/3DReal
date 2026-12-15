import { PerspectiveCamera, Vector3 } from 'three';

/** Orbit camera driven by both mouse and hands: orbit around a target, pan the target, zoom the radius. */
export class OrbitRig {
  target = new Vector3(0, 0.5, 0);
  radius = 16;
  /** Azimuth around Y. */
  theta = Math.PI * 0.22;
  /** Polar angle from +Y. */
  phi = Math.PI * 0.33;

  constructor(public camera: PerspectiveCamera) {
    this.apply();
  }

  orbit(dTheta: number, dPhi: number): void {
    this.theta += dTheta;
    this.phi = Math.min(1.53, Math.max(0.05, this.phi + dPhi));
    this.apply();
  }

  /** Pan by a screen delta in NDC units ("drag the world"). */
  pan(dxNdc: number, dyNdc: number): void {
    const h = this.radius * Math.tan((this.camera.fov * Math.PI) / 360);
    const right = new Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = new Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    this.target.addScaledVector(right, -dxNdc * h * this.camera.aspect);
    this.target.addScaledVector(up, -dyNdc * h);
    this.apply();
  }

  setRadius(r: number): void {
    this.radius = Math.min(150, Math.max(2, r));
    this.apply();
  }

  zoom(factor: number): void {
    this.setRadius(this.radius * factor);
  }

  reset(): void {
    this.target.set(0, 0.5, 0);
    this.radius = 16;
    this.theta = Math.PI * 0.22;
    this.phi = Math.PI * 0.33;
    this.apply();
  }

  apply(): void {
    const s = Math.sin(this.phi);
    this.camera.position.set(
      this.target.x + this.radius * s * Math.sin(this.theta),
      this.target.y + this.radius * Math.cos(this.phi),
      this.target.z + this.radius * s * Math.cos(this.theta),
    );
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }
}
