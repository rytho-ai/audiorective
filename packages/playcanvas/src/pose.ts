// Internal. The pose-writing rule of `@audiorective/threejs` (`pose.ts`), copied because packages must not depend on
// each other; keep the two equivalent.

/** Time constant in seconds a `bindPanner` glide uses unless `smoothing` says otherwise. */
export const PANNER_SMOOTHING = 0.02;

// A change smaller than this (metres, or a unit vector's component) is not written.
const EPSILON = 1e-6;
// A binding that has not synced for this long (seconds of context time) was not updated; its next write jumps to
// where the entity is now instead of gliding from where it was.
const STALE_AFTER = 0.25;

export function checkSmoothing(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`bindPanner smoothing must be a finite number of seconds, 0 or more; got ${value}.`);
  }
  return value;
}

/**
 * Writes a pose into a fixed list of AudioParams: nothing when it has not changed since the last write, a glide
 * (`setTargetAtTime`) for a change, and a jump for the first write, after `snap()`, with `smoothing` 0, while the
 * context is not running, and after `STALE_AFTER` seconds without a sync.
 */
export class PoseWriter {
  private last: number[] | null = null;
  private snapNext = true;
  private lastSync = -Infinity;

  constructor(
    private readonly context: BaseAudioContext,
    private readonly params: readonly AudioParam[],
  ) {}

  snap(): void {
    this.snapNext = true;
  }

  write(values: readonly number[], smoothing: number): void {
    const t = this.context.currentTime;
    if (t - this.lastSync > STALE_AFTER) this.snapNext = true;
    this.lastSync = t;
    const last = this.last;
    if (!this.snapNext && last !== null && values.every((v, i) => Math.abs(v - last[i]!) <= EPSILON)) return;
    const jump = this.snapNext || smoothing <= 0 || this.context.state !== "running";
    this.params.forEach((param, i) => {
      const v = values[i]!;
      if (jump) {
        param.cancelScheduledValues(t);
        param.value = v;
      } else {
        param.setTargetAtTime(v, t, smoothing);
      }
    });
    this.last = values.slice();
    this.snapNext = false;
  }
}
