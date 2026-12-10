import { describe, expect, it } from "vitest";
import { assertLatency } from "@audiorective/devtools";
import { Vibrato } from "../src";
import { clickScore, maxAbs, oscillationRate, pitchTrack, renderEffect, sine } from "./helpers/render";

const RATES = [44100, 48000];
const vib = (ctx: BaseAudioContext, o: ConstructorParameters<typeof Vibrato>[1] = {}) => new Vibrato(ctx, { wet: 1, ...o });
const HZ = 440;

/** Pitch of the output in cents against 440 Hz over [from, to) seconds: peak deviation (half the spread), mean and LFO rate. */
function measure(y: Float32Array, sr: number, from: number, to: number) {
  const track = pitchTrack(y, sr, HZ).filter((p) => p.t >= from && p.t < to);
  const cents = track.map((p) => p.cents);
  const max = Math.max(...cents);
  const min = Math.min(...cents);
  return {
    peak: (max - min) / 2,
    up: max,
    down: min,
    mean: cents.reduce((a, c) => a + c, 0) / cents.length,
    rate: oscillationRate(track.map((p) => ({ t: p.t, v: p.cents }))),
  };
}

describe("Vibrato", () => {
  it.each(RATES.flatMap((sr) => [3, 8].map((rate) => [sr, rate] as const)))(
    "depth 50 cents at %i Hz sample rate, rate %f Hz: the pitch swings by 50 cents at that rate",
    async (sr, rate) => {
      const { L } = await renderEffect((ctx) => vib(ctx, { rate, depth: 50 }), { sampleRate: sr, seconds: 4, input: [sine(HZ, 4, sr, 0.5)] });
      const m = measure(L, sr, 1, 4);
      expect(m.peak, JSON.stringify(m)).toBeGreaterThan(50 * 0.95);
      expect(m.peak, JSON.stringify(m)).toBeLessThan(50 * 1.05);
      expect(Math.abs(m.rate - rate) / rate).toBeLessThan(0.02);
      expect(Math.abs(m.mean)).toBeLessThan(1.5); // centred on the input pitch
    },
  );

  it("depth 0 holds the pitch (under 0.3 cent) and the level", async () => {
    const sr = 48000;
    const { L } = await renderEffect((ctx) => vib(ctx, { rate: 5, depth: 0 }), { sampleRate: sr, seconds: 2, input: [sine(HZ, 2, sr, 0.5)] });
    const m = measure(L, sr, 0.5, 2);
    expect(Math.max(Math.abs(m.up), Math.abs(m.down))).toBeLessThan(0.3);
    expect(maxAbs(L, Math.round(0.5 * sr))).toBeCloseTo(0.5, 2);
  });

  it("changing the rate keeps the depth in cents: 50 cents at 3 Hz, then 50 cents at 9 Hz", async () => {
    const sr = 48000;
    const { L } = await renderEffect((ctx) => vib(ctx, { rate: 3, depth: 50 }), {
      sampleRate: sr,
      seconds: 6,
      input: [sine(HZ, 6, sr, 0.5)],
      steps: [{ at: 3, run: (e) => (e.params.rate.value = 9) }],
    });
    const before = measure(L, sr, 1, 3);
    const after = measure(L, sr, 3.6, 6);
    expect(before.peak).toBeGreaterThan(47.5);
    expect(before.peak).toBeLessThan(52.5);
    expect(after.peak).toBeGreaterThan(47.5);
    expect(after.peak).toBeLessThan(52.5);
    expect(Math.abs(after.rate - 9) / 9).toBeLessThan(0.02);
  });

  it("changing the depth moves the cents and nothing else", async () => {
    const sr = 44100;
    const { L } = await renderEffect((ctx) => vib(ctx, { rate: 5, depth: 20 }), {
      sampleRate: sr,
      seconds: 6,
      input: [sine(HZ, 6, sr, 0.5)],
      steps: [{ at: 3, run: (e) => (e.params.depth.value = 80) }],
    });
    const before = measure(L, sr, 1, 3);
    const after = measure(L, sr, 3.6, 6);
    expect(Math.abs(before.peak - 20)).toBeLessThan(1.2);
    expect(Math.abs(after.peak - 80)).toBeLessThan(4);
    expect(Math.abs(after.rate - 5)).toBeLessThan(0.1);
  });

  it("declares its resting delay (10 ms) as latency, and that is where an impulse arrives with the sweep at zero", async () => {
    await assertLatency((ctx) => new Vibrato(ctx, { depth: 0 }), { sampleRates: RATES, tolerance: 0, ready: (p) => (p as Vibrato).ready });
  });

  it("changing rate and depth while a sine plays does not click", async () => {
    const sr = 48000;
    const times = [0.8, 1.1, 1.4, 1.7, 2.0, 2.3];
    for (const [name, a, b] of [
      ["rate", 3, 12],
      ["depth", 10, 90],
    ] as const) {
      const { L } = await renderEffect((ctx) => vib(ctx, { rate: 5, depth: 40 }), {
        sampleRate: sr,
        seconds: 3,
        input: [sine(220, 3, sr, 0.5)],
        configure: (e) => (e.params[name].value = a),
        steps: times.map((at, i) => ({ at, run: (e: Vibrato) => (e.params[name].value = i % 2 === 0 ? b : a) })),
      });
      const { ratio, step } = clickScore(L, times, sr);
      expect(ratio, `${name}: step ${step}`).toBeLessThan(0.3);
    }
  });

  it("a partial wet mixes the delayed signal with a dry path delayed to match", async () => {
    const sr = 48000;
    const { L } = await renderEffect((ctx) => new Vibrato(ctx, { wet: 0.5, depth: 0 }), {
      sampleRate: sr,
      seconds: 1,
      input: [sine(HZ, 1, sr, 0.5)],
    });
    // depth 0: both arms are the same signal 10 ms late, so the mix has full level; a dry path that was not delayed would comb it
    expect(maxAbs(L, Math.round(0.5 * sr))).toBeCloseTo(0.5, 2);
  });
});
