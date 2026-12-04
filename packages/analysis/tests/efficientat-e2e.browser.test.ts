import { describe, expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import type { OrtModule } from "../src/index";
import { efficientAtAnalyzer } from "../src/tags";
import { ARTIFACTS, createEfficientAT } from "../src/vendor/openmirlab/efficientat/index.js";
import frontendUrl from "./fixtures/efficientat-frontend.json?url";
import labelsUrl from "./fixtures/efficientat-labels.json?url";
import midsUrl from "./fixtures/efficientat-mids.json?url";

declare const __EFFICIENTAT_MODEL__: string;

// efficientat-mn04.onnx is not in the repository: download it from huggingface.co/openmirlab/efficientat-onnx (the pinned revision of docs/analysis.md). Run with
//   EFFICIENTAT_MODEL=/abs/path/efficientat-mn04.onnx pnpm --filter @audiorective/analysis test
// The analyzer asks for the four pinned downloads (their SHA-256 pinned in the vendored entry); this test answers them with the local model and the committed
// tables, so the checksum checks run on the real bytes against the pinned hashes.
const modelPath = __EFFICIENTAT_MODEL__;
const tables: Record<string, string> = { "frontend.json": frontendUrl, "labels.json": labelsUrl, "mids.json": midsUrl };
const local: typeof fetch = (input) => {
  const url = String(input);
  const table = Object.keys(tables).find((name) => url.endsWith(name));
  return table ? fetch(tables[table]) : fetch(`/@fs${modelPath}`);
};
if (!modelPath) console.warn("efficientat e2e: EFFICIENTAT_MODEL is not set, the model tests are skipped.");

const RATE = 32000;

/** A rendered drum loop with a bass line and a chord pad, offline at 32 000 Hz: kick on every beat, snare on 2 and 4, hats on the eighths. */
async function band(seconds: number): Promise<PCMData> {
  const context = new OfflineAudioContext(1, RATE * seconds, RATE);
  const noise = context.createBuffer(1, RATE, RATE);
  const samples = noise.getChannelData(0);
  let state = 7;
  for (let i = 0; i < samples.length; i++) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    samples[i] = state / 2147483648 - 1;
  }
  const envelope = (at: number, length: number, level: number) => {
    const gain = context.createGain();
    gain.gain.setValueAtTime(level, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + length);
    gain.connect(context.destination);
    return gain;
  };
  const tone = (at: number, hz: number, length: number, level: number, type: OscillatorType) => {
    const osc = context.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(hz, at);
    osc.connect(envelope(at, length, level));
    osc.start(at);
    osc.stop(at + length + 0.05);
  };
  const hit = (at: number, type: BiquadFilterType, hz: number, length: number, level: number) => {
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = hz;
    source.connect(filter).connect(envelope(at, length, level));
    source.start(at);
    source.stop(at + length + 0.05);
  };
  const beat = 60 / 110;
  const roots = [110, 87.31, 98, 82.41];
  for (let k = 0; k * beat < seconds - 0.5; k++) {
    const t = k * beat;
    const kick = context.createOscillator();
    kick.frequency.setValueAtTime(150, t);
    kick.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    kick.connect(envelope(t, 0.28, 0.9));
    kick.start(t);
    kick.stop(t + 0.3);
    if (k % 2 === 1) hit(t, "bandpass", 1800, 0.18, 0.7);
    hit(t, "highpass", 7000, 0.04, 0.25);
    hit(t + beat / 2, "highpass", 7000, 0.04, 0.25);
    const root = roots[Math.floor(k / 4) % 4];
    tone(t, root, beat * 0.9, 0.35, "sawtooth");
    if (k % 4 === 0) for (const ratio of [2, 2.52, 3]) tone(t, root * 2 * ratio, beat * 3.8, 0.08, "triangle");
  }
  const rendered = await context.startRendering();
  return { sampleRate: RATE, channels: [rendered.getChannelData(0)] };
}

describe.skipIf(!modelPath)("EfficientAT in onnxruntime-web (EFFICIENTAT_MODEL)", () => {
  test("tags a rendered band, and matches the vendored entry on the same PCM", async () => {
    const ort = (await import("onnxruntime-web/wasm")) as unknown as OrtModule & { env: { wasm: { numThreads: number } } };
    ort.env.wasm.numThreads = 1;
    const analyzer = efficientAtAnalyzer({ ort, fetch: local });
    const reference = createEfficientAT({ ort: ort as never, fetch: local });
    for (const seconds of [10, 30]) {
      const audio = await band(seconds);
      const started = performance.now();
      const { result, native } = await analyzer.analyzeWithNative(audio);
      const took = (performance.now() - started) / 1000;
      const expected = await reference.analyze(audio.channels[0]);
      let worst = 0;
      for (let i = 0; i < 527; i++) worst = Math.max(worst, Math.abs(native.scores.data[i] - expected.scores[i]));
      for (let i = 0; i < 384; i++) worst = Math.max(worst, Math.abs(native.embedding.data[i] - expected.embedding[i]));
      console.info(
        `efficientat e2e: ${seconds} s band, top 5 ${result.tags
          .slice(0, 5)
          .map((tag) => `${tag.label} ${tag.score.toFixed(2)}`)
          .join(", ")}; max diff to the vendored entry ${worst.toExponential(2)}; ${took.toFixed(1)} s`,
      );
      expect(result.tags).toHaveLength(527);
      expect(result.vocabulary).toBe("audioset-527");
      expect(result.tags.slice(0, 5).map((tag) => tag.id)).toEqual(expected.rankedTags.slice(0, 5).map((tag) => tag.mid));
      expect(result.tags[0].id).toBe(expected.rankedTags[0].mid);
      expect(worst).toBeLessThanOrEqual(1e-5); // the upstream hosted acceptance gate is 9.5e-6 on scores
      expect(native.artifactSha256.model).toBe(ARTIFACTS.model.sha256);
      // a rendered kit with a bass and a pad is music, and the model hears that
      const music = result.tags.findIndex((tag) => tag.label === "Music");
      expect(music).toBeGreaterThanOrEqual(0);
      expect(music).toBeLessThan(10);
    }
    await analyzer.dispose();
    await reference.dispose();
  }, 300_000);
});
