// Processing latency of the shifter, measured rather than assumed: an impulse rendered offline through the same path
// (Junction -> PitchShift -> Junction), to the sample.
import { BufferPlayer, renderOffline } from "@audiorective/core";
import { PitchShift } from "@audiorective/effects";
import { Junction, type ShifterOptions } from "./audio";

export interface ImpulseResult {
  /** Index (in samples after the impulse) of the largest output sample. */
  peakSamples: number;
  /** First output sample (after the impulse) that reaches 10 % of the peak. */
  onsetSamples: number;
  /** What the processor declares as its latency (samples), read after `ready`. */
  declaredSamples: number;
  /** Peak amplitude relative to the impulse (1 = unity). */
  peakGain: number;
  sampleRate: number;
}

/** Render a unit impulse through bus -> shifter -> out -> destination on an offline context of the live sample rate. */
export async function measureShifterImpulse(opts: ShifterOptions, sampleRate: number, pitch = 0): Promise<ImpulseResult> {
  const at = 2000; // the impulse sits at this sample
  const impulse = new AudioBuffer({ length: 4096, sampleRate, numberOfChannels: 1 });
  impulse.getChannelData(0)[0] = 1;
  let declared = 0;
  const rendered = await renderOffline({ seconds: 1.5, channels: 1, sampleRate }, async (ctx) => {
    const bus = new Junction(ctx);
    const out = new Junction(ctx);
    const shifter = new PitchShift(ctx, {
      engine: opts.engine,
      pitch,
      wet: 1,
      ...(opts.engine === "granular" ? { windowSize: opts.windowSize ?? 0.04 } : { stretch: { blockMs: opts.blockMs ?? 40 } }),
    });
    await shifter.ready;
    declared = shifter.latency.value;
    const player = new BufferPlayer(ctx, { buffer: impulse });
    player.connect(bus);
    bus.connect(shifter);
    shifter.connect(out);
    out.connect(ctx.destination);
    player.start(at / sampleRate);
  });
  const y = rendered.getChannelData(0);
  let peak = 0;
  let peakIdx = 0;
  for (let i = at - 100; i < y.length; i++) {
    const a = Math.abs(y[i]!);
    if (a > peak) {
      peak = a;
      peakIdx = i;
    }
  }
  let onset = peakIdx;
  for (let i = at - 100; i < y.length; i++) {
    if (Math.abs(y[i]!) >= 0.1 * peak) {
      onset = i;
      break;
    }
  }
  return { peakSamples: peakIdx - at, onsetSamples: onset - at, declaredSamples: declared, peakGain: peak, sampleRate };
}
