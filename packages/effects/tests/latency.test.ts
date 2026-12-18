import { describe, it } from "vitest";
import { assertLatency } from "@audiorective/devtools";
import {
  AutoWah,
  BitCrusher,
  Channel,
  Chorus,
  Compressor,
  Convolver,
  Distortion,
  FeedbackDelay,
  Filter,
  FrequencyShifter,
  Limiter,
  Phaser,
  PingPongDelay,
  PitchShift,
  Vibrato,
} from "../src";

const rates = { sampleRates: [44100, 48000] };

describe("declared latency matches measured", () => {
  it("native effects are zero-latency", async () => {
    await assertLatency((ctx) => new Filter(ctx), rates);
    // Measured at the default oversample "none"; "2x" and "4x" run a worklet and are checked in distortion-oversample.test.ts.
    await assertLatency((ctx) => new Distortion(ctx), rates);
    await assertLatency((ctx) => new Chorus(ctx), rates);
    await assertLatency((ctx) => new Phaser(ctx, { frequency: 0 }), rates);
    await assertLatency((ctx) => new FrequencyShifter(ctx), rates);
    await assertLatency((ctx) => new Channel(ctx), rates);
    // Unit impulse IR so Convolver's own output is the thing being timed.
    await assertLatency((ctx) => {
      const ir = ctx.createBuffer(1, 1, ctx.sampleRate);
      ir.getChannelData(0)[0] = 1;
      return new Convolver(ctx, { buffer: ir, normalize: false });
    }, rates);
  });

  it("worklet and granular effects declare their buffering", async () => {
    // delayTime 0, feedback 0: the delay is intentional, not latency; the line reads after it writes, so a zero delay is a plain wire.
    await assertLatency((ctx) => new PingPongDelay(ctx, { delayTime: 0, feedback: 0 }), { ...rates, ready: (p) => (p as PingPongDelay).ready });
    await assertLatency((ctx) => new FeedbackDelay(ctx, { delayTime: 0, feedback: 0 }), { ...rates, ready: (p) => (p as FeedbackDelay).ready });
    await assertLatency((ctx) => new BitCrusher(ctx, { bits: 16, downsample: 1 }), { ...rates, ready: (p) => (p as BitCrusher).ready });
    // A filter at 10 kHz with no sweep passes an impulse within a sample or two of the declared 0.
    await assertLatency((ctx) => new AutoWah(ctx, { type: "lowpass", baseFrequency: 10000, octaves: 0, Q: 0.7 }), {
      ...rates,
      tolerance: 2,
      ready: (p) => (p as AutoWah).ready,
    });
    // The vibrato's resting delay is its declared latency (10 ms); an impulse crosses it with the sweep at zero.
    await assertLatency((ctx) => new Vibrato(ctx, { depth: 0 }), { ...rates, ready: (p) => (p as Vibrato).ready });
    await assertLatency((ctx) => new Limiter(ctx), { ...rates, tolerance: 1, ready: (p) => (p as Limiter).ready });
    await assertLatency((ctx) => new Compressor(ctx, { lookAhead: 0.003 }), { ...rates, tolerance: 1, ready: (p) => (p as Compressor).ready });
    // At pitch 0 the granular engine holds one grain at half the window, so the impulse
    // lands exactly on the declared value.
    await assertLatency((ctx) => new PitchShift(ctx, { windowSize: 0.02 }), { ...rates, tolerance: 1 });
    await assertLatency((ctx) => new PitchShift(ctx, { windowSize: 0.1 }), { ...rates, tolerance: 1 });
    // A single-sample impulse vanishes in the STFT at longer blocks (40 ms renders silence),
    // so the impulse validator only checks the short-block configuration; the 40 ms declared
    // value is covered by pitchShiftStretch.test.ts.
    await assertLatency((ctx) => new PitchShift(ctx, { engine: "stretch", stretch: { blockMs: 10 } }), {
      ...rates,
      tolerance: 8,
      ready: (p) => (p as PitchShift).ready,
    });
  });
});
