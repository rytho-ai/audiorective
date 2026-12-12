import { describe, expect, it } from "vitest";
import { Distortion, type DistortionOptions } from "../src";

// Silence in must be silence out. The default curve is sampled on the native shaper's table; 0 must land on a table point,
// or the shaper interpolates between two points either side of it and outputs a constant offset with no input.
async function idle(opts: DistortionOptions): Promise<{ mean: number; peak: number }> {
  const ctx = new OfflineAudioContext(1, 8192, 48000);
  const fx = new Distortion(ctx, opts);
  await fx.ready;
  const silence = new ConstantSourceNode(ctx, { offset: 0 });
  silence.connect(fx.input);
  silence.start();
  fx.output.connect(ctx.destination);
  const out = (await ctx.startRendering()).getChannelData(0).subarray(4096);
  return { mean: out.reduce((a, b) => a + b, 0) / out.length, peak: out.reduce((m, v) => Math.max(m, Math.abs(v)), 0) };
}

describe("Distortion idle output", () => {
  // measured before the fix (native default curve, 48 kHz): drive 0 -2.4e-4, 0.27 -2.3e-3, 0.4 -3.3e-3, 1 -7.9e-3
  it.each([0, 0.05, 0.27, 0.4, 1])("default curve at drive %f has no DC offset", async (distortion) => {
    const { mean, peak } = await idle({ distortion });
    expect(Math.abs(mean)).toBeLessThan(1e-6);
    expect(peak).toBeLessThan(1e-6);
  });
  it.each(["2x", "4x"] as const)("%s oversampled default curve has no DC offset", async (oversample) => {
    expect((await idle({ distortion: 1, oversample })).peak).toBeLessThan(1e-6);
  });
  it("an odd custom curve has no DC offset at full drive", async () => {
    expect((await idle({ distortion: 1, curve: Math.tanh })).peak).toBeLessThan(1e-6);
  });
  it("a drive change on silence stays silent", async () => {
    const ctx = new OfflineAudioContext(1, 22050, 44100);
    const fx = new Distortion(ctx, { distortion: 0.1 });
    const silence = new ConstantSourceNode(ctx, { offset: 0 });
    silence.connect(fx.input);
    fx.output.connect(ctx.destination);
    silence.start();
    ctx.suspend(0.2).then(() => {
      fx.params.distortion.value = 1;
      ctx.resume();
    });
    const out = (await ctx.startRendering()).getChannelData(0);
    expect(out.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeLessThan(1e-6);
  });
});

describe("Distortion default curve level (the numbers docs/effects.md quotes)", () => {
  // 441 Hz sine at 44.1 kHz, native path; level = fundamental of the output over the input amplitude, in dB
  async function gainDb(amp: number, distortion: number): Promise<number> {
    const ctx = new OfflineAudioContext(1, 22050, 44100);
    const fx = new Distortion(ctx, { distortion });
    const osc = new OscillatorNode(ctx, { frequency: 441 });
    osc.connect(new GainNode(ctx, { gain: amp })).connect(fx.input);
    fx.output.connect(ctx.destination);
    osc.start();
    const x = (await ctx.startRendering()).getChannelData(0).subarray(4400, 4400 + 100 * 150);
    let re = 0;
    let im = 0;
    x.forEach((v, n) => {
      re += v * Math.cos((2 * Math.PI * 441 * n) / 44100);
      im += v * Math.sin((2 * Math.PI * 441 * n) / 44100);
    });
    return 20 * Math.log10((2 * Math.hypot(re, im)) / x.length / amp);
  }
  it.each([
    [0.229, 0, 0],
    [0.229, 0.1, 8.31],
    [0.229, 0.27, 11.29],
    [0.229, 1, 13.61],
    [0.05, 0.27, 16.97],
    [1, 0.27, 1.7],
  ])("amplitude %f at distortion %f has a fundamental %f dB above the input", async (amp, distortion, expected) => {
    expect(await gainDb(amp, distortion)).toBeCloseTo(expected, 1);
  });
});
