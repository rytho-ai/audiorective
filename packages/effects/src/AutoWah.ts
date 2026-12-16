import type { SchedulableParam } from "@audiorective/core";
import { Effect, type EffectOptions } from "./Effect";
import { SMOOTHING } from "./internal/smoothing";
import { loadWorklet } from "./internal/worklet-arm";
import { AUTO_WAH_WORKLET, AUTO_WAH_WORKLET_NAME } from "./worklets/auto-wah.worklet";

export interface AutoWahOptions extends EffectOptions {
  /** How far the input level opens the filter, 0..1; 0 leaves it at `baseFrequency`. At 0.5 a level of 0.1 opens it fully. Defaults to 0.5. */
  sensitivity?: number;
  /** Bottom of the sweep, Hz, 20..10000; defaults to 250. */
  baseFrequency?: number;
  /** Sweep range above `baseFrequency`, in octaves, 0..8; defaults to 3. */
  octaves?: number;
  /** Envelope attack time constant, seconds, 0.001..1; defaults to 0.01. */
  attack?: number;
  /** Envelope release time constant, seconds, 0.001..2; defaults to 0.3. */
  release?: number;
  /** Filter resonance, linear, 0.1..30; defaults to 5. */
  Q?: number;
  /** `"bandpass"` (default) is the classic wah vowel; `"lowpass"` sweeps a resonant low-pass. Fixed at construction. */
  type?: "bandpass" | "lowpass";
}

/**
 * An envelope-controlled filter. A worklet follows the input level with separate `attack` and `release` time constants (native nodes can only
 * follow at one speed both ways, so their release is as fast as their attack) and turns it into a frequency, `baseFrequency * 2^(octaves *
 * clamp(level * sensitivity * 20, 0, 1))`, that sweeps a native band-pass (or low-pass) filter. A pick opens the filter within the attack time and it
 * closes over the release time, whatever the playing does in between. `Q` is the filter's resonance, linear for both types.
 * `wet` blends the filtered signal with the dry one; the wet arm is quieter than the dry signal (a band-pass keeps a slice of the spectrum).
 * `ready` resolves when the worklet has loaded; until then the wet arm is muted. `latency` is 0.
 */
export class AutoWah extends Effect<{
  /** How far the input level opens the filter, 0..1. */
  sensitivity: SchedulableParam;
  /** Bottom of the sweep, Hz, 20..10000. */
  baseFrequency: SchedulableParam;
  /** Sweep range above `baseFrequency`, in octaves, 0..8. */
  octaves: SchedulableParam;
  /** Envelope attack time constant, seconds, 0.001..1: the follower covers 63% of an upward step in that time. */
  attack: SchedulableParam;
  /** Envelope release time constant, seconds, 0.001..2: the follower covers 63% of a downward step in that time. */
  release: SchedulableParam;
  /** Filter resonance, linear, 0.1..30, for both filter types (the effect converts for a low-pass `BiquadFilterNode`, which takes decibels). */
  Q: SchedulableParam;
}> {
  static override readonly type: string = "AutoWah";
  constructor(ctx: BaseAudioContext, opts: AutoWahOptions = {}) {
    const type = opts.type ?? "bandpass";
    if (type !== "bandpass" && type !== "lowpass") throw new Error(`AutoWah: type must be "bandpass" or "lowpass", got ${JSON.stringify(type)}.`);
    let loaded!: Promise<void>;
    super(
      ctx,
      ({ schedulableParam, param, own }) => {
        const gate = own(new GainNode(ctx));
        // The worklet's output is the cutoff in hertz; the filter's own value is 0 so the sum is that.
        const filter = own(new BiquadFilterNode(ctx, { type, frequency: 0, Q: 1 }));
        gate.connect(filter);
        const params = {
          sensitivity: schedulableParam({ default: opts.sensitivity ?? 0.5, min: 0, max: 1 }),
          baseFrequency: schedulableParam({ default: opts.baseFrequency ?? 250, min: 20, max: 10000 }),
          octaves: schedulableParam({ default: opts.octaves ?? 3, min: 0, max: 8 }),
          attack: schedulableParam({ default: opts.attack ?? 0.01, min: 0.001, max: 1 }),
          release: schedulableParam({ default: opts.release ?? 0.3, min: 0.001, max: 2 }),
        };
        // A low-pass biquad takes its Q in decibels, a band-pass one linear; the param is linear for both.
        const q = { default: opts.Q ?? 5, min: 0.1, max: 30, smoothing: SMOOTHING };
        const qParam =
          type === "lowpass"
            ? param({
                ...q,
                bind: { param: filter.Q, map: (v: number) => 20 * Math.log10(Math.max(v, 1e-3)), unmap: (db: number) => 10 ** (db / 20) },
              })
            : param({ ...q, bind: filter.Q });
        loaded = loadWorklet(ctx, own, {
          name: AUTO_WAH_WORKLET_NAME,
          source: AUTO_WAH_WORKLET,
          options: { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: "explicit" },
          params,
          connect: (node) => {
            gate.connect(node);
            node.connect(filter.frequency);
          },
        });
        return { input: gate, output: filter, loading: true, params: { ...params, Q: qParam }, latency: 0 };
      },
      opts,
    );
    this.track(loaded);
  }
}
