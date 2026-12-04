import { expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import type { OrtModule } from "../src/index";
import { skeyAnalyzer } from "../src/key";
import modelUrl from "./fixtures/skey.onnx?url";

// The pinned S-KEY model (328 KB, MIT, openmirlab/skey-onnx) is committed as tests/fixtures/skey.onnx, so this test needs no setup. It is passed as a custom model
// with the checksum of the pinned file, so the analyzer verifies the committed bytes.
const SKEY_SHA256 = "3255ada85908d37cc7ba2820e03637cab66558e5748f17542cefb7c9074fea88";
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

/** A chord progression with a few harmonics per note, one chord per 1.5 s; `chords` are semitone offsets from the tonic. */
function progression(tonic: number, chords: readonly (readonly number[])[], seconds: number, rate: number): PCMData {
  const samples = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    const chord = chords[Math.floor(t / 1.5) % chords.length];
    const into = t % 1.5;
    const envelope = Math.min(1, into * 40) * Math.exp(-into * 0.8);
    let v = 0;
    for (const semitone of chord) {
      const f = 440 * 2 ** ((48 + tonic + semitone - 69) / 12);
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

test("S-KEY in onnxruntime-web reads rendered chord progressions", async () => {
  const ort = (await import("onnxruntime-web/wasm")) as unknown as OrtModule & { env: { wasm: { numThreads: number } } };
  ort.env.wasm.numThreads = 1;
  const analyze = skeyAnalyzer({ modelUrl, modelSha256: SKEY_SHA256, ort });
  const cases: [number, "major" | "minor", number][] = [
    [0, "major", 44100],
    [7, "major", 48000],
    [9, "minor", 44100],
    [2, "minor", 22050],
  ];
  let right = 0;
  for (const [tonic, mode, rate] of cases) {
    const started = performance.now();
    const result = await analyze(progression(tonic, mode === "major" ? MAJOR : MINOR, 30, rate));
    const seconds = (performance.now() - started) / 1000;
    console.info(
      `skey e2e: ${NAMES[tonic]} ${mode} at ${rate} Hz -> ${result.tonic} ${result.mode}, confidence ${result.confidence.toFixed(2)}, ${seconds.toFixed(2)} s`,
    );
    expect(result.scores).toHaveLength(24);
    if (result.tonic === NAMES[tonic] && result.mode === mode) right++;
  }
  expect(right).toBeGreaterThanOrEqual(3);
  await analyze.dispose();
}, 120_000);
