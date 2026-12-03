import { describe, expect, it } from "vitest";
import { Filter } from "../src";

/** RMS of a rendered sine through `build`, steady-state (skip the first half). */
async function rmsThrough(freq: number, build: (ctx: OfflineAudioContext) => Filter): Promise<number> {
  const ctx = new OfflineAudioContext(1, 44100, 44100);
  const fx = build(ctx);
  const osc = new OscillatorNode(ctx, { frequency: freq });
  osc.connect(fx.input);
  fx.output.connect(ctx.destination);
  osc.start();
  const d = (await ctx.startRendering()).getChannelData(0);
  let sum = 0;
  const from = d.length / 2;
  for (let i = from; i < d.length; i++) sum += d[i]! * d[i]!;
  return Math.sqrt(sum / (d.length - from));
}
const db = (a: number, b: number) => 20 * Math.log10(a / b);

describe("Filter", () => {
  it("lowpass at 1 kHz passes 100 Hz and attenuates 4 kHz by ≥ 12 dB per stage", async () => {
    const pass = await rmsThrough(100, (ctx) => new Filter(ctx, { frequency: 1000, type: "lowpass" }));
    const cut12 = await rmsThrough(4000, (ctx) => new Filter(ctx, { frequency: 1000, type: "lowpass", rolloff: -12 }));
    const cut24 = await rmsThrough(4000, (ctx) => new Filter(ctx, { frequency: 1000, type: "lowpass", rolloff: -24 }));
    expect(db(pass, Math.SQRT1_2)).toBeGreaterThan(-1);
    expect(db(cut12, Math.SQRT1_2)).toBeLessThan(-20);
    expect(db(cut24, Math.SQRT1_2)).toBeLessThan(db(cut12, Math.SQRT1_2) - 15);
  });
  it("type switches live and frequency ramps are honoured", async () => {
    const hp = await rmsThrough(100, (ctx) => {
      const f = new Filter(ctx, { frequency: 1000 });
      f.params.type.value = "highpass";
      return f;
    });
    expect(db(hp, Math.SQRT1_2)).toBeLessThan(-30);
    const ramped = await rmsThrough(4000, (ctx) => {
      const f = new Filter(ctx, { frequency: 200, type: "lowpass" });
      f.params.frequency.linearRampToValueAtTime(20000, 0.4); // fully open before the measured half
      return f;
    });
    expect(db(ramped, Math.SQRT1_2)).toBeGreaterThan(-1);
  });
  it.each([-12, -24, -48] as const)("reads the rendered wet/dry response at %d dB/octave", async (rolloff) => {
    const hz = 1200;
    const frequencies = Float32Array.of(hz);
    const magnitudes = new Float32Array(1);
    const phases = new Float32Array(1);
    let mixed = 0;
    const actual = await rmsThrough(hz, (ctx) => {
      const filter = new Filter(ctx, { frequency: hz, Q: 0.7, rolloff });
      filter.getFrequencyResponse(frequencies, magnitudes, phases);
      expect(magnitudes[0]).toBeGreaterThan(0);
      filter.params.wet.value = 0;
      filter.getFrequencyResponse(frequencies, magnitudes, phases);
      expect(magnitudes[0]).toBe(1);
      expect(phases[0]).toBeCloseTo(0, 7);
      filter.params.wet.value = 0.5;
      filter.getFrequencyResponse(frequencies, magnitudes, phases);
      expect(Number.isFinite(phases[0])).toBe(true);
      mixed = magnitudes[0];
      return filter;
    });
    expect(actual / Math.SQRT1_2).toBeCloseTo(mixed, 4);
  });
});

describe("Filter Q", () => {
  const BUTTERWORTH_DB = 20 * Math.log10(Math.SQRT1_2); // -3.0103: the lowpass/highpass Q (in dB) of a Butterworth stage

  /** Level of a sine through a lowpass and a highpass at the same cutoff summed, relative to the sine itself, in dB. */
  async function crossoverSumDb(hz: number, cutoff: number, Q: number): Promise<number> {
    const ctx = new OfflineAudioContext(1, 44100, 44100);
    const lp = new Filter(ctx, { frequency: cutoff, type: "lowpass", rolloff: -24, Q });
    const hp = new Filter(ctx, { frequency: cutoff, type: "highpass", rolloff: -24, Q });
    const osc = new OscillatorNode(ctx, { frequency: hz });
    osc.connect(lp.input);
    osc.connect(hp.input);
    lp.output.connect(ctx.destination);
    hp.output.connect(ctx.destination);
    osc.start();
    const d = (await ctx.startRendering()).getChannelData(0);
    let sum = 0;
    for (let i = d.length / 2; i < d.length; i++) sum += d[i]! * d[i]!;
    return db(Math.sqrt(sum / (d.length / 2)), Math.SQRT1_2);
  }

  it("accepts negative dB values and keeps the default", () => {
    const ctx = new OfflineAudioContext(1, 128, 44100);
    const f = new Filter(ctx);
    expect(f.params.Q.value).toBe(1);
    f.params.Q.value = -40;
    expect(f.params.Q.value).toBe(-40);
    expect(f.params.Q.min).toBe(-40);
  });

  it("a lowpass and highpass pair at -3.01 dB, -24 dB/oct, sums flat within 0.1 dB (an LR4 crossover)", async () => {
    for (const hz of [50, 200, 500, 800, 1000, 1250, 2000, 5000, 12000]) {
      expect(Math.abs(await crossoverSumDb(hz, 1000, BUTTERWORTH_DB)), `${hz} Hz`).toBeLessThan(0.1);
    }
  });

  it("the default Q of 1 dB is not flat, which is why the minimum had to drop", async () => {
    expect(Math.abs(await crossoverSumDb(1000, 1000, 1))).toBeGreaterThan(0.1);
  });

  it.each([
    ["bandpass", 1, 1],
    ["allpass", 1, 1],
    ["notch", 0, 0],
    ["peaking", 10 ** (6 / 20), 10 ** (6 / 20)],
  ] as const)("a negative Q on %s is degenerate but finite: flat gain %d across the band", (type, atCutoff, away) => {
    const ctx = new OfflineAudioContext(1, 128, 44100);
    const f = new Filter(ctx, { type, frequency: 1000, Q: -10, gain: 6 });
    const hz = Float32Array.of(100, 1000, 8000);
    const mags = new Float32Array(3);
    f.getFrequencyResponse(hz, mags, new Float32Array(3));
    expect([...mags].every(Number.isFinite)).toBe(true);
    expect(mags[0]).toBeCloseTo(away, 2);
    expect(mags[1]).toBeCloseTo(atCutoff, 2);
    expect(mags[2]).toBeCloseTo(away, 2);
  });
});
