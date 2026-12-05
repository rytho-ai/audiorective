import { describe, expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import type { OrtModule } from "../src/index";
import { lvChordiaAnalyzer } from "../src/chords";
import { ARTIFACTS, createLVChordia } from "../src/vendor/openmirlab/lv-chordia/index.js";
import { TRIADS, progression } from "./chord-audio";
import chordsUrl from "./fixtures/lv-chordia-chords.json?url";
import manifestUrl from "./fixtures/lv-chordia-dsp-manifest.json?url";

const PLAN_URLS = import.meta.glob("./fixtures/lv-chordia-dsp/*", { query: "?url", import: "default", eager: true }) as Record<string, string>;

declare const __LV_MODEL__: string;

// lv_chordia.onnx is not in the repository: download it from huggingface.co/openmirlab/lv-chordia-onnx (the pinned revision of docs/analysis.md). Run with
//   LV_MODEL=/abs/path/lv_chordia.onnx pnpm --filter @audiorective/analysis test
// The analyzer asks for the pinned downloads (their SHA-256 pinned in the vendored entry); this test answers the model, the chord table and the tuning index from
// local files and lets the tuning plan the audio selects (a 38 to 40 KB file, 100 of them; the plans the rendered chords below select are committed) come from the pinned Hugging Face revision when it is another one, so the checksum checks run on the real bytes.
const modelPath = __LV_MODEL__;
const local: typeof fetch = (input, init) => {
  const url = String(input);
  if (url === ARTIFACTS.model.url) return fetch(`/@fs${modelPath}`, init);
  if (url === ARTIFACTS.chords.url) return fetch(chordsUrl, init);
  if (url === ARTIFACTS.dspIndex.url) return fetch(manifestUrl, init);
  const plan = /\/dsp\/(plan-\d+\.(?:json|bin))$/.exec(url)?.[1];
  if (plan && PLAN_URLS[`./fixtures/lv-chordia-dsp/${plan}`]) return fetch(PLAN_URLS[`./fixtures/lv-chordia-dsp/${plan}`], init);
  return fetch(input, init);
};
if (!modelPath) console.warn("lv-chordia e2e: LV_MODEL is not set, the model tests are skipped.");

const RATE = 22050;
const ort = async () => {
  const module = (await import("onnxruntime-web/wasm")) as unknown as OrtModule & { env: { wasm: { numThreads: number } } };
  module.env.wasm.numThreads = 1;
  return module;
};

describe.skipIf(!modelPath)("LV-Chordia in onnxruntime-web (LV_MODEL)", () => {
  test("labels a rendered C - Am - F - G progression, and matches the vendored entry on the same PCM", async () => {
    const runtime = await ort();
    const analyzer = lvChordiaAnalyzer({ ort: runtime, fetch: local });
    const reference = createLVChordia({ ort: runtime as never, fetch: local });
    const chords = ["C:maj", "A:min", "F:maj", "G:maj"] as const;
    const audio = await progression(
      chords.map((name) => TRIADS[name]),
      3,
    );
    const started = performance.now();
    const { result, native } = await analyzer.analyzeWithNative(audio);
    const took = (performance.now() - started) / 1000;
    const expected = await reference.analyze(audio.channels[0]);
    console.info(
      `lv-chordia e2e: ${result.segments.length} segments in ${took.toFixed(1)} s: ${result.segments
        .map((s) => `${s.label} ${s.start.toFixed(2)}-${s.end.toFixed(2)}`)
        .join(", ")}`,
    );
    expect(native.rawChords).toEqual(expected.rawChords);
    expect(result.vocabulary).toBe("lv-301");
    // what the label is at the middle of each 3 s chord
    const at = (time: number) => result.segments.find((s) => s.start <= time && time < s.end)?.label;
    expect([1.5, 4.5, 7.5, 10.5].map(at)).toEqual([...chords]);
    await analyzer.dispose();
    await reference.dispose();
  }, 300_000);

  test("a longer signal (a minute of the same progression) matches the vendored entry and the cut is the only difference to native()", async () => {
    const runtime = await ort();
    const analyzer = lvChordiaAnalyzer({ ort: runtime, fetch: local });
    const reference = createLVChordia({ ort: runtime as never, fetch: local });
    const names = ["C:maj", "A:min", "F:maj", "G:maj"] as const;
    const audio = await progression(
      Array.from({ length: 20 }, (_, i) => TRIADS[names[i % 4]]),
      3,
    );
    const started = performance.now();
    const { result, native } = await analyzer.analyzeWithNative(audio);
    const took = (performance.now() - started) / 1000;
    const expected = await reference.analyze(audio.channels[0]);
    console.info(`lv-chordia e2e: 60 s progression, ${result.segments.length} segments in ${took.toFixed(1)} s`);
    expect(native.rawChords).toEqual(expected.rawChords);
    for (const head of ["triad", "bass", "seventh", "ninth", "eleventh", "thirteenth"] as const) {
      expect(native.probabilities[head].data).toEqual(expected.probabilities[head]);
    }
    expect(result.segments.at(-1)!.end).toBe(60);
    expect(result.segments.at(-1)!.label).toBe("G:maj");
    expect(result.segments.at(-1)!.start).toBe(native.rawChords.at(-1)![0]);
    expect(native.analyzedDurationSeconds).toBeGreaterThan(60);
    expect(native.rawChords.at(-1)![1]).toBe(native.analyzedDurationSeconds);
    await analyzer.dispose();
    await reference.dispose();
  }, 600_000);

  // The upstream release notes record that silence and very quiet input still differ numerically from the Python reference (their final chord lists match) and that a flat-spectrum impulse
  // has an automatic-tuning round-off edge. There is no reference here to compare against, so these pin only what the socket returns for them today, with no numeric claim about the probabilities.
  test("silence and an impulse come back as no chord; a very quiet progression is still read", async () => {
    const runtime = await ort();
    const analyzer = lvChordiaAnalyzer({ ort: runtime, fetch: local });
    const audio = await progression([TRIADS["C:maj"], TRIADS["A:min"]], 3);
    const quiet: PCMData = { sampleRate: RATE, channels: [audio.channels[0].map((x) => x * 1e-5)] };
    const silence: PCMData = { sampleRate: RATE, channels: [new Float32Array(RATE * 6)] };
    const impulse: PCMData = { sampleRate: RATE, channels: [Float32Array.from({ length: RATE * 6 }, (_, i) => (i === 1000 ? 1 : 0))] };
    expect(await analyzer(silence)).toEqual({ segments: [{ start: 0, end: 6, label: "N" }], vocabulary: "lv-301" });
    expect(await analyzer(impulse)).toEqual({ segments: [{ start: 0, end: 6, label: "N" }], vocabulary: "lv-301" });
    const labels = (await analyzer(quiet)).segments.map((s) => s.label).filter((label) => label !== "N");
    expect(labels).toEqual(["C:maj", "A:min"]);
    await analyzer.dispose();
  }, 300_000);
});
