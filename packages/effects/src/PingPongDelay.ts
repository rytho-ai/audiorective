import type { SchedulableParam } from "@audiorective/core";
import { Effect, type EffectOptions } from "./Effect";
import { delayArm } from "./internal/delay-arm";

export interface PingPongDelayOptions extends EffectOptions {
  /** Echo spacing in seconds; defaults to 0.25. */
  delayTime?: number;
  /** Recirculated linear level, 0..0.99; defaults to 0.2. */
  feedback?: number;
  /** Ceiling for delayTime, seconds, above 0 and at most 60. Default 1. */
  maxDelay?: number;
}

/**
 * `params.delayTime` and `params.feedback` writes smooth over 10 ms automatically.
 * Stereo cross-fed delay with alternating left/right echoes. Input is summed to mono and enters on the left line, then bounces to the right
 * and back through feedback. The delay line runs in an AudioWorklet, so every echo is exactly `delayTime` after the one before, to the sample;
 * a native `DelayNode` loop would add 128 samples on every pass. `ready` resolves when the worklet has loaded; until then the wet arm is muted.
 * A `delayTime` change glides the line (the repeats bend in pitch, they do not click). `latency` is 0.
 * Unlike `FeedbackDelay`, the channels are not kept apart and there is no `tone`. A `maxDelay` of 0 or less, above 60, or NaN throws.
 */
export class PingPongDelay extends Effect<{
  /** Seconds between repeats, 0..`maxDelay`; glides to a new value with a 15 ms time constant. */
  delayTime: SchedulableParam;
  /** Linear level of each repeat against the one before, 0..0.99; capped at 0.999 inside the loop, so a larger value still decays. */
  feedback: SchedulableParam;
}> {
  static override readonly type: string = "PingPongDelay";
  constructor(ctx: BaseAudioContext, opts: PingPongDelayOptions = {}) {
    let loaded!: Promise<void>;
    super(
      ctx,
      (h) => {
        const arm = delayArm(ctx, h, h.own, {
          name: "PingPongDelay",
          pingPong: true,
          delayTime: opts.delayTime ?? 0.25,
          feedback: opts.feedback ?? 0.2,
          tone: 20000,
          maxDelay: opts.maxDelay ?? 1,
        });
        loaded = arm.ready;
        const { delayTime, feedback } = arm.params;
        return { input: arm.input, output: arm.output, loading: true, params: { delayTime, feedback }, latency: 0 };
      },
      opts,
    );
    this.track(loaded);
  }
}
