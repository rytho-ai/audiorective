import type { AudioEngine } from "@audiorective/core";

export type EngineOrWrapper = AudioEngine | { core: AudioEngine };

export interface AnchorOptions {
  /** Time constant in seconds for gliding to each new pose, so movement does not click (settled within three of it). Defaults to 0.02 for a `PannerAnchor` and 0.01 for a `ListenerAnchor`. 0 writes poses instantly, which steps once per frame; use `snap()` for a single intended jump instead. A negative or non-finite value throws a `RangeError`. With the default `"HRTF"` panning model of `Spatial`, a moving source or a turning head stays slightly grainy whatever you write; with `"equalpower"` (no front/back cue) movement is clean. At a low frame rate, keep at least 0.02. */
  smoothing?: number;
}

export const PANNER_SMOOTHING = 0.02;
export const LISTENER_SMOOTHING = 0.01;

// A change smaller than this (metres, or a unit vector's component) is not written.
const EPSILON = 1e-6;
// An anchor that has not synced for this long (seconds of context time) was out of the scene or not rendered; its
// next write jumps to where it is now instead of gliding from where it was.
const STALE_AFTER = 0.25;

export function engineCore(engine: EngineOrWrapper): AudioEngine {
  return "core" in engine ? engine.core : engine;
}

export function checkSmoothing(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`Anchor smoothing must be a finite number of seconds, 0 or more; got ${value}.`);
  }
  return value;
}

/**
 * Writes a pose into a fixed list of AudioParams: nothing when it has not changed since the last write, a glide
 * (`setTargetAtTime`) for a change, and a jump for the first write, after `snap()`, with `smoothing` 0, or while the
 * context is not running (no audio is rendered then, so a glide would only lag behind the next start), and after
 * `STALE_AFTER` seconds without a sync.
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
