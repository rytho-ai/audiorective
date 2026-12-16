import type { SchedulableParam } from "@audiorective/core";
import { Effect, type EffectOptions } from "./Effect";
import { delayArm } from "./internal/delay-arm";

export interface FeedbackDelayOptions extends EffectOptions {
  /** Time between repeats in seconds, 0..`maxDelay`; defaults to 0.3. */
  delayTime?: number;
  /** Recirculated linear level, 0..0.99; defaults to 0.35. */
  feedback?: number;
  /** Low-pass cutoff in the feedback loop, Hz, 20..20000; each repeat is darker than the last. 20000 is a plain wire. Defaults to 20000. */
  tone?: number;
  /** Ceiling for `delayTime`, seconds, above 0 and at most 60. Default 1. */
  maxDelay?: number;
}

/**
 * An echo whose repeats are exactly `delayTime` apart, to the sample, on every pass: the delay line runs in an AudioWorklet, because a native
 * `DelayNode` in a feedback loop adds a render quantum (128 samples) on every pass and the repeats drift. Stereo in, stereo out; each channel
 * has its own line. `ready` resolves when the worklet has loaded; until then the wet arm is muted.
 *
 * `delayTime` and `feedback` writes smooth over 10 ms and then glide in the line (a time change bends the repeats' pitch, it never clicks);
 * `tone` darkens what recirculates, so the first repeat stays bright and later ones roll off. `feedback` is capped below 1 inside the loop, so
 * a value of 1 or more still decays; near 1 the repeats last for minutes but never grow. `latency` is 0: the delay is the effect, and a
 * `delayTime` of 0 with no feedback is a plain wire. `wet` is the echo level against the dry signal.
 * A 5 Hz DC blocker sits in the loop, so a DC offset in the input cannot pile up. A `maxDelay` of 0 or less, above 60, or NaN throws; the line's length is fixed at construction.
 */
export class FeedbackDelay extends Effect<{
  /** Seconds between repeats, 0..`maxDelay`. Reads at a fractional position when the time is not a whole number of samples (cubic interpolation) and glides to a new value with a 15 ms time constant. */
  delayTime: SchedulableParam;
  /** Linear level of each repeat against the one before, 0..0.99. Inside the loop it is capped at 0.999, so a written 1 or 1.5 still decays. */
  feedback: SchedulableParam;
  /** Low-pass cutoff in the loop, Hz, 20..20000 (20000 is off). The first repeat stays bright and later ones roll off; the loop reads the filter's low-frequency delay earlier, so the spacing holds with it in. */
  tone: SchedulableParam;
}> {
  static override readonly type: string = "FeedbackDelay";
  constructor(ctx: BaseAudioContext, opts: FeedbackDelayOptions = {}) {
    let loaded!: Promise<void>;
    super(
      ctx,
      (h) => {
        const arm = delayArm(ctx, h, h.own, {
          name: "FeedbackDelay",
          pingPong: false,
          delayTime: opts.delayTime ?? 0.3,
          feedback: opts.feedback ?? 0.35,
          tone: opts.tone ?? 20000,
          maxDelay: opts.maxDelay ?? 1,
        });
        loaded = arm.ready;
        return { input: arm.input, output: arm.output, loading: true, params: arm.params, latency: 0 };
      },
      opts,
    );
    this.track(loaded);
  }
}
