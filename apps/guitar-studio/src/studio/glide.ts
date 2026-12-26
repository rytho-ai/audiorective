/**
 * Joins one movement to the next without a jump. The hands and the body always follow a plan that gives their place at any second. When
 * the plan changes, they go on from where they are at the speed they have, and what lies between them and the new plan fades like a
 * damped spring. Once it has faded they are exactly on the plan.
 */
export class Glide {
  /** What is shown now. */
  readonly now: Float64Array;
  private readonly speed: Float64Array;
  private readonly off: Float64Array;
  private readonly rate: Float64Array;
  private started = false;

  constructor(readonly size: number) {
    this.now = new Float64Array(size);
    this.speed = new Float64Array(size);
    this.off = new Float64Array(size);
    this.rate = new Float64Array(size);
  }

  /** Puts everything on the plan at once. */
  jump(goal: ArrayLike<number>): void {
    this.now.set(goal);
    for (const v of [this.speed, this.off, this.rate]) v.fill(0);
    this.started = true;
  }

  /**
   * One picture later: the plan is at `goal`, and was at `before` one picture ago. `turned` says that it is a new plan. `pace(i, far)` is
   * how quickly number `i` comes to it, in 1/seconds (it is there after about five of these), `far` what is left of its way.
   */
  step(goal: ArrayLike<number>, before: ArrayLike<number>, dt: number, turned: boolean, pace: (i: number) => number): void {
    if (!this.started || !(dt > 0)) return this.jump(goal);
    const { now, speed, off, rate } = this;
    for (let i = 0; i < this.size; i++) {
      const moves = (goal[i]! - before[i]!) / dt;
      if (turned) {
        off[i] = now[i]! - before[i]!;
        rate[i] = speed[i]! - moves;
      }
      const w = pace(i),
        fall = Math.exp(-w * dt),
        push = rate[i]! + w * off[i]!;
      off[i] = (off[i]! + push * dt) * fall;
      rate[i] = (rate[i]! - w * push * dt) * fall;
      if (Math.abs(off[i]!) < 1e-6 && Math.abs(rate[i]!) < 1e-5) off[i] = rate[i] = 0;
      const next = goal[i]! + off[i]!;
      speed[i] = (next - now[i]!) / dt;
      now[i] = next;
    }
  }
}
