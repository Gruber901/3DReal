/**
 * One-Euro filter (Casiez et al. 2012): adaptive low-pass that smooths jitter when the
 * signal is slow and lets fast motion through with little lag.
 */
const alpha = (cutoff: number, dt: number) => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
};

export class OneEuro {
  private x: number | null = null;
  private dx = 0;
  private lastT: number | null = null;

  constructor(
    public minCutoff = 1.0,
    public beta = 0.007,
    public dCutoff = 1.0,
  ) {}

  /** @param tSec timestamp in seconds */
  filter(value: number, tSec: number): number {
    if (this.x === null || this.lastT === null) {
      this.x = value;
      this.lastT = tSec;
      this.dx = 0;
      return value;
    }
    const dt = Math.max(1e-4, tSec - this.lastT);
    this.lastT = tSec;
    const rawDx = (value - this.x) / dt;
    this.dx += alpha(this.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }

  get value(): number | null {
    return this.x;
  }

  reset(): void {
    this.x = null;
    this.lastT = null;
    this.dx = 0;
  }
}
