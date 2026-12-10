import { describe, expect, it } from "vitest";
import { assertLatency, measureLatency } from "@audiorective/devtools";
import { defineGraph } from "@audiorective/core";
import { Distortion, type DistortionOptions } from "../src";
import { aliasDb, harmonicDb } from "./helpers/aliasing";

/** The measured impulse arrival of a shaper is the peak of its response; a linear-phase filter rings a little before it, so time the first sample above half the peak. */
const impulse = { threshold: 0.5, tolerance: 0, ready: (p: unknown) => (p as Distortion).ready };

async function render(opts: DistortionOptions, sampleRate: number, frequency: number, length = 1 << 16, amplitude = 1): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, length, sampleRate);
  const fx = new Distortion(ctx, opts);
  await fx.ready;
  const osc = new OscillatorNode(ctx, { frequency });
  osc.connect(new GainNode(ctx, { gain: amplitude })).connect(fx.input);
  fx.output.connect(ctx.destination);
  osc.start();
  return (await ctx.startRendering()).getChannelData(0);
}

/** Asymmetric: adds even harmonics. */
const tape = (x: number) => Math.tanh(1.5 * x + 0.2) - Math.tanh(0.2);
const smooth = (x: number) => Math.tanh(3 * x);

describe("Distortion oversampling: declared latency", () => {
  it.each([
    ["2x", 11],
    ["4x", 19],
  ] as const)("%s declares %i samples and the impulse arrives exactly then, at 44.1 and 48 kHz", async (oversample, samples) => {
    await assertLatency((ctx) => new Distortion(ctx, { distortion: 0, oversample }), { sampleRates: [44100, 48000], ...impulse });
    for (const sampleRate of [44100, 48000, 96000]) {
      const ctx = new OfflineAudioContext(1, 1, sampleRate);
      const fx = new Distortion(ctx, { oversample });
      expect(fx.latency.value).toBe(samples);
      fx.dispose();
    }
    const report = await measureLatency((ctx) => new Distortion(ctx, { distortion: 0, oversample }), { sampleRates: [44100, 48000], ...impulse });
    for (const run of report.runs) {
      expect(run.firstArrival).toBe(samples);
      expect(run.peak).toBe(samples);
    }
  });

  it("stays within the latency target and is exact with a custom curve and a partial wet mix", async () => {
    await assertLatency((ctx) => new Distortion(ctx, { distortion: 0, oversample: "4x", curve: (x) => x }), {
      sampleRates: [44100, 48000],
      ...impulse,
    });
    // The dry share is delayed to meet the wet arm, so the mix has one arrival, not two.
    await assertLatency((ctx) => new Distortion(ctx, { distortion: 0, oversample: "4x", wet: 0.5 }), { sampleRates: [44100, 48000], ...impulse });
  });

  it('"none" declares 0 and is ready at once', async () => {
    const ctx = new OfflineAudioContext(1, 128, 44100);
    const fx = new Distortion(ctx);
    expect(fx.latency.value).toBe(0);
    expect(fx.cells.status.value).toBe("ready");
    await fx.ready;
    await assertLatency((c) => new Distortion(c, { curve: (x) => x }), { sampleRates: [44100, 48000], ...impulse });
  });

  it("keeps a parallel dry path aligned inside defineGraph", async () => {
    const ctx = new OfflineAudioContext(1, 2048, 44100);
    const shaper = new Distortion(ctx, { distortion: 0, oversample: "4x" });
    await shaper.ready;
    const input = new GainNode(ctx);
    const output = new GainNode(ctx);
    defineGraph(
      () => [
        [input, shaper],
        [shaper, output],
        [input, output],
      ],
      { context: ctx },
    );
    const buffer = new AudioBuffer({ length: 1, sampleRate: 44100 });
    buffer.getChannelData(0)[0] = 1;
    const source = new AudioBufferSourceNode(ctx, { buffer });
    source.connect(input);
    output.connect(ctx.destination);
    source.start();
    const out = (await ctx.startRendering()).getChannelData(0);
    // Both paths arrive together at sample 19: one peak, nothing earlier.
    expect(out.findIndex((v) => Math.abs(v) > 0.05)).toBeGreaterThanOrEqual(18);
    const peak = out.reduce((best, v, i) => (Math.abs(v) > Math.abs(out[best]!) ? i : best), 0);
    expect(peak).toBe(19);
    expect(Math.abs(out[19]!)).toBeGreaterThan(1.8);
  });
});

describe("Distortion oversampling: aliasing (3 kHz sine, 44.1 kHz)", () => {
  it("each step of oversampling lowers the strongest non-harmonic component, with the default curve at full drive", async () => {
    const none = aliasDb(await render({ distortion: 1 }, 44100, 3000), 44100, 3000);
    const x2 = aliasDb(await render({ distortion: 1, oversample: "2x" }, 44100, 3000), 44100, 3000);
    const x4 = aliasDb(await render({ distortion: 1, oversample: "4x" }, 44100, 3000), 44100, 3000);
    // Measured in Chromium: none -21.7, 2x -34.6, 4x -47.0 dB (the native shaper's own 2x/4x: -33.7, -46.5).
    expect(none).toBeGreaterThan(-24);
    expect(x2).toBeLessThan(none - 10);
    expect(x4).toBeLessThan(x2 - 10);
    expect(x4).toBeLessThan(-45);
  });

  it("a smooth curve at moderate drive stays 60 dB below the fundamental at 4x", async () => {
    const options = { distortion: 0.5, curve: smooth };
    const none = aliasDb(await render(options, 44100, 3000), 44100, 3000);
    const x2 = aliasDb(await render({ ...options, oversample: "2x" }, 44100, 3000), 44100, 3000);
    const x4 = aliasDb(await render({ ...options, oversample: "4x" }, 44100, 3000), 44100, 3000);
    // Measured in Chromium: none -20.9, 2x -40.0, 4x -61.9 dB.
    expect(none).toBeGreaterThan(-24);
    expect(x2).toBeLessThan(-36);
    expect(x4).toBeLessThan(-60);
  });
});

describe("Distortion custom curve", () => {
  it("an asymmetric curve adds even harmonics on every path; a symmetric one does not", async () => {
    for (const oversample of ["none", "2x", "4x"] as const) {
      const asymmetric = await render({ distortion: 0.5, curve: tape, oversample }, 44100, 441, 1 << 16, 0.5);
      const symmetric = await render({ distortion: 0.5, curve: smooth, oversample }, 44100, 441, 1 << 16, 0.5);
      expect(harmonicDb(asymmetric, 44100, 441, 2), oversample).toBeGreaterThan(-30);
      expect(harmonicDb(symmetric, 44100, 441, 2), oversample).toBeLessThan(-80);
    }
  });

  it("the native and oversampled paths sound the same apart from aliasing", async () => {
    const native = await render({ distortion: 0.3, curve: tape }, 44100, 441, 8192, 0.5);
    for (const [oversample, delay] of [
      ["2x", 11],
      ["4x", 19],
    ] as const) {
      const shaped = await render({ distortion: 0.3, curve: tape, oversample }, 44100, 441, 8192, 0.5);
      let worst = 0;
      for (let i = 4000; i < 8000; i++) worst = Math.max(worst, Math.abs(shaped[i + delay]! - native[i]!));
      expect(worst, oversample).toBeLessThan(0.02);
    }
  });

  it("the default curve matches between the native and oversampled paths", async () => {
    const native = await render({ distortion: 0.4 }, 44100, 441, 8192, 0.5);
    const shaped = await render({ distortion: 0.4, oversample: "4x" }, 44100, 441, 8192, 0.5);
    let worst = 0;
    for (let i = 4000; i < 8000; i++) worst = Math.max(worst, Math.abs(shaped[i + 19]! - native[i]!));
    expect(worst).toBeLessThan(0.02);
  });

  it("distortion is a pre-gain of 0..+24 dB in front of a custom curve", async () => {
    // A straight-line curve through 1 shows the gain directly (the curve clamps at ±1, so use a small input).
    for (const oversample of ["none", "4x"] as const) {
      const at = async (distortion: number) => {
        const out = await render({ distortion, curve: (x) => x, oversample }, 44100, 441, 8192, 0.04);
        return Math.max(...Array.from(out.subarray(4096), Math.abs));
      };
      const unity = await at(0);
      expect(unity, oversample).toBeCloseTo(0.04, 2);
      expect((await at(0.5)) / unity, oversample).toBeCloseTo(10 ** (12 / 20), 1);
      expect((await at(1)) / unity, oversample).toBeCloseTo(10 ** (24 / 20), 1);
    }
  });

  it("rejects a curve that returns a non-finite number and an unknown oversample", () => {
    const ctx = new OfflineAudioContext(1, 128, 44100);
    expect(() => new Distortion(ctx, { curve: (x) => 1 / x })).toThrow(/curve\(0\) returned Infinity/);
    expect(() => new Distortion(ctx, { oversample: "8x" as never })).toThrow('Distortion: oversample must be "none", "2x" or "4x", got "8x".');
  });
});

describe("Distortion oversampling: drive changes are click-free", () => {
  const cases: Array<[string, DistortionOptions]> = [
    ["default curve, 2x", { oversample: "2x" }],
    ["default curve, 4x", { oversample: "4x" }],
    ["custom curve, 4x", { oversample: "4x", curve: smooth }],
    ["custom curve, native", { curve: smooth }],
  ];
  it.each(cases)("%s: no step larger than the steady tone's", async (_, options) => {
    const sampleRate = 44100;
    const ctx = new OfflineAudioContext(1, sampleRate, sampleRate);
    const fx = new Distortion(ctx, { distortion: 0.1, ...options });
    await fx.ready;
    // 441 Hz is exactly 100 samples a period; render quantum 158 (sample 20224) falls 1 sample before a crest, where a hard drive step jumps most.
    const osc = new OscillatorNode(ctx, { frequency: 441 });
    osc.connect(new GainNode(ctx, { gain: 0.1 })).connect(fx.input);
    fx.output.connect(ctx.destination);
    osc.start();
    void ctx.suspend(20224 / sampleRate).then(() => {
      fx.params.distortion.value = 1;
      return ctx.resume();
    });
    const out = (await ctx.startRendering()).getChannelData(0);
    const largestStep = (from: number, to: number) =>
      Math.max(...Array.from({ length: to - from }, (_, i) => Math.abs(out[from + i]! - out[from + i - 1]!)));
    const before = largestStep(8000, 20000);
    const after = largestStep(30000, 44000);
    const during = largestStep(20100, 30000);
    expect(during).toBeLessThan(Math.max(before, after) * 1.25);
  });
});

describe("Distortion oversampling: status and errors", () => {
  it("is loading until the worklet is in, then ready", async () => {
    const ctx = new OfflineAudioContext(1, 128, 44100);
    const fx = new Distortion(ctx, { oversample: "4x" });
    expect(fx.cells.status.value).toBe("loading");
    await fx.ready;
    expect(fx.cells.status.value).toBe("ready");
    fx.dispose();
  });

  it("goes to error when the worklet cannot load", async () => {
    const ctx = new OfflineAudioContext(1, 128, 44100);
    Object.defineProperty(ctx, "audioWorklet", { value: undefined });
    const fx = new Distortion(ctx, { oversample: "2x" });
    await expect(fx.ready).rejects.toThrow(/no audioWorklet/);
    expect(fx.cells.status.value).toBe("error");
    fx.dispose();
  });

  it("is silent on the wet arm until ready; dry passes", async () => {
    const ctx = new OfflineAudioContext(1, 4096, 44100);
    const fx = new Distortion(ctx, { oversample: "4x", wet: 1 });
    const dc = new ConstantSourceNode(ctx, { offset: 0.3 });
    dc.connect(fx.input);
    fx.output.connect(ctx.destination);
    dc.start();
    // Rendering starts before the module is awaited: the arm is still muted.
    const out = (await ctx.startRendering()).getChannelData(0);
    expect(Math.max(...Array.from(out, Math.abs))).toBeLessThan(1e-3);
  });
});
