import { describe, expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import { createAnalyzer, type OrtModule } from "../src/index";
import { madmomBeatsAnalyzer } from "../src/beats";
import { madmomChordsAnalyzer } from "../src/chords";
import { madmomKeyAnalyzer } from "../src/key";
import { madmomOnsetsAnalyzer } from "../src/onsets";
import { createMadmom, MODELS } from "../src/vendor/openmirlab/madmom/index.js";
import { TRIADS, progression, type Voicing } from "./chord-audio";
import { BPM, drumLoop, OFFSET } from "./drum-audio";

declare const __MADMOM_MODELS__: string;

// madmom's models are not in the repository (they are CC BY-NC-SA 4.0 weights): download the ten files of huggingface.co/openmirlab/madmom-onnx (the pinned revision of docs/analysis.md) into one
// directory. Run with
//   MADMOM_MODELS=/abs/dir pnpm --filter @audiorective/analysis test
// The analyzers ask for the pinned downloads (their SHA-256 pinned in the vendored entry); this test answers those requests from the directory, so the checksum checks run on the real bytes.
const dir = __MADMOM_MODELS__;
const local: typeof fetch = (input, init) => fetch(`/@fs${dir}/${String(input).split("/").pop()}`, init);
if (!dir) console.warn("madmom e2e: MADMOM_MODELS is not set, the model tests are skipped.");

const ACK = { acceptNoncommercialLicense: true } as const;
const RATE = 44100;
const ort = async () => {
  const module = (await import("onnxruntime-web/wasm")) as unknown as OrtModule & { env: { wasm: { numThreads: number } } };
  module.env.wasm.numThreads = 1;
  return module;
};

/** Diatonic chords not in `TRIADS`: D minor and E major. */
const DM: Voicing = { bass: 38, notes: [50, 53, 57] };
const E: Voicing = { bass: 40, notes: [52, 56, 59] };

/** Largest difference between two arrays of one length. */
function worst(a: Float32Array, b: Float32Array): number {
  expect(a.length).toBe(b.length);
  let max = 0;
  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]));
  return max;
}

describe.skipIf(!dir)("madmom in onnxruntime-web (MADMOM_MODELS)", () => {
  test("key: a rendered A minor passage and a C major passage come back right, and match the vendored entry on the same PCM", async () => {
    const runtime = await ort();
    const analyzer = madmomKeyAnalyzer({ ...ACK, ort: runtime, fetch: local });
    const reference = createMadmom({ ort: runtime as never, task: "key", fetch: local });
    const passages = {
      "A minor": await progression([TRIADS["A:min"], DM, E, TRIADS["A:min"]], 4, RATE),
      "C major": await progression([TRIADS["C:maj"], TRIADS["F:maj"], TRIADS["G:maj"], TRIADS["C:maj"]], 4, RATE),
      "C major, 60 s": await progression(
        Array.from({ length: 15 }, (_, i) => [TRIADS["C:maj"], TRIADS["F:maj"], TRIADS["G:maj"], TRIADS["C:maj"]][i % 4]),
        4,
        RATE,
      ),
    };
    const expected = { "A minor": ["A", "minor"], "C major": ["C", "major"], "C major, 60 s": ["C", "major"] };
    for (const [name, audio] of Object.entries(passages)) {
      const started = performance.now();
      const { result, native } = await analyzer.analyzeWithNative(audio);
      const took = (performance.now() - started) / 1000;
      const direct = await reference.analyze(audio.channels[0]);
      console.info(
        `madmom key e2e: ${name} -> ${result.tonic} ${result.mode} (${native.key}, index ${native.keyIndex}, confidence ${result.confidence.toFixed(3)}), ${took.toFixed(1)} s`,
      );
      expect(native.key).toBe(direct.key);
      expect(native.keyIndex).toBe(direct.keyIndex);
      expect(worst(native.probabilities.data, direct.probabilities)).toBeLessThanOrEqual(1e-6);
      expect([result.tonic, result.mode]).toEqual(expected[name as keyof typeof expected]);
      expect(result.scores).toHaveLength(24);
    }
    await analyzer.dispose();
    await reference.dispose();
  }, 300_000);

  test("onsets: finds the hits of a rendered drum loop (30 s and 120 s) and matches the vendored entry on the same PCM", async () => {
    const runtime = await ort();
    const analyzer = madmomOnsetsAnalyzer({ ...ACK, ort: runtime, fetch: local });
    const reference = createMadmom({ ort: runtime as never, task: "onsets", fetch: local });
    for (const seconds of [30, 120]) {
      const { audio, truth } = await drumLoop(seconds);
      const started = performance.now();
      const { result, native } = await analyzer.analyzeWithNative(audio);
      const took = (performance.now() - started) / 1000;
      const direct = await reference.analyze(audio.channels[0]);
      const near = truth.filter((u) => result.times.some((t) => Math.abs(t - u) <= 0.05)).length / truth.length;
      console.info(
        `madmom onsets e2e: ${seconds} s drum loop, ${result.times.length} onsets (${truth.length} beats, found ${near.toFixed(2)}), ${took.toFixed(1)} s`,
      );
      expect(native.onsets).toEqual(direct.onsets);
      expect(worst(native.activations.data, direct.activations)).toBeLessThanOrEqual(1e-6);
      expect(result.times.every((t) => t <= seconds)).toBe(true);
      expect(near).toBeGreaterThan(0.9);
    }
    await analyzer.dispose();
    await reference.dispose();
  }, 600_000);

  test("chords: labels a rendered C - Am - F - G progression in the majmin-25 vocabulary, and a minute of it matches the vendored entry", async () => {
    const runtime = await ort();
    const analyzer = madmomChordsAnalyzer({ ...ACK, ort: runtime, fetch: local });
    const reference = createMadmom({ ort: runtime as never, task: "chords", fetch: local });
    const names = ["C:maj", "A:min", "F:maj", "G:maj"] as const;
    for (const count of [4, 20]) {
      const audio = await progression(
        Array.from({ length: count }, (_, i) => TRIADS[names[i % 4]]),
        3,
        RATE,
      );
      const started = performance.now();
      const { result, native } = await analyzer.analyzeWithNative(audio);
      const took = (performance.now() - started) / 1000;
      const direct = await reference.analyze(audio.channels[0]);
      console.info(
        `madmom chords e2e: ${count * 3} s, ${result.segments.length} segments in ${took.toFixed(1)} s, first ${result.segments
          .slice(0, 5)
          .map((s) => `${s.label} ${s.start.toFixed(1)}-${s.end.toFixed(1)}`)
          .join(", ")}`,
      );
      expect(native.chords).toEqual(direct.chords);
      expect(worst(native.chroma.data, direct.chroma)).toBeLessThanOrEqual(1e-6);
      expect(result.vocabulary).toBe("majmin-25");
      const at = (time: number) => result.segments.find((s) => s.start <= time && time < s.end)?.label;
      expect(Array.from({ length: count }, (_, i) => at(i * 3 + 1.5))).toEqual(Array.from({ length: count }, (_, i) => names[i % 4]));
      expect(result.segments.at(-1)!.end).toBe(count * 3);
      expect(native.chords.at(-1)!.end).toBeGreaterThanOrEqual(count * 3);
    }
    await analyzer.dispose();
    await reference.dispose();
  }, 600_000);

  test("beats: tracks a rendered 100 BPM drum loop (30 s and 120 s) and matches the vendored entry on the same PCM", async () => {
    const runtime = await ort();
    const analyzer = madmomBeatsAnalyzer({ ...ACK, ort: runtime, fetch: local });
    const reference = createMadmom({ ort: runtime as never, task: "downbeats", fetch: local });
    for (const seconds of [30, 120]) {
      const { audio, truth } = await drumLoop(seconds);
      const started = performance.now();
      const { result, native } = await analyzer.analyzeWithNative(audio);
      const took = (performance.now() - started) / 1000;
      const direct = await reference.analyze(audio.channels[0]);
      const near = truth.filter((u) => result.beats.some((t) => Math.abs(t - u) <= 0.07)).length / truth.length;
      console.info(
        `madmom beats e2e: ${seconds} s at ${BPM} BPM (first beat ${OFFSET} s), ${result.beats.length} beats, ${result.downbeats!.length} downbeats, bpm ${result.bpm?.toFixed(1)}, found ${near.toFixed(2)}, ${took.toFixed(1)} s`,
      );
      expect(native.beats).toEqual(direct.beats);
      expect(native.downbeats).toEqual(direct.downbeats);
      expect(worst(native.activations.data, direct.activations)).toBeLessThanOrEqual(1e-6);
      // The loop has a hat on every eighth, and madmom's DBN follows them at twice the tempo (it reported 200 BPM on both lengths); the quarter-note tempo is the octave candidate.
      expect(result.tempoCandidates!.some((c) => Math.abs(c.bpm - BPM) < 3)).toBe(true);
      expect([BPM, 2 * BPM].some((tempo) => Math.abs(result.bpm! - tempo) < 3)).toBe(true);
      expect(near).toBeGreaterThan(0.9);
      expect(result.beats.every((t) => t <= seconds)).toBe(true);
    }
    await analyzer.dispose();
    await reference.dispose();
  }, 600_000);

  test("createAnalyzer builds each madmom id with the acknowledgement and the pinned files are what the vendored entry names", async () => {
    const runtime = await ort();
    expect(Object.values(MODELS).every((files) => Object.values(files).every((asset) => /^[0-9a-f]{64}$/.test(asset.sha256)))).toBe(true);
    const audio: PCMData = (await drumLoop(8)).audio;
    for (const id of ["onsets/madmom", "beats/madmom", "key/madmom", "chords/madmom"] as const) {
      const built = await createAnalyzer(id, { ...ACK, ort: runtime, fetch: local });
      expect(built.info).toMatchObject({ id, commercialUse: false, license: "CC-BY-NC-SA-4.0", minSeconds: 6 });
      await expect(built(audio)).resolves.toBeTruthy();
      await built.dispose();
    }
  }, 300_000);
});
