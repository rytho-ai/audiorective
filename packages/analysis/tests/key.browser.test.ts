import { describe, expect, test } from "vitest";
import { AnalysisResultError, httpAnalyzer, normalizeAnalysis, staticAnalyzer, type KeyResult, type PCMData } from "../src/index";
import { dspKeyAnalyzer as keyAnalyzer } from "../src/key";

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

/** A chord progression rendered with a few harmonics per note: `chords` are semitone offsets from the tonic, one chord per bar. */
function progression(tonic: number, chords: readonly (readonly number[])[], seconds: number, rate = 44100): PCMData {
  const samples = new Float32Array(Math.round(seconds * rate));
  const bar = 1.5;
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    const chord = chords[Math.floor(t / bar) % chords.length];
    const into = t % bar;
    const envelope = Math.min(1, into * 40) * Math.exp(-into * 0.8);
    let v = 0;
    for (const semitone of chord) {
      const midi = 48 + tonic + semitone;
      const f = 440 * 2 ** ((midi - 69) / 12);
      for (let h = 1; h <= 4; h++) v += (0.3 / h) * Math.sin(2 * Math.PI * f * h * t);
    }
    samples[i] = 0.1 * envelope * v;
  }
  return { sampleRate: rate, channels: [samples] };
}
const MAJOR = [
  [0, 4, 7],
  [5, 9, 12],
  [7, 11, 14],
  [0, 4, 7],
];
const MINOR = [
  [0, 3, 7],
  [5, 8, 12],
  [7, 11, 14],
  [0, 3, 7],
];

describe("keyAnalyzer", () => {
  test.each([0, 3, 6, 9, 10])("reads a major progression in %i semitones above C", async (tonic) => {
    const result = await keyAnalyzer()(progression(tonic, MAJOR, 24));
    expect(result.tonic).toBe(NAMES[tonic]);
    expect(result.mode).toBe("major");
    expect(result.confidence).toBeGreaterThan(0.3);
  });

  test.each([0, 2, 6, 9, 11])("reads a minor progression in %i semitones above C", async (tonic) => {
    const result = await keyAnalyzer()(progression(tonic, MINOR, 24));
    expect(result.tonic).toBe(NAMES[tonic]);
    expect(result.mode).toBe("minor");
  });

  test("lists the five best keys with the key first, and the result passes the gate", async () => {
    const result = await keyAnalyzer()(progression(7, MAJOR, 12));
    expect(result.scores).toHaveLength(5);
    expect(result.scores![0]).toMatchObject({ tonic: "G", mode: "major" });
    expect(normalizeAnalysis("key", result, 12)).toEqual(result);
  });

  test("a 48 kHz stereo signal and a 22.05 kHz mono one read the same key", async () => {
    const mono = progression(2, MINOR, 18, 48000);
    const stereo = { sampleRate: 48000, channels: [mono.channels[0], mono.channels[0]] };
    expect(await keyAnalyzer()(stereo)).toMatchObject({ tonic: "D", mode: "minor" });
    expect(await keyAnalyzer()(progression(2, MINOR, 18, 22050))).toMatchObject({ tonic: "D", mode: "minor" });
  });

  test("silence and empty audio have confidence 0", async () => {
    expect(await keyAnalyzer()({ sampleRate: 44100, channels: [new Float32Array(44100)] })).toEqual({ tonic: "C", mode: "major", confidence: 0 });
    expect(await keyAnalyzer()({ sampleRate: 44100, channels: [new Float32Array(0)] })).toEqual({ tonic: "C", mode: "major", confidence: 0 });
  });

  test("per-call onProgress ends at 1 and names no stage", async () => {
    const call: number[] = [];
    const stages: unknown[] = [];
    await keyAnalyzer()(progression(0, MAJOR, 20), {
      onProgress: (f, stage) => {
        call.push(f);
        stages.push(stage);
      },
    });
    expect(stages.every((stage) => stage === undefined)).toBe(true);
    expect(call.at(-1)).toBe(1);
    expect(call).toEqual([...call].sort((a, b) => a - b));
  });

  test("an aborted signal rejects with its reason, also while the analysis runs", async () => {
    const early = new AbortController();
    early.abort();
    await expect(keyAnalyzer()(progression(0, MAJOR, 4), { signal: early.signal })).rejects.toMatchObject({ name: "AbortError" });
    const controller = new AbortController();
    const pending = keyAnalyzer()(progression(0, MAJOR, 120), { signal: controller.signal });
    setTimeout(() => controller.abort(), 30);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});

const rejects = (raw: unknown, field: string, duration = 10) => {
  let caught: unknown;
  try {
    normalizeAnalysis("key", raw, duration);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(AnalysisResultError);
  expect((caught as AnalysisResultError).kind).toBe("key");
  expect((caught as AnalysisResultError).field).toBe(field);
};
const good = { tonic: "A", mode: "minor", confidence: 0.8 };

describe("the key gate", () => {
  test("accepts a key, with or without scores, and drops unknown fields", () => {
    expect(normalizeAnalysis("key", { ...good, extra: 1 }, 10)).toEqual(good);
    const scores = [
      { tonic: "A", mode: "minor", score: 0.9 },
      { tonic: "C", mode: "major", score: 0.9 },
      { tonic: "E", mode: "minor", score: -0.2 },
    ];
    expect(normalizeAnalysis("key", { ...good, scores }, 10)).toEqual({ ...good, scores });
    expect(normalizeAnalysis("key", { ...good, confidence: 0 }, 0)).toEqual({ ...good, confidence: 0 });
  });

  test.each([
    ["a non-object", 5, "result"],
    ["a flat name", { ...good, tonic: "Bb" }, "tonic"],
    ["a missing tonic", { mode: "minor", confidence: 0.5 }, "tonic"],
    ["a lower-case tonic", { ...good, tonic: "a" }, "tonic"],
    ["an unknown mode", { ...good, mode: "dorian" }, "mode"],
    ["a confidence above 1", { ...good, confidence: 1.01 }, "confidence"],
    ["a negative confidence", { ...good, confidence: -0.1 }, "confidence"],
    ["a NaN confidence", { ...good, confidence: Number.NaN }, "confidence"],
    ["a string confidence", { ...good, confidence: "0.5" }, "confidence"],
    ["scores that is not an array", { ...good, scores: {} }, "scores"],
    ["a score that is not an object", { ...good, scores: [1] }, "scores[0]"],
    ["a score with a bad tonic", { ...good, scores: [{ tonic: "H", mode: "minor", score: 1 }] }, "scores[0].tonic"],
    ["a score with a bad mode", { ...good, scores: [{ tonic: "A", mode: "x", score: 1 }] }, "scores[0].mode"],
    ["a score that is not finite", { ...good, scores: [{ tonic: "A", mode: "minor", score: Number.POSITIVE_INFINITY }] }, "scores[0].score"],
    [
      "a repeated key",
      {
        ...good,
        scores: [
          { tonic: "A", mode: "minor", score: 1 },
          { tonic: "A", mode: "minor", score: 0.5 },
        ],
      },
      "scores[1]",
    ],
    [
      "scores that increase",
      {
        ...good,
        scores: [
          { tonic: "A", mode: "minor", score: 0.5 },
          { tonic: "C", mode: "major", score: 0.6 },
        ],
      },
      "scores[1].score",
    ],
    ["a first score that is another key", { ...good, scores: [{ tonic: "C", mode: "major", score: 1 }] }, "scores[0]"],
  ])("rejects %s", (_name, raw, field) => rejects(raw, field));
});

describe("the key kind on the socket", () => {
  const audio: PCMData = { sampleRate: 8000, channels: [new Float32Array(16000)] };
  test("staticAnalyzer returns it through the gate", async () => {
    expect(await staticAnalyzer("key", good as KeyResult)(audio)).toEqual(good);
    await expect(staticAnalyzer("key", { ...good, mode: "dorian" } as unknown as KeyResult)(audio)).rejects.toBeInstanceOf(AnalysisResultError);
  });

  test("httpAnalyzer posts the audio and returns the checked key", async () => {
    const send = (async () =>
      new Response(JSON.stringify({ version: 1, kind: "key", result: { ...good, extra: true } }), { status: 200 })) as unknown as typeof fetch;
    expect(await httpAnalyzer("key", { url: "https://analysis.example/key", fetch: send })(audio)).toEqual(good);
    const wrong = (async () =>
      new Response(JSON.stringify({ version: 1, kind: "key", result: { ...good, tonic: "Bb" } }), { status: 200 })) as unknown as typeof fetch;
    await expect(httpAnalyzer("key", { url: "https://analysis.example/key", fetch: wrong })(audio)).rejects.toBeInstanceOf(AnalysisResultError);
  });
});
