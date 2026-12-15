import {
  AmbientLight,
  BoxGeometry,
  Color,
  DirectionalLight,
  EdgesGeometry,
  Fog,
  GridHelper,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Ray,
  Raycaster,
  Scene,
  ShadowMaterial,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import type { Block, BlockStore } from './blocks';
import { HANDLE_SIGNS, handleKind, handleVisible, handleWorld, type HandleKind } from './handles';
import { OrbitRig } from './orbitRig';

export interface PickHit {
  id: number;
  point: Vector3;
  normal: Vector3;
  distance: number;
}

const boxGeo = new BoxGeometry(1, 1, 1);
const edgeGeo = new EdgesGeometry(boxGeo);
const edgeStatic = new LineBasicMaterial({ color: 0x0b1020, transparent: true, opacity: 0.35 });
const edgeDynamic = new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
const handleGeo = new SphereGeometry(1, 12, 8);
const HANDLE_COLORS: Record<HandleKind, number> = { center: 0x38e1ff, face: 0xffc233, corner: 0xff5fa2 };

export class World {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly rig: OrbitRig;
  private meshes = new Map<number, Mesh>();
  private raycaster = new Raycaster();
  private groundPlane = new Plane(new Vector3(0, 1, 0), 0);
  readonly ghost: Mesh;
  readonly cursors: Record<'dominant' | 'off', Mesh>;
  private handleSets = new Map<string, Mesh[]>();

  constructor(container: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.camera = new PerspectiveCamera(55, 1, 0.1, 500);
    this.rig = new OrbitRig(this.camera);

    const bg = new Color(0x161b26);
    this.scene.background = bg;
    this.scene.fog = new Fog(bg, 60, 160);

    this.scene.add(new HemisphereLight(0xcfe3ff, 0x30281e, 0.9));
    this.scene.add(new AmbientLight(0xffffff, 0.15));
    const sun = new DirectionalLight(0xffffff, 1.6);
    sun.position.set(12, 24, 9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -30;
    sc.right = sc.top = 30;
    sc.far = 80;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    const ground = new Mesh(new PlaneGeometry(400, 400), new ShadowMaterial({ opacity: 0.28 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
    const grid = new GridHelper(60, 60, 0x5a6a88, 0x2c3548);
    grid.position.y = 0.001;
    this.scene.add(grid);

    this.ghost = new Mesh(
      boxGeo,
      new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, depthWrite: false }),
    );
    this.ghost.add(new LineSegments(edgeGeo, new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 })));
    this.ghost.visible = false;
    this.scene.add(this.ghost);

    const cursor = (color: number) => {
      const m = new Mesh(new SphereGeometry(1, 20, 14), new MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthTest: false }));
      m.renderOrder = 10;
      m.visible = false;
      this.scene.add(m);
      return m;
    };
    this.cursors = { dominant: cursor(0x38e1ff), off: cursor(0xffa53d) };

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Mirror the block store into meshes. Cheap enough to run every frame. */
  syncBlocks(store: BlockStore, highlights: Map<number, number>): void {
    for (const [id, mesh] of this.meshes) {
      if (!store.blocks.has(id)) {
        this.scene.remove(mesh);
        (mesh.material as MeshStandardMaterial).dispose();
        this.meshes.delete(id);
      }
    }
    for (const b of store.blocks.values()) {
      let mesh = this.meshes.get(b.id);
      if (!mesh) {
        mesh = new Mesh(boxGeo, new MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 }));
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.userData.id = b.id;
        mesh.add(new LineSegments(edgeGeo, edgeStatic));
        this.scene.add(mesh);
        this.meshes.set(b.id, mesh);
      }
      this.applyBlock(mesh, b, highlights.get(b.id));
    }
  }

  private applyBlock(mesh: Mesh, b: Block, highlight: number | undefined): void {
    mesh.position.set(b.pos[0], b.pos[1], b.pos[2]);
    mesh.quaternion.set(b.quat[0], b.quat[1], b.quat[2], b.quat[3]);
    mesh.scale.set(b.size[0], b.size[1], b.size[2]);
    const mat = mesh.material as MeshStandardMaterial;
    mat.color.set(b.color);
    mat.metalness = b.dynamic ? 0.35 : 0.05;
    mat.roughness = b.dynamic ? 0.3 : 0.55;
    mat.emissive.setHex(highlight ?? 0x000000);
    mat.emissiveIntensity = highlight !== undefined ? 0.45 : 0;
    (mesh.children[0] as LineSegments).material = b.dynamic ? edgeDynamic : edgeStatic;
  }

  pick(ray: Ray, excludeId?: number): PickHit | null {
    this.raycaster.ray.copy(ray);
    const objs = [...this.meshes.values()].filter((m) => m.userData.id !== excludeId);
    const hit = this.raycaster.intersectObjects(objs, false)[0];
    if (!hit || !hit.face) return null;
    return {
      id: hit.object.userData.id as number,
      point: hit.point.clone(),
      normal: hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize(),
      distance: hit.distance,
    };
  }

  /**
   * Forgiving pick for hands: an exact ray hit if there is one, otherwise the block whose
   * on-screen center is closest to the cursor within `slackPx` of its edge. Hand cursors
   * jitter a little, so requiring a pixel-perfect hit makes grabbing frustrating.
   */
  pickNear(ray: Ray, ndc: { x: number; y: number }, slackPx = 40): PickHit | null {
    const exact = this.pick(ray);
    if (exact) return exact;
    const halfH = window.innerHeight / 2;
    const halfW = window.innerWidth / 2;
    const tanHalf = Math.tan((this.camera.fov * Math.PI) / 360);
    let best: Mesh | null = null;
    let bestScore = Infinity;
    for (const mesh of this.meshes.values()) {
      const c = mesh.position.clone().project(this.camera);
      if (c.z > 1 || c.z < -1) continue; // behind the camera / clipped
      const d = Math.hypot((c.x - ndc.x) * halfW, (c.y - ndc.y) * halfH);
      const dist = mesh.position.distanceTo(this.camera.position);
      const s = mesh.scale;
      const radiusPx = ((Math.min(s.x, s.y, s.z) / 2) / (dist * tanHalf)) * halfH;
      const score = d - radiusPx;
      if (score < slackPx && score < bestScore) {
        bestScore = score;
        best = mesh;
      }
    }
    if (!best) return null;
    const point = best.position.clone();
    const toCam = ray.direction.clone().negate();
    const a = [Math.abs(toCam.x), Math.abs(toCam.y), Math.abs(toCam.z)];
    const axis = a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2;
    const normal = new Vector3().setComponent(axis, Math.sign(toCam.getComponent(axis)) || 1);
    return { id: best.userData.id as number, point, normal, distance: point.distanceTo(ray.origin) };
  }

  intersectGround(ray: Ray): Vector3 | null {
    return ray.intersectPlane(this.groundPlane, new Vector3());
  }

  showGhost(pos: Vector3 | null, quat?: [number, number, number, number], size?: [number, number, number]): void {
    this.ghost.visible = !!pos;
    if (!pos || !quat || !size) return;
    this.ghost.position.copy(pos);
    this.ghost.quaternion.set(...quat);
    this.ghost.scale.set(size[0] + 0.02, size[1] + 0.02, size[2] + 0.02);
  }

  /** Hand cursor; turns white and grows when it's over a block it would grab. */
  setCursor(role: 'dominant' | 'off', pos: Vector3 | null, pinched: boolean, hovering = false): void {
    const c = this.cursors[role];
    c.visible = !!pos;
    if (!pos) return;
    c.position.copy(pos);
    const s = Math.max(0.08, pos.distanceTo(this.camera.position) * 0.012) * (pinched ? 0.7 : hovering ? 1.35 : 1);
    c.scale.setScalar(s);
    const m = c.material as MeshBasicMaterial;
    m.opacity = pinched ? 1 : hovering ? 0.95 : 0.6;
    m.color.setHex(hovering && !pinched ? 0xffffff : role === 'dominant' ? 0x38e1ff : 0xffa53d);
  }

  /**
   * Show the grab points (center, faces, corners) of `b` for one pointer, with `active` (the
   * handle a pinch would grab, or the one being dragged) drawn larger and white.
   */
  showHandles(slot: string, b: Block | null, active: number): void {
    let set = this.handleSets.get(slot);
    if (!b) {
      set?.forEach((m) => (m.visible = false));
      return;
    }
    if (!set) {
      set = HANDLE_SIGNS.map(() => {
        const m = new Mesh(handleGeo, new MeshBasicMaterial({ transparent: true, depthTest: false }));
        m.renderOrder = 9;
        this.scene.add(m);
        return m;
      });
      this.handleSets.set(slot, set);
    }
    const cam = this.camera.position;
    set.forEach((m, i) => {
      handleWorld(b, i, m.position);
      m.visible = handleVisible(b, i, cam);
      const on = i === active;
      m.scale.setScalar(Math.max(0.04, m.position.distanceTo(cam) * 0.0075) * (on ? 1.9 : 1));
      const mat = m.material as MeshBasicMaterial;
      mat.color.setHex(on ? 0xffffff : HANDLE_COLORS[handleKind(i)]);
      mat.opacity = on ? 1 : 0.75;
    });
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
