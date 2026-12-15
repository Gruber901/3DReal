import { HAND_CONNECTIONS, imageToNdc, type LM } from '../tracking/handFeatures';

export interface OverlayHand {
  landmarks: LM[];
  role: 'dominant' | 'off';
  pinched: boolean;
}

const COLORS = { dominant: '56,225,255', off: '255,165,61' };

/** Faint full-screen hand skeleton (aligned with the 3D cursors) + mirrored webcam preview. */
export class HandOverlay {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private pCanvas: HTMLCanvasElement;
  private pCtx: CanvasRenderingContext2D;
  readonly preview: HTMLDivElement;

  constructor(parent: HTMLElement, video: HTMLVideoElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'skeleton';
    parent.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;

    this.preview = document.createElement('div');
    this.preview.className = 'preview';
    video.className = 'preview-video';
    this.preview.appendChild(video);
    this.pCanvas = document.createElement('canvas');
    this.pCanvas.width = 240;
    this.pCanvas.height = 180;
    this.preview.appendChild(this.pCanvas);
    this.pCtx = this.pCanvas.getContext('2d')!;
    parent.appendChild(this.preview);

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio, 2);
      this.canvas.width = window.innerWidth * dpr;
      this.canvas.height = window.innerHeight * dpr;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);
  }

  draw(hands: OverlayHand[], reach: number, showSkeleton: boolean): void {
    const W = window.innerWidth;
    const H = window.innerHeight;
    this.ctx.clearRect(0, 0, W, H);
    this.pCtx.clearRect(0, 0, this.pCanvas.width, this.pCanvas.height);

    for (const h of hands) {
      const col = COLORS[h.role];
      if (showSkeleton) {
        const pts = h.landmarks.map((l) => {
          const n = imageToNdc(l.x, l.y, reach);
          return { x: ((n.x + 1) / 2) * W, y: ((1 - n.y) / 2) * H };
        });
        this.strokeHand(this.ctx, pts, `rgba(${col},0.28)`, 2, 3);
      }
      const pw = this.pCanvas.width;
      const ph = this.pCanvas.height;
      const pp = h.landmarks.map((l) => ({ x: (1 - l.x) * pw, y: l.y * ph }));
      this.strokeHand(this.pCtx, pp, `rgba(${col},${h.pinched ? 1 : 0.8})`, 1.5, 2);
    }
  }

  private strokeHand(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], color: string, width: number, dot: number): void {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      ctx.moveTo(pts[a].x, pts[a].y);
      ctx.lineTo(pts[b].x, pts[b].y);
    }
    ctx.stroke();
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, dot, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
