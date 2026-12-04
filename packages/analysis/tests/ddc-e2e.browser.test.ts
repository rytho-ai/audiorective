import { describe, expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import type { OrtModule } from "../src/index";
import { ddcOnsetsAnalyzer } from "../src/onsets";
import { createDDCOnset, MODEL } from "../src/vendor/openmirlab/ddc-onset/index.js";
import frontendUrl from "./fixtures/ddc-frontend.json?url";

declare const __DDC_MODEL__: string;

// ddc.onnx is not in the repository: download it from huggingface.co/openmirlab/ddc-onset-onnx (the pinned revision of docs/analysis.md). Run with
//   DDC_MODEL=/abs/path/ddc.onnx pnpm --filter @audiorective/analysis test
// The analyzer asks for the pinned downloads (`ddc.onnx` and `frontend.json`, their SHA-256 pinned in the vendored entry); this test answers those requests with the local
// model and the committed front-end table, so the checksum checks run on the real bytes.
const modelPath = __DDC_MODEL__;
const local: typeof fetch = (input) => (String(input).endsWith("frontend.json") ? fetch(frontendUrl) : fetch(`/@fs${modelPath}`));
if (!modelPath) console.warn("ddc e2e: DDC_MODEL is not set, the model tests are skipped.");

const BPM = 100;
const OFFSET = 0.5;

/** A drum loop rendered offline: kick on every beat, snare on 2 and 4, closed hat on every eighth. `truth` has the beats (kick and snare) and `soft` the hats between them. */
async function drumLoop(seconds: number): Promise<{ audio: PCMData; truth: number[]; soft: number[] }> {
  const rate = 44100;
  const context = new OfflineAudioContext(1, rate * seconds, rate);
  const noise = context.createBuffer(1, rate, rate);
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
  const kick = (at: number) => {
    const osc = context.createOscillator();
    osc.frequency.setValueAtTime(150, at);
    osc.frequency.exponentialRampToValueAtTime(45, at + 0.12);
    osc.connect(envelope(at, 0.28, 0.9));
    osc.start(at);
    osc.stop(at + 0.3);
  };
  const noiseHit = (at: number, type: BiquadFilterType, frequency: number, length: number, level: number) => {
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    source.connect(filter).connect(envelope(at, length, level));
    source.start(at);
    source.stop(at + length + 0.05);
  };
  const beat = 60 / BPM;
  const truth: number[] = [];
  const soft: number[] = [];
  for (let k = 0; OFFSET + k * beat < seconds - 0.5; k++) {
    const t = OFFSET + k * beat;
    kick(t);
    if (k % 2 === 1) noiseHit(t, "bandpass", 1800, 0.18, 0.8);
    noiseHit(t, "highpass", 7000, 0.04, 0.3);
    noiseHit(t + beat / 2, "highpass", 7000, 0.04, 0.3);
    truth.push(t);
    soft.push(t + beat / 2);
  }
  const buffer = await context.startRendering();
  return { audio: { sampleRate: rate, channels: [buffer.getChannelData(0)] }, truth, soft };
}

describe.skipIf(!modelPath)("DDC in onnxruntime-web (DDC_MODEL)", () => {
  test("finds the hits of a rendered drum loop, and matches the vendored entry on the same PCM", async () => {
    const ort = (await import("onnxruntime-web/wasm")) as unknown as OrtModule & { env: { wasm: { numThreads: number } } };
    ort.env.wasm.numThreads = 1;
    const analyzer = ddcOnsetsAnalyzer({ ort, fetch: local });
    const reference = createDDCOnset({ ort, fetch: local });
    for (const seconds of [30, 120]) {
      const { audio, truth, soft } = await drumLoop(seconds);
      const started = performance.now();
      const { result, native } = await analyzer.analyzeWithNative(audio);
      const took = (performance.now() - started) / 1000;
      const expected = await reference.analyze(audio.channels[0]);
      const near = (list: readonly number[]) => list.filter((u) => result.times.some((t) => Math.abs(t - u) <= 0.05)).length / list.length;
      const precision = result.times.filter((t) => [...truth, ...soft].some((u) => Math.abs(t - u) <= 0.05)).length / result.times.length;
      let worst = 0;
      for (let i = 0; i < expected.salience.length; i++) worst = Math.max(worst, Math.abs(native.salience.data[i] - expected.salience[i]));
      console.info(
        `ddc e2e: ${seconds} s drum loop, ${result.times.length} onsets (${truth.length} kicks found ${near(truth).toFixed(2)}, ${soft.length} hats found ${near(soft).toFixed(2)}, precision ${precision.toFixed(2)}), salience max diff ${worst.toExponential(2)}, first ${result.times.slice(0, 4).map((t) => t.toFixed(2))} vs ${truth.slice(0, 4).map((t) => t.toFixed(2))}, ${took.toFixed(1)} s`,
      );
      expect(native.onsetFrames).toEqual(expected.onsetFrames);
      expect(native.onsets).toEqual(expected.onsets);
      expect(worst).toBeLessThanOrEqual(3.4e-5); // the upstream hosted acceptance gate
      expect(result.times.every((t) => t <= seconds)).toBe(true);
      expect(near(truth)).toBeGreaterThan(0.9); // the kicks and snares; the quiet hats between them are not required
      expect(precision).toBeGreaterThan(0.9);
    }
    expect(MODEL.model.url).toMatch(/ddc\.onnx$/);
    await analyzer.dispose();
    await reference.dispose();
  }, 300_000);
});
