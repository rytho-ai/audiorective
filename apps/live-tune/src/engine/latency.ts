// Processing latency, measured rather than assumed.
//   - the shifter part: an impulse rendered offline through the same path (Junction -> PitchShift -> Junction), to the sample;
//   - the detection part: how long after a known note starts the live detector first reports it (a silent calibration run).
import { BufferPlayer, renderOffline, effect } from "@audiorective/core";
import { PitchShift } from "@audiorective/effects";
import { LivePitch } from "@audiorective/analysis/live";
import { Junction, type ShifterOptions } from "./audio";
import { median } from "./pitch-math";
import type { TestVoice } from "./test-voice";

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

/**
 * Silent run of the test voice through a spare LivePitch (never connected to the speakers): the median time between a note's
 * true start and the first reading within 25 cents of its true pitch. It includes the detector window, the hop and the
 * worklet-to-page message, i.e. what the live correction really waits for.
 */
export async function measureDetectionLag(ctx: AudioContext, voice: TestVoice, notes = 6): Promise<{ medianMs: number; samplesMs: number[] }> {
  const tuner = new LivePitch(ctx, { minHz: 70, maxHz: 1000, hold: 0 });
  await tuner.ready;
  const player = new BufferPlayer(ctx, { buffer: voice.buffer });
  player.connect(tuner);
  const t0 = ctx.currentTime + 0.1;
  const first: Array<number | null> = voice.notes.slice(0, notes).map(() => null);
  const stop = effect(() => {
    const r = tuner.cells.reading.value;
    const t = ctx.currentTime;
    if (!r.voiced) return;
    voice.notes.slice(0, notes).forEach((n, i) => {
      if (first[i] !== null) return;
      const rel = t - t0 - n.start;
      if (rel < 0 || rel > 0.4) return;
      if (Math.abs(1200 * Math.log2(r.hz / n.hz)) <= 25) first[i] = rel * 1000;
    });
  });
  player.start(t0);
  await new Promise((res) => setTimeout(res, (voice.notes[notes - 1]!.start + 0.6) * 1000 + 200));
  stop();
  player.stop();
  player.dispose();
  tuner.dispose();
  const got = first.filter((v): v is number => v !== null);
  return { medianMs: median(got) ?? NaN, samplesMs: got };
}
