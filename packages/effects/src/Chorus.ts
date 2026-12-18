import type { SchedulableParam } from "@audiorective/core";
import { Effect, type EffectOptions } from "./Effect";
import { SMOOTHING } from "./internal/smoothing";

export interface ChorusOptions extends EffectOptions {
  /** Sweep rate in Hz. Default 1.5. */
  rate?: number;
  /** Peak deviation from the 8 ms delay, in milliseconds. Default 3. */
  depth?: number;
}

/**
 * Mixes the original signal with a copy delayed by 8 ms and swept by a sine oscillator.
 * The mix defaults to half dry and half delayed. At wet 1 only the moving copy remains.
 * The delay is part of the sound, so the original stays on time.
 */
export class Chorus extends Effect<{
  /** Sweep rate in Hz, 0.1..4.1. */
  rate: SchedulableParam;
  /** Sweep depth in milliseconds, 0..6. Zero leaves a fixed 8 ms delay. */
  depth: SchedulableParam;
}> {
  static override readonly type = "Chorus";
  constructor(ctx: BaseAudioContext, opts: ChorusOptions = {}) {
    super(
      ctx,
      ({ own, param }) => {
        const delay = own(new DelayNode(ctx, { delayTime: 0.008, maxDelayTime: 0.05 }));
        const lfo = own(new OscillatorNode(ctx));
        const depth = own(new GainNode(ctx));
        const params = {
          rate: param({ default: opts.rate ?? 1.5, bind: lfo.frequency, min: 0.1, max: 4.1, smoothing: SMOOTHING }),
          depth: param({
            default: opts.depth ?? 3,
            bind: { param: depth.gain, map: (ms: number) => Math.min(6, Math.max(0, ms)) / 1000, unmap: (s: number) => s * 1000 },
            min: 0,
            max: 6,
            smoothing: SMOOTHING,
          }),
        };
        lfo.connect(depth).connect(delay.delayTime);
        lfo.start();
        return { input: delay, output: delay, params, latency: 0 };
      },
      { ...opts, wet: opts.wet ?? 0.5 },
    );
  }
}
