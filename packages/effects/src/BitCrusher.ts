import type { SchedulableParam } from "@audiorective/core";
import { Effect, type EffectOptions } from "./Effect";
import { loadWorklet } from "./internal/worklet-arm";
import { BIT_CRUSHER_WORKLET, BIT_CRUSHER_WORKLET_NAME } from "./worklets/bit-crusher.worklet";

export interface BitCrusherOptions extends EffectOptions {
  /** Resolution in bits, 1..16 (2^(bits-1) quantiser steps either side of zero); defaults to 8. */
  bits?: number;
  /** Sample-and-hold factor, 1..256: each sample is held for this many frames, so the effective sample rate is the context's divided by it. 1 is no reduction. Defaults to 4. */
  downsample?: number;
}

/**
 * Bit depth and sample-rate reduction, on the audio thread. `bits` rounds every sample to a grid of 2^(bits-1) steps either side of zero
 * (symmetric, so a sine gains no DC); `downsample` samples the signal once every N frames and holds it, with no anti-alias filter, which is the sound.
 * `bits` glides over about 10 ms, so a knob turn moves the grid without a click, and the hold position is derived from the frame number,
 * so two renders of the same signal are identical. `ready` resolves when the worklet has loaded; until then the wet arm is muted. `latency` is 0.
 */
export class BitCrusher extends Effect<{
  /** Resolution in bits, 1..16; glides over about 10 ms, passing through fractional bit depths on the way. */
  bits: SchedulableParam;
  /** Frames each sample is held, 1..256; 1 is no reduction. */
  downsample: SchedulableParam;
}> {
  static override readonly type: string = "BitCrusher";
  constructor(ctx: BaseAudioContext, opts: BitCrusherOptions = {}) {
    let loaded!: Promise<void>;
    super(
      ctx,
      ({ schedulableParam, own }) => {
        const gate = own(new GainNode(ctx, { channelCount: 2, channelCountMode: "explicit" }));
        const sink = own(new GainNode(ctx));
        const params = {
          bits: schedulableParam({ default: opts.bits ?? 8, min: 1, max: 16 }),
          downsample: schedulableParam({ default: opts.downsample ?? 4, min: 1, max: 256 }),
        };
        loaded = loadWorklet(ctx, own, {
          name: BIT_CRUSHER_WORKLET_NAME,
          source: BIT_CRUSHER_WORKLET,
          options: { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit" },
          params,
          connect: (node) => gate.connect(node).connect(sink),
        });
        return { input: gate, output: sink, loading: true, params, latency: 0 };
      },
      opts,
    );
    this.track(loaded);
  }
}
