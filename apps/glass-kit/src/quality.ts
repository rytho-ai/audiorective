export interface QualityOptions {
  /** A picture that took longer than this many seconds counts as slow. */
  slow?: number;
  /** No further step down once `scale` is at or below this. */
  floor?: number;
  /** How often the full picture is tried again, each time after five smooth seconds: a busy start should not leave it coarse. */
  retries?: number;
}

/**
 * A coarser picture when the machine cannot keep up, and the way back. Keep one next to the renderer, give `step()` the seconds since the
 * last picture and multiply the pixel ratio by `scale`.
 */
export class Quality {
  /** 1 is the full picture; every step down is three quarters of the one before. */
  scale = 1;
  private late = 0;
  private smooth = 0;
  private left: number;
  private readonly slow: number;
  private readonly floor: number;

  constructor({ slow = 0.04, floor = 0.5, retries = 2 }: QualityOptions = {}) {
    this.slow = slow;
    this.floor = floor;
    this.left = retries;
  }

  /** True when `scale` has changed and the canvas needs its size again. A `dt` of 0, for a held picture, does not count. */
  step(dt: number): boolean {
    if (!(dt > 0)) return false;
    this.late = dt > this.slow ? this.late + 1 : Math.max(0, this.late - 0.25);
    this.smooth = dt < 0.025 ? this.smooth + dt : 0;
    if (this.late > 14 && this.scale > this.floor) {
      this.scale *= 0.75;
      this.late = 0;
      return true;
    }
    if (this.scale < 1 && this.smooth > 5 && this.left > 0) {
      this.scale = 1;
      this.left--;
      this.smooth = 0;
      this.late = 0; // what was counted at the floor belongs to the coarse picture
      return true;
    }
    return false;
  }
}
