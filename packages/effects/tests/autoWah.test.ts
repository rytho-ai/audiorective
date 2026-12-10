import { describe, expect, it } from "vitest";
import { registerWorklet } from "@audiorective/core";
import { assertLatency } from "@audiorective/devtools";
import { AutoWah } from "../src";
import { AUTO_WAH_WORKLET, AUTO_WAH_WORKLET_NAME } from "../src/worklets/auto-wah.worklet";
import { clickScore, logCentre, noise, renderEffect, sine } from "./helpers/render";

const RATES = [44100, 48000];
const wah = (ctx: BaseAudioContext, o: ConstructorParameters<typeof AutoWah>[1] = {}) => new AutoWah(ctx, { wet: 1, ...o });

/** The control side alone: the worklet renders the cutoff in hertz, so its attack and release can be read off the output sample by sample. */
async function control(sr: number, input: Float32Array, data: Record<string, number>): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, input.length, sr);
  await registerWorklet(ctx, AUTO_WAH_WORKLET_NAME, AUTO_WAH_WORKLET);
  const node = new AudioWorkletNode(ctx, AUTO_WAH_WORKLET_NAME, { outputChannelCount: [1], parameterData: data });
  const buffer = ctx.createBuffer(1, input.length, sr);
  buffer.copyToChannel(input as Float32Array<ArrayBuffer>, 0);
  const src = new AudioBufferSourceNode(ctx, { buffer });
  src.connect(node).connect(ctx.destination);
  src.start();
  const out = (await ctx.startRendering()).getChannelData(0).slice();
  node.port.postMessage({ dispose: true });
  return out;
}

/** The followed level, 0..1/sens/20, recovered from the control frequency: level * sens * 20 = log2(f / base) / octaves. */
const levelOf = (f: number, base: number, octaves: number, sens: number) => Math.log2(f / base) / octaves / (sens * 20);

describe("AutoWah", () => {
  it.each(RATES)("the envelope rises with the attack time constant and falls with the release one at %i Hz", async (sr) => {
    const attack = 0.05;
    const release = 0.4;
    const input = new Float32Array(sr * 3.5);
    input.fill(0.04, Math.round(0.5 * sr), Math.round(1.5 * sr)); // a steady level of 0.04 for one second, then silence
    const f = await control(sr, input, { sensitivity: 0.5, attack, release, baseFrequency: 250, octaves: 3 });
    const level = (t: number) => levelOf(f[Math.round(t * sr)]!, 250, 3, 0.5);
    expect(level(1.4)).toBeCloseTo(0.04, 3); // settled on the level
    // time for the follower to cover 63.2 % of the step is one time constant
    const upTime = (() => {
      for (let i = Math.round(0.5 * sr); i < f.length; i++) if (levelOf(f[i]!, 250, 3, 0.5) >= 0.04 * 0.632) return i / sr - 0.5;
      return NaN;
    })();
    const downTime = (() => {
      for (let i = Math.round(1.5 * sr); i < f.length; i++) if (levelOf(f[i]!, 250, 3, 0.5) <= 0.04 * 0.368) return i / sr - 1.5;
      return NaN;
    })();
    expect(upTime).toBeGreaterThan(attack * 0.9);
    expect(upTime).toBeLessThan(attack * 1.1);
    expect(downTime).toBeGreaterThan(release * 0.9);
    expect(downTime).toBeLessThan(release * 1.1);
    expect(level(0.1)).toBe(0); // before the step the filter sits at the base frequency
    expect(f[0]).toBeCloseTo(250, 3);
  });

  it("sensitivity 0 never moves the filter; the sweep tops out at baseFrequency * 2^octaves", async () => {
    const sr = 48000;
    const loud = new Float32Array(sr).fill(0.9);
    const still = await control(sr, loud, { sensitivity: 0, baseFrequency: 300, octaves: 3 });
    expect(Math.max(...still)).toBeCloseTo(300, 2);
    const open = await control(sr, loud, { sensitivity: 1, baseFrequency: 300, octaves: 3, attack: 0.001 });
    expect(open[sr - 1]).toBeCloseTo(2400, 1);
  });

  it("the filter centre follows the control: loud playing opens it, quiet playing leaves it near the base", async () => {
    const sr = 48000;
    const base = 250;
    const octaves = 3;
    // 1 s of noise at 0.5 then 1 s at 0.02, no overlap in the follower's reach (release 0.05)
    const input = new Float32Array(sr * 2);
    input.set(noise(1, sr, 0.5), 0);
    input.set(noise(1, sr, 0.02, 7), sr);
    const opts = { sensitivity: 0.3, baseFrequency: base, octaves, attack: 0.01, release: 0.05, Q: 8 };
    const { L } = await renderEffect((ctx) => wah(ctx, opts), { sampleRate: sr, seconds: 2, input: [input] });
    const f = await control(sr, input, { sensitivity: 0.3, attack: 0.01, release: 0.05, baseFrequency: base, octaves });
    const meanLog = (a: number, b: number) => 2 ** (f.subarray(a, b).reduce((s, v) => s + Math.log2(v), 0) / (b - a));
    const loudControl = meanLog(Math.round(0.3 * sr), Math.round(0.9 * sr));
    const quietControl = meanLog(Math.round(1.3 * sr), Math.round(1.9 * sr));
    const loudCentre = logCentre(L, sr, Math.round(0.3 * sr), 4096, 6);
    const quietCentre = logCentre(L, sr, Math.round(1.3 * sr), 4096, 6);
    expect(loudCentre / quietCentre).toBeGreaterThan(1.5);
    expect(loudControl / quietControl).toBeGreaterThan(1.5);
    // the audible centre sits within 12 % of where the control puts the filter
    expect(Math.abs(Math.log2(loudCentre / loudControl))).toBeLessThan(0.17);
    expect(Math.abs(Math.log2(quietCentre / quietControl))).toBeLessThan(0.17);
  });

  it("the release is slow in the sound too: 150 ms after a loud burst stops the filter is still far above where it ends", async () => {
    const sr = 48000;
    const input = new Float32Array(sr * 3);
    input.set(noise(0.6, sr, 0.5), Math.round(0.3 * sr)); // loud from 0.3 s to 0.9 s, then silence-level noise
    input.set(noise(2.1, sr, 0.01, 3), Math.round(0.9 * sr));
    const opts = { sensitivity: 0.3, baseFrequency: 250, octaves: 3, attack: 0.01, release: 0.4, Q: 8 };
    const { L } = await renderEffect((ctx) => wah(ctx, opts), { sampleRate: sr, seconds: 3, input: [input] });
    const early = logCentre(L, sr, Math.round(1.0 * sr), 4096, 2); // 100..270 ms after the drop
    const late = logCentre(L, sr, Math.round(2.6 * sr), 4096, 2);
    expect(early / late).toBeGreaterThan(2.2);
  });

  it("lowpass type sweeps a resonant low-pass: a quiet pass keeps the highs above the base out", async () => {
    const sr = 48000;
    const input = noise(1, sr, 0.01);
    const { L } = await renderEffect((ctx) => wah(ctx, { type: "lowpass", sensitivity: 0, baseFrequency: 400, Q: 1 }), {
      sampleRate: sr,
      seconds: 1,
      input: [input],
    });
    const centre = logCentre(L, sr, Math.round(0.3 * sr), 4096, 6);
    expect(centre).toBeLessThan(1400); // white noise would sit near 5 kHz
  });

  it("declares latency 0 and the filter adds none at the frequencies it passes", async () => {
    await assertLatency((ctx) => new AutoWah(ctx, { type: "lowpass", baseFrequency: 10000, octaves: 0, Q: 0.7 }), {
      sampleRates: RATES,
      tolerance: 2,
      ready: (p) => (p as AutoWah).ready,
    });
  });

  it("changing sensitivity, baseFrequency, Q and release while a sine plays does not click", async () => {
    const sr = 48000;
    const times = [0.8, 1.1, 1.4, 1.7, 2.0, 2.3];
    for (const [name, a, b] of [
      ["sensitivity", 0.2, 0.9],
      ["baseFrequency", 220, 400],
      ["Q", 3, 12],
      ["release", 0.1, 0.8],
    ] as const) {
      const { L } = await renderEffect((ctx) => wah(ctx, { baseFrequency: 300, octaves: 1, Q: 2 }), {
        sampleRate: sr,
        seconds: 3,
        input: [sine(300, 3, sr, 0.5)],
        configure: (e) => (e.params[name].value = a),
        steps: times.map((at, i) => ({ at, run: (e: AutoWah) => (e.params[name].value = i % 2 === 0 ? b : a) })),
      });
      const { ratio, step } = clickScore(L, times, sr);
      expect(ratio, `${name}: step ${step}`).toBeLessThan(0.3);
    }
  });
});
