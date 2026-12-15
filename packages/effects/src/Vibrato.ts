import type { SchedulableParam } from "@audiorective/core";
import { Effect, type EffectOptions } from "./Effect";
import { loadWorklet } from "./internal/worklet-arm";
import { VIBRATO_WORKLET, VIBRATO_WORKLET_NAME } from "./worklets/vibrato.worklet";

export interface VibratoOptions extends EffectOptions {
  /** LFO rate in Hz, 0.5..20; defaults to 5. */
  rate?: number;
  /** Peak pitch deviation in cents (100 = a semitone), 0..100; defaults to 30. */
  depth?: number;
}

/** Resting delay of the vibrato, seconds: room for the LFO to sweep either side of it. */
const CENTRE = 0.01;

/**
 * Pitch vibrato: a delay line swept by a sine LFO, in an AudioWorklet. `rate` is the LFO speed in Hz and `depth` the peak pitch deviation in
 * cents; the sweep is sized from both on every sample, so the cents stay right when the rate changes and a knob turn never clicks (the LFO phase and
 * the delay move continuously, and both glide over about 10 ms). A very low `rate` with a deep `depth` would need more than the resting delay
 * and tops out there (depth 100 reaches its full cents from 1 Hz up).
 * Mixed through `wet` the delayed copy beats against the dry one; use the full `wet` of 1 for a clean vibrato.
 * `latency` is the resting delay, 10 ms (`Math.round(0.01 * sampleRate)` samples): it is declared, so the dry share of a partial `wet` is delayed to match.
 * `ready` resolves when the worklet has loaded; until then the wet arm is muted.
 */
export class Vibrato extends Effect<{
  /** LFO rate in Hz, 0.5..20. */
  rate: SchedulableParam;
  /** Peak pitch deviation in cents (100 is a semitone), 0..100; stays right when `rate` changes. */
  depth: SchedulableParam;
}> {
  static override readonly type: string = "Vibrato";
  constructor(ctx: BaseAudioContext, opts: VibratoOptions = {}) {
    let loaded!: Promise<void>;
    const centre = Math.round(CENTRE * ctx.sampleRate);
    super(
      ctx,
      ({ schedulableParam, own }) => {
        const gate = own(new GainNode(ctx, { channelCount: 2, channelCountMode: "explicit" }));
        const sink = own(new GainNode(ctx));
        const params = {
          rate: schedulableParam({ default: opts.rate ?? 5, min: 0.5, max: 20 }),
          depth: schedulableParam({ default: opts.depth ?? 30, min: 0, max: 100 }),
        };
        loaded = loadWorklet(ctx, own, {
          name: VIBRATO_WORKLET_NAME,
          source: VIBRATO_WORKLET,
          options: {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
            channelCount: 2,
            channelCountMode: "explicit",
            processorOptions: { centre },
          },
          params,
          connect: (node) => gate.connect(node).connect(sink),
        });
        return { input: gate, output: sink, loading: true, params, latency: centre };
      },
      opts,
    );
    this.track(loaded);
  }
}
