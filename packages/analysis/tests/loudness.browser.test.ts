import { describe, expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import { AnalysisResultError, normalizeAnalysis } from "../src/index";
import { loudnessAnalyzer, measureLoudness } from "../src/loudness";

const sine = (seconds: number, rate: number, frequency: number, amplitude: number, phase = 0) =>
  Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amplitude * Math.sin((2 * Math.PI * frequency * i) / rate + phase));
const db = (amplitude: number) => 20 * Math.log10(amplitude);
const pcm = (rate: number, ...channels: Float32Array[]): PCMData => ({ sampleRate: rate, channels });

describe("integrated loudness, BS.1770-4", () => {
  test.each([44_100, 48_000, 96_000])("a 997 Hz sine at 0 dBFS on one channel reads -3.01 LUFS at %i Hz", (rate) => {
    expect(measureLoudness(pcm(rate, sine(5, rate, 997, 1))).integratedLUFS).toBeCloseTo(-3.01, 1);
  });

  test.each([44_100, 48_000])("a 997 Hz sine at -20 dBFS reads -23.01 LUFS at %i Hz", (rate) => {
    expect(measureLoudness(pcm(rate, sine(5, rate, 997, 0.1))).integratedLUFS).toBeCloseTo(-23.01, 1);
  });

  test.each([44_100, 48_000, 96_000])("the EBU stereo reference tone (1 kHz, -23 dBFS on both channels) reads -23 LUFS at %i Hz", (rate) => {
    const tone = sine(5, rate, 1000, 10 ** (-23 / 20));
    expect(measureLoudness(pcm(rate, tone, tone)).integratedLUFS).toBeCloseTo(-23, 1);
  });

  test("the same tone on two channels is 3 LU louder than on one", () => {
    const tone = sine(5, 48_000, 997, 0.1);
    const mono = measureLoudness(pcm(48_000, tone)).integratedLUFS!;
    expect(measureLoudness(pcm(48_000, tone, tone)).integratedLUFS! - mono).toBeCloseTo(3.01, 2);
  });

  test("the absolute and relative gates drop silence and a much quieter passage", () => {
    const rate = 48_000;
    const tone = sine(2, rate, 997, 0.1);
    const gapped = new Float32Array(rate * 6);
    gapped.set(tone, 0);
    gapped.set(tone, rate * 4);
    expect(measureLoudness(pcm(rate, gapped)).integratedLUFS).toBeCloseTo(-23.01, 0);
    const quietTail = new Float32Array(rate * 10);
    quietTail.set(sine(5, rate, 997, 0.1), 0);
    quietTail.set(sine(5, rate, 997, 0.1 * 10 ** (-15 / 20)), rate * 5); // 15 LU lower: below the relative gate
    expect(measureLoudness(pcm(rate, quietTail)).integratedLUFS).toBeCloseTo(-23.01, 0);
  });

  test("silence and audio shorter than one 400 ms block have no loudness", () => {
    expect(measureLoudness(pcm(48_000, new Float32Array(48_000))).integratedLUFS).toBeNull();
    expect(measureLoudness(pcm(48_000, sine(0.3, 48_000, 997, 0.5))).integratedLUFS).toBeNull();
  });
});

describe("peaks", () => {
  test("silence has neither a sample peak nor a true peak", () => {
    expect(measureLoudness(pcm(48_000, new Float32Array(100)))).toEqual({ integratedLUFS: null, truePeakDbTP: null, samplePeakDbFS: null });
    expect(measureLoudness(pcm(48_000, new Float32Array(0)))).toEqual({ integratedLUFS: null, truePeakDbTP: null, samplePeakDbFS: null });
  });

  test("the sample peak is the highest absolute sample over every channel", () => {
    const result = measureLoudness(pcm(48_000, Float32Array.of(0, -0.5, 0.25), Float32Array.of(0.1, 0.2, -0.05)));
    expect(result.samplePeakDbFS).toBeCloseTo(-6.02, 2);
  });

  test("a tone at fs/4 and 45 degrees has samples at -3 dBFS but a true peak near 0 dBTP", () => {
    const rate = 48_000;
    const tone = sine(1, rate, rate / 4, 1, Math.PI / 4); // samples are +-0.7071: the crest of the wave falls between them
    const { samplePeakDbFS, truePeakDbTP } = measureLoudness(pcm(rate, tone));
    expect(samplePeakDbFS).toBeCloseTo(db(Math.SQRT1_2), 2);
    expect(truePeakDbTP!).toBeGreaterThan(samplePeakDbFS! + 2.5);
    expect(Math.abs(truePeakDbTP!)).toBeLessThan(0.3); // the standard's filter has up to 0.2 dB ripple here
  });

  test("a tone whose crests fall on samples has equal true and sample peaks", () => {
    const rate = 48_000;
    const { samplePeakDbFS, truePeakDbTP } = measureLoudness(pcm(rate, sine(1, rate, rate / 4, 0.5, Math.PI / 2)));
    expect(samplePeakDbFS).toBeCloseTo(db(0.5), 2);
    expect(Math.abs(truePeakDbTP! - samplePeakDbFS!)).toBeLessThan(0.3);
  });

  test("the true peak is never below the sample peak, and a lone click is found", () => {
    const click = new Float32Array(200);
    click[100] = 0.8;
    const { samplePeakDbFS, truePeakDbTP } = measureLoudness(pcm(48_000, click));
    expect(truePeakDbTP!).toBeGreaterThanOrEqual(samplePeakDbFS!);
    const clickAtEnd = new Float32Array(50);
    clickAtEnd[49] = 1;
    expect(measureLoudness(pcm(48_000, clickAtEnd)).truePeakDbTP!).toBeGreaterThanOrEqual(0);
  });
});

describe("the loudness kind", () => {
  test("the analyzer returns the measurement through the gate", async () => {
    const audio = pcm(48_000, sine(5, 48_000, 997, 0.1));
    expect(await loudnessAnalyzer(audio)).toEqual(measureLoudness(audio));
    const controller = new AbortController();
    controller.abort(new Error("stop"));
    await expect(loudnessAnalyzer(audio, { signal: controller.signal })).rejects.toThrow("stop");
  });

  test("the gate returns the three levels, with null for missing ones, and drops unknown fields", () => {
    expect(normalizeAnalysis("loudness", { integratedLUFS: -14, truePeakDbTP: -1, samplePeakDbFS: -1.5, extra: 1 }, 10)).toEqual({
      integratedLUFS: -14,
      truePeakDbTP: -1,
      samplePeakDbFS: -1.5,
    });
    expect(normalizeAnalysis("loudness", { integratedLUFS: null }, 10)).toEqual({ integratedLUFS: null, truePeakDbTP: null, samplePeakDbFS: null });
    expect(normalizeAnalysis("loudness", { truePeakDbTP: 1.2 }, 10).truePeakDbTP).toBe(1.2); // a clipped signal is over 0
  });

  test.each([
    ["integratedLUFS", "loud"],
    ["truePeakDbTP", Number.NaN],
    ["samplePeakDbFS", Infinity],
  ])("the gate rejects %s = %s", (field, value) => {
    let caught: unknown;
    try {
      normalizeAnalysis("loudness", { [field]: value }, 10);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AnalysisResultError);
    expect((caught as AnalysisResultError).kind).toBe("loudness");
    expect((caught as AnalysisResultError).field).toBe(field);
  });

  test("the gate rejects a result that is not an object", () => {
    expect(() => normalizeAnalysis("loudness", [], 10)).toThrow(AnalysisResultError);
    expect(() => normalizeAnalysis("loudness", null, 10)).toThrow('Analysis result for "loudness" is invalid: result must be an object.');
  });
});
