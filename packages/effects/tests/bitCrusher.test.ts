import { describe, expect, it } from "vitest";
import { assertLatency } from "@audiorective/devtools";
import { BitCrusher } from "../src";
import { clickScore, maxAbs, renderEffect, rms, sine } from "./helpers/render";

const RATES = [44100, 48000];
const crush = (ctx: BaseAudioContext, o: ConstructorParameters<typeof BitCrusher>[1] = {}) => new BitCrusher(ctx, { wet: 1, ...o });
const settled = 0.1; // the 10 ms glide of `bits` and the worklet's start

describe("BitCrusher", () => {
  it.each(RATES)("bits: 4 quantises to 2^bits + 1 levels on a grid of 1/8 at %i Hz", async (sr) => {
    const { L } = await renderEffect((ctx) => crush(ctx, { bits: 4, downsample: 1 }), { sampleRate: sr, seconds: 1, input: [sine(220, 1, sr, 0.9)] });
    const levels = new Set<number>();
    for (let i = Math.round(settled * sr); i < L.length; i++) {
      const k = L[i]! * 8;
      expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-5);
      levels.add(Math.round(k));
    }
    expect(levels.size).toBeLessThanOrEqual(17); // 2^4 + 1
    expect(levels.size).toBeGreaterThanOrEqual(15); // a 0.9 sine reaches +-7
    // a symmetric grid adds no DC to a sine
    const mean = L.subarray(Math.round(0.2 * sr), Math.round(0.2 * sr) + sr * 0.5).reduce((a, v) => a + v, 0) / (sr * 0.5);
    expect(Math.abs(mean)).toBeLessThan(0.02);
  });

  it.each(RATES)("downsample: 8 holds every sample for 8 frames at %i Hz", async (sr) => {
    const { L } = await renderEffect((ctx) => crush(ctx, { bits: 16, downsample: 8 }), {
      sampleRate: sr,
      seconds: 1,
      input: [sine(220, 1, sr, 0.9)],
    });
    // run lengths of equal values: every run is 8 samples (the hold is aligned to the frame number, so runs start on multiples of 8)
    const runs: number[] = [];
    let run = 1;
    for (let i = Math.round(0.2 * sr) + 1; i < L.length; i++) {
      if (L[i] === L[i - 1]) run++;
      else {
        runs.push(run);
        run = 1;
      }
    }
    const histogram = new Map<number, number>();
    for (const r of runs) histogram.set(r, (histogram.get(r) ?? 0) + 1);
    const mode = [...histogram.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    expect(mode).toBe(8);
    expect(histogram.get(8)! / runs.length).toBeGreaterThan(0.99);
  });

  it("bits: 16 with downsample 1 is within -60 dB of the input, and silence stays silence", async () => {
    const sr = 48000;
    const input = sine(330, 1, sr, 0.6);
    const { L } = await renderEffect((ctx) => crush(ctx, { bits: 16, downsample: 1 }), { sampleRate: sr, seconds: 1, input: [input] });
    const err = new Float32Array(L.length);
    for (let i = 0; i < L.length; i++) err[i] = L[i]! - input[i]!;
    const from = Math.round(settled * sr);
    expect(20 * Math.log10(rms(err, from) / rms(input, from))).toBeLessThan(-60);
    const quiet = await renderEffect((ctx) => crush(ctx, { bits: 3, downsample: 6 }), {
      sampleRate: sr,
      seconds: 0.5,
      input: [new Float32Array(sr / 2)],
    });
    expect(maxAbs(quiet.L)).toBe(0);
  });

  it("two renders of the same signal are sample-identical", async () => {
    const sr = 44100;
    const run = () =>
      renderEffect((ctx) => crush(ctx, { bits: 5, downsample: 3.5 }), { sampleRate: sr, seconds: 0.5, input: [sine(150, 0.5, sr, 0.8)] });
    const a = await run();
    const b = await run();
    expect(Array.from(a.L)).toEqual(Array.from(b.L));
  });

  it("a bits change settles on the new grid: 4 bits, then 12 bits after 0.5 s", async () => {
    const sr = 48000;
    const { L } = await renderEffect((ctx) => crush(ctx, { bits: 4, downsample: 1 }), {
      sampleRate: sr,
      seconds: 1,
      input: [sine(220, 1, sr, 0.9)],
      steps: [{ at: 0.5, run: (e) => (e.params.bits.value = 12) }],
    });
    const grid = (from: number, to: number, steps: number) => {
      let worst = 0;
      for (let i = Math.round(from * sr); i < Math.round(to * sr); i++) worst = Math.max(worst, Math.abs(L[i]! * steps - Math.round(L[i]! * steps)));
      return worst;
    };
    expect(grid(0.2, 0.49, 8)).toBeLessThan(1e-4); // 4 bits
    expect(grid(0.9, 1, 2048)).toBeLessThan(0.01); // 12 bits, 0.4 s on (40 time constants of the 10 ms glide)
    expect(grid(0.9, 1, 8)).toBeGreaterThan(0.1); // and no longer the 4-bit grid
  });

  it("changing bits and downsample while a sine plays does not click", async () => {
    const sr = 48000;
    const times = [0.8, 1.1, 1.4, 1.7, 2.0, 2.3];
    for (const [name, a, b] of [
      ["bits", 8, 3],
      ["downsample", 1, 4],
    ] as const) {
      const { L } = await renderEffect((ctx) => crush(ctx, { bits: 8, downsample: 1 }), {
        sampleRate: sr,
        seconds: 3,
        input: [sine(220, 3, sr, 0.5)],
        configure: (e) => (e.params[name].value = a),
        steps: times.map((at, i) => ({ at, run: (e: BitCrusher) => (e.params[name].value = i % 2 === 0 ? b : a) })),
      });
      const { ratio, step } = clickScore(L, times, sr);
      // quantisation and holding are steps by nature: the bar is that a change adds none beyond what the new setting itself makes (3 bits steps 0.25 of full scale)
      expect(ratio, `${name}: step ${step}`).toBeLessThan(0.7);
      expect(step, name).toBeLessThan(0.3);
    }
  });

  it("declares latency 0", async () => {
    await assertLatency((ctx) => new BitCrusher(ctx, { bits: 16, downsample: 1 }), {
      sampleRates: RATES,
      tolerance: 0,
      ready: (p) => (p as BitCrusher).ready,
    });
  });
});
