import { describe, expect, it } from "vitest";
import { measureTone, scanClicks, analyzeCrossfade } from "../src";

const sampleRate = 48000;
const signal = (fn: (t: number) => number) => Float32Array.from({ length: sampleRate }, (_, i) => fn(i / sampleRate));
const tau = 2 * Math.PI;
const passed = { positive: true, negative: true, passed: true };

describe("exact levels", () => {
  it("reads a non-bin sine amid another tone within 0.01 dB", () => {
    const hz = 437.25;
    const y = signal((t) => 0.3 * Math.sin(tau * hz * t) + 0.5 * Math.cos(tau * 812 * t));
    const r = measureTone(y, { sampleRate, hz });
    expect(Math.abs(r.peakDbFS - 20 * Math.log10(0.3))).toBeLessThan(0.01);
    expect(r.controls).toEqual(passed);
    expect(
      measureTone(
        signal(() => 0),
        { sampleRate, hz },
      ).peakDbFS,
    ).toBe(-Infinity);
  });
  it("matches Bessel J0, J1 and J2 for both sidebands within 0.05 dB", () => {
    const y = signal((t) => Math.sin(tau * 1000.3 * t + Math.sin(tau * 123 * t)));
    for (const n of [-2, -1, 0, 1, 2]) {
      const expected = [0.7651976866, 0.4400505857, 0.1149034849][Math.abs(n)];
      const r = measureTone(y, { sampleRate, hz: 1000.3 + n * 123 });
      expect(Math.abs(20 * Math.log10(r.amplitude / expected))).toBeLessThan(0.05);
      expect(r.controls.passed).toBe(true);
    }
  });
  it("reports insufficient cycles and rejects invalid input", () => {
    const x = new Float32Array(64);
    expect(measureTone(x, { sampleRate, hz: 50 }).controls.passed).toBe(false);
    expect(() => measureTone(x, { sampleRate, hz: 24000 })).toThrow(/hz/);
    expect(() => measureTone(x.fill(NaN), { sampleRate, hz: 440 })).toThrow(/finite/);
  });
});

it("separates a hard step from a linear fade onto a steep target and an unchanged copy", () => {
  const oldOnly = signal((t) => 0.3 * Math.sin(tau * 220 * t));
  const newOnly = signal((t) => 0.5 * Math.sign(Math.cos(tau * 220 * t)));
  const options = { oldOnly, newOnly, sampleRate, startSample: 12000, durationSamples: 240 };
  const actual = oldOnly.map((x, i) => x + (newOnly[i] - x) * Math.min(1, Math.max(0, (i - 12000) / 240)));
  expect(analyzeCrossfade({ ...options, actual })).toMatchObject({ click: false, controls: passed });
  actual.set(newOnly.subarray(12000), 12000);
  expect(analyzeCrossfade({ ...options, actual })).toMatchObject({ click: true, controls: passed });
  expect(analyzeCrossfade({ ...options, newOnly: oldOnly, actual: oldOnly.slice() }).click).toBe(false);
  expect(() => analyzeCrossfade({ ...options, actual, startSample: 47999 })).toThrow(/aligned/);
});

describe("isolated edges", () => {
  const clean = signal((t) => 0.3 * Math.sin(tau * 240 * t));
  const hit = clean.map((v, i) => (i >= 24100 ? v + 0.4 : v));
  it("locates a step with and without a background and keeps the input intact", () => {
    const original = hit.slice();
    for (const options of [{}, { references: [clean, clean.slice()] }, { dry: { samples: clean, latencySamples: 0, spreadSamples: 128 } }]) {
      const r = scanClicks(hit, { sampleRate, ...options });
      expect(r.controls).toEqual(passed);
      expect(r.framesAboveThreshold).toBe(1);
      expect(r.timeSeconds).toBe((188 * 128) / sampleRate);
      expect(r.peak).toBeCloseTo(0.4, 3);
      expect(scanClicks(clean.slice(), { sampleRate, ...options }).framesAboveThreshold).toBe(0);
    }
    expect(hit).toEqual(original);
  });
  it("discounts coincident reference edges and skips startup", () => {
    expect(scanClicks(hit, { sampleRate, references: [clean, hit] }).peak).toBe(0);
    expect(scanClicks(hit, { sampleRate, startSeconds: 0.6 }).peak).toBe(0);
    expect(scanClicks(hit, { sampleRate, threshold: 0.6 }).controls).toEqual({ positive: false, negative: true, passed: false });
  });
  it("keeps an incomplete final frame out of the neighbouring reference ceiling", () => {
    const output = new Float32Array(320).fill(0.4, 200);
    const reference = new Float32Array(320).fill(0.5, 300);
    const result = scanClicks(output, { sampleRate, references: [reference] });
    expect(result.frames).toBe(2);
    expect(result.framesAboveThreshold).toBe(1);
    expect(result.peak).toBeCloseTo(0.4);
    expect(() => scanClicks(output, { sampleRate, startSeconds: 280 / sampleRate })).toThrow(/interval/);
  });
  it("rejects an empty comparison or inverted interval", () => {
    expect(() => scanClicks(hit, { sampleRate, references: [] })).toThrow(/aligned/);
    expect(() => scanClicks(hit, { sampleRate, startSeconds: 0.6, endSeconds: 0.5 })).toThrow(/interval/);
  });
});
