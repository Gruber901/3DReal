import {
  AmbientLight,
  BoxGeometry,
  Color,
  ConeGeometry,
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
  Quaternion,
  Ray,
  Raycaster,
  Scene,
  ShadowMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import { WRECK_COLOR, type Block, type BlockStore } from './blocks';
import { HANDLE_SIGNS, handleKind, handleVisible, handleWorld, type HandleKind } from './handles';
import { OrbitRig } from './orbitRig';
import { boxAsBlock, boxCenter, boxSize, type SelBox } from './selBox';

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
const edgeWall = new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 });
const handleGeo = new SphereGeometry(1, 12, 8);
const ringGeo = new TorusGeometry(1, 0.03, 8, 72);
const RING_COLORS = [0xff4d5e, 0x4dff88, 0x4d8dff];
const AXES = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
const Z = new Vector3(0, 0, 1);
const HANDLE_COLORS: Record<HandleKind, number> = { center: 0x38e1ff, face: 0xffc233, corner: 0xff5fa2 };
const arrowGeo = new ConeGeometry(0.55, 1.4, 18).translate(0, 0.7, 0);
const UP = new Vector3(0, 1, 0);
/** Box select: the selection's frame color, and the draft's (footprint waiting for its height). */
const SEL_COLOR = 0x38e1ff;
const SEL_DRAFT = 0xffffff;

interface SelVisual {
  fill: Mesh;
  edges: LineSegments;
  /** Indexed by handle: 1..6 face arrows, 7..14 corner dots (0 unused). */
  handles: Mesh[];
}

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
  /** Tag next to each hand cursor: which hand, and its tool's icon. */
  private cursorTags: Record<'dominant' | 'off', HTMLDivElement>;
  private handleSets = new Map<string, Mesh[]>();
  private rings: Mesh[];
  private angleLabel: HTMLDivElement;
  private sel: SelVisual | null = null;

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
    const tag = (role: string) => {
      const el = document.createElement('div');
      el.className = `cursor-tag ${role}`;
      container.appendChild(el);
      return el;
    };
    this.cursorTags = { dominant: tag('dominant'), off: tag('off') };

    this.rings = RING_COLORS.map((c) => {
      const m = new Mesh(ringGeo, new MeshBasicMaterial({ color: c, transparent: true, opacity: 0.8, depthTest: false }));
      m.renderOrder = 9;
      m.visible = false;
      this.scene.add(m);
      return m;
    });

    this.angleLabel = document.createElement('div');
    this.angleLabel.className = 'angle-readout';
    container.appendChild(this.angleLabel);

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
      if (mesh && mesh.userData.kind !== b.kind) {
        // Same id, different kind (a scene was loaded over this one): rebuild.
        this.scene.remove(mesh);
        (mesh.material as MeshStandardMaterial).dispose();
        mesh = undefined;
      }
      if (!mesh) {
        const wall = b.kind === 'wall';
        mesh = new Mesh(
          boxGeo,
          wall
            ? new MeshStandardMaterial({ roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.32, depthWrite: false })
            : new MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 }),
        );
        mesh.castShadow = !wall;
        mesh.receiveShadow = true;
        mesh.userData.id = b.id;
        mesh.userData.kind = b.kind;
        mesh.add(new LineSegments(edgeGeo, wall ? edgeWall : edgeStatic));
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
    // Wrecking balls are drawn bright red (their own color is kept for when the flag is turned off).
    mat.color.set(b.wreck ? WRECK_COLOR : b.color);
    mat.emissive.setHex(highlight ?? (b.wreck ? 0x7a0000 : 0x000000));
    mat.emissiveIntensity = highlight !== undefined ? 0.45 : b.wreck ? 0.6 : 0;
    if (b.kind === 'wall') {
      mat.opacity = highlight !== undefined ? 0.45 : 0.32;
      return;
    }
    mat.metalness = b.dynamic ? 0.35 : 0.05;
    mat.roughness = b.dynamic ? 0.3 : 0.55;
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

  /**
   * Hand cursor, tinted with its tool's color and tagged with `tag` (hand + tool icon); turns
   * white and grows when it's over a block it would grab.
   */
  setCursor(role: 'dominant' | 'off', pos: Vector3 | null, pinched: boolean, hovering = false, tint?: number, tag = ''): void {
    const c = this.cursors[role];
    c.visible = !!pos;
    const t = this.cursorTags[role];
    t.style.display = pos && tag ? 'block' : 'none';
    if (!pos) return;
    if (tag) {
      const p = pos.clone().project(this.camera);
      t.style.left = `${((p.x + 1) / 2) * window.innerWidth}px`;
      t.style.top = `${((1 - p.y) / 2) * window.innerHeight}px`;
      if (t.dataset.tag !== tag) {
        // "R ✋": the hand's letter, then its tool's icon (drawn a bit larger).
        t.dataset.tag = tag;
        const [who, ...ico] = tag.split(' ');
        t.innerHTML = '';
        const w = document.createElement('b');
        w.textContent = who;
        const i = document.createElement('span');
        i.className = 'ico';
        i.textContent = ico.join(' ');
        t.append(w, i);
      }
    }
    c.position.copy(pos);
    const s = Math.max(0.08, pos.distanceTo(this.camera.position) * 0.012) * (pinched ? 0.7 : hovering ? 1.35 : 1);
    c.scale.setScalar(s);
    const m = c.material as MeshBasicMaterial;
    m.opacity = pinched ? 1 : hovering ? 0.95 : 0.6;
    m.color.setHex(hovering && !pinched ? 0xffffff : tint ?? (role === 'dominant' ? 0x38e1ff : 0xffa53d));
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

  /**
   * Box select: draw the selection box (null hides it). A `draft` (footprint waiting for its
   * height) is a plain white frame; a finished box also gets its handles when `handles` is set:
   * face arrows (move along that axis, colored by axis) and corner dots (scale), with the
   * handles in `active` drawn larger and white.
   */
  showSelBox(box: SelBox | null, draft: boolean, handles: boolean, active: Set<number>): void {
    if (!box) {
      if (this.sel) {
        this.sel.fill.visible = this.sel.edges.visible = false;
        this.sel.handles.forEach((m) => (m.visible = false));
      }
      return;
    }
    const v = this.selVisual();
    const c = boxCenter(box);
    const size = boxSize(box);
    for (const o of [v.fill, v.edges]) {
      o.visible = true;
      o.position.set(...c);
      o.scale.set(size[0] + 0.04, size[1] + 0.04, size[2] + 0.04);
    }
    (v.edges.material as LineBasicMaterial).color.setHex(draft ? SEL_DRAFT : SEL_COLOR);
    (v.fill.material as MeshBasicMaterial).opacity = draft ? 0.05 : 0.08;
    const b = boxAsBlock(box);
    const cam = this.camera.position;
    for (let i = 1; i < HANDLE_SIGNS.length; i++) {
      const m = v.handles[i];
      m.visible = handles && !draft && handleVisible(b, i, cam);
      if (!m.visible) continue;
      handleWorld(b, i, m.position);
      const on = active.has(i);
      const k = this.selHandleScale(m.position) * (on ? 1.45 : 1);
      const mat = m.material as MeshBasicMaterial;
      if (handleKind(i) === 'face') {
        const s = HANDLE_SIGNS[i];
        const dir = new Vector3(...s);
        m.quaternion.setFromUnitVectors(UP, dir);
        m.position.addScaledVector(dir, k * 0.6);
        m.scale.setScalar(k * 2);
        mat.color.setHex(on ? 0xffffff : RING_COLORS[s.findIndex((x) => x !== 0)]);
      } else {
        m.scale.setScalar(k * 0.75);
        mat.color.setHex(on ? 0xffffff : HANDLE_COLORS.corner);
      }
      mat.opacity = on ? 1 : 0.85;
    }
  }

  /** On-screen size unit of the box handles at `at` (they keep a steady size on screen). */
  private selHandleScale(at: Vector3): number {
    return Math.max(0.05, at.distanceTo(this.camera.position) * 0.011);
  }

  /**
   * Which handle of the selection box is under screen point `ndc`: the nearest visible one
   * within `radiusPx` of where it's drawn (a face arrow's middle, or a corner dot), else -1.
   */
  pickSelHandle(box: SelBox, ndc: { x: number; y: number }, radiusPx: number): number {
    const b = boxAsBlock(box);
    const cam = this.camera.position;
    const halfW = window.innerWidth / 2;
    const halfH = window.innerHeight / 2;
    let best = -1;
    let bestD = radiusPx;
    const p = new Vector3();
    for (let i = 1; i < HANDLE_SIGNS.length; i++) {
      if (!handleVisible(b, i, cam)) continue;
      handleWorld(b, i, p);
      // The arrow is drawn from 0.6k to 3.4k out of the face: aim at its middle.
      if (handleKind(i) === 'face') p.addScaledVector(new Vector3(...HANDLE_SIGNS[i]), this.selHandleScale(p) * 2);
      const s = p.clone().project(this.camera);
      if (s.z > 1) continue;
      // Arrows (move) win near-ties with corner dots (scale), so aiming at an arrow never scales.
      const d = Math.hypot((s.x - ndc.x) * halfW, (s.y - ndc.y) * halfH) - (handleKind(i) === 'face' ? 12 : 0);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  private selVisual(): SelVisual {
    if (this.sel) return this.sel;
    const fill = new Mesh(boxGeo, new MeshBasicMaterial({ color: SEL_COLOR, transparent: true, opacity: 0.08, depthWrite: false }));
    const edges = new LineSegments(edgeGeo, new LineBasicMaterial({ color: SEL_COLOR, transparent: true, opacity: 0.95, depthTest: false }));
    edges.renderOrder = 8;
    const handles = HANDLE_SIGNS.map((_, i) => {
      const m = new Mesh(i <= 6 ? arrowGeo : handleGeo, new MeshBasicMaterial({ transparent: true, depthTest: false }));
      m.renderOrder = 9;
      m.visible = false;
      this.scene.add(m);
      return m;
    });
    this.scene.add(fill, edges);
    this.sel = { fill, edges, handles };
    return this.sel;
  }

  /** Ring radius for a block: clears its corners a little. */
  private ringRadius(b: Block): number {
    return Math.hypot(b.size[0], b.size[1], b.size[2]) / 2 + 0.35;
  }

  /**
   * Edit → Rotate: show the three rotation rings around `b` (null hides them); `active` is drawn
   * bright. While `dragging`, only the active ring shows.
   */
  showRings(b: Block | null, active: number, dragging = false): void {
    this.rings.forEach((m, i) => {
      m.visible = !!b && (!dragging || i === active);
      if (!b) return;
      const q = new Quaternion(...b.quat);
      const axis = AXES[i].clone().applyQuaternion(q);
      m.position.set(b.pos[0], b.pos[1], b.pos[2]);
      m.quaternion.setFromUnitVectors(Z, axis);
      const r = this.ringRadius(b);
      m.scale.setScalar(r);
      const mat = m.material as MeshBasicMaterial;
      mat.opacity = i === active ? 1 : active >= 0 ? 0.35 : 0.8;
      mat.color.setHex(i === active ? 0xffffff : RING_COLORS[i]);
    });
  }

  /** Angle readout next to a block being rotated (null hides it). */
  showAngle(at: Vector3 | null, deg = 0, snapped = false): void {
    const el = this.angleLabel;
    if (!at) {
      el.style.display = 'none';
      return;
    }
    const p = at.clone().project(this.camera);
    el.style.display = 'block';
    el.style.left = `${((p.x + 1) / 2) * window.innerWidth}px`;
    el.style.top = `${((1 - p.y) / 2) * window.innerHeight}px`;
    el.textContent = `${deg}°`;
    el.classList.toggle('snapped', snapped);
  }

  /** Which of `b`'s rotation rings is within `slackPx` of screen point `ndc` (-1 = none). */
  pickRing(b: Block, ndc: { x: number; y: number }, slackPx: number): number {
    const halfW = window.innerWidth / 2;
    const halfH = window.innerHeight / 2;
    const q = new Quaternion(...b.quat);
    const c = new Vector3(b.pos[0], b.pos[1], b.pos[2]);
    const r = this.ringRadius(b);
    let best = -1;
    let bestD = slackPx;
    const u = new Vector3();
    const v = new Vector3();
    const p = new Vector3();
    for (let i = 0; i < 3; i++) {
      u.copy(AXES[(i + 1) % 3]).applyQuaternion(q);
      v.copy(AXES[(i + 2) % 3]).applyQuaternion(q);
      for (let k = 0; k < 64; k++) {
        const a = (k / 64) * Math.PI * 2;
        p.copy(c).addScaledVector(u, Math.cos(a) * r).addScaledVector(v, Math.sin(a) * r).project(this.camera);
        if (p.z > 1) continue;
        const d = Math.hypot((p.x - ndc.x) * halfW, (p.y - ndc.y) * halfH);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    }
    return best;
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
