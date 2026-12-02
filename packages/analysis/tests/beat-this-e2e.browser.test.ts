import { describe, expect, test } from "vitest";
import { chunkInput } from "../src/beat-this/frames";
import { logMelSpectrogram, MEL_BANDS } from "../src/beat-this/mel";
import { beatThisAnalyzer, type BeatThisOrt } from "../src/beat-this";
import reference from "./fixtures/beat-this-reference.json";

declare const __BEAT_THIS_MODEL__: string;

// A converted small0 model is not in the repository (docs/analysis.md, "Beat This!"). Run with
//   BEAT_THIS_MODEL=/abs/path/beat_this_small0.onnx pnpm --filter @audiorective/analysis test
const modelPath = __BEAT_THIS_MODEL__;
const modelUrl = `/@fs${modelPath}`;
if (!modelPath) console.warn("beat-this e2e: BEAT_THIS_MODEL is not set, the model tests are skipped.");

const BPM = 100;
const OFFSET = 0.5;
const SECONDS = 30;

/** A drum loop rendered offline: kick on every beat, snare on 2 and 4, closed hat on every eighth. Beat k is at OFFSET + k * 60 / BPM. */
async function drumLoop(): Promise<AudioBuffer> {
  const rate = 44100;
  const context = new OfflineAudioContext(1, rate * SECONDS, rate);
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
  for (let k = 0; OFFSET + k * beat < SECONDS - 0.5; k++) {
    const t = OFFSET + k * beat;
    kick(t);
    if (k % 2 === 1) noiseHit(t, "bandpass", 1800, 0.18, 0.8);
    noiseHit(t, "highpass", 7000, 0.04, 0.3);
    noiseHit(t + beat / 2, "highpass", 7000, 0.04, 0.3);
  }
  return context.startRendering();
}

const fMeasure = (found: readonly number[], truth: readonly number[], tolerance = 0.07) => {
  const hits = found.filter((t) => truth.some((u) => Math.abs(t - u) <= tolerance)).length;
  const precision = hits / Math.max(found.length, 1);
  const recall = truth.filter((u) => found.some((t) => Math.abs(t - u) <= tolerance)).length / truth.length;
  return precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
};

describe.skipIf(!modelPath)("Beat This! small0 in onnxruntime-web (BEAT_THIS_MODEL)", () => {
  test("beats a rendered drum loop: tempo and beat F-measure against the grid", async () => {
    const ort = (await import("onnxruntime-web/wasm")) as unknown as BeatThisOrt & { env: { wasm: { numThreads: number } } };
    ort.env.wasm.numThreads = 1;
    const buffer = await drumLoop();
    const audio = { sampleRate: buffer.sampleRate, channels: [buffer.getChannelData(0)] };
    const analyze = beatThisAnalyzer({ modelUrl, ort });
    const started = performance.now();
    const result = await analyze(audio);
    const seconds = (performance.now() - started) / 1000;
    const truth = Array.from({ length: Math.floor((SECONDS - 0.5 - OFFSET) / (60 / BPM)) }, (_, k) => OFFSET + k * (60 / BPM));
    const f = fMeasure(result.beats, truth);
    console.info(
      `beat-this e2e: ${result.beats.length} beats (truth ${truth.length}), F ${f.toFixed(3)}, bpm ${result.bpm?.toFixed(2)}, candidates ${JSON.stringify(result.tempoCandidates?.map((c) => [Math.round(c.bpm * 10) / 10, c.weight]))}, first beats ${result.beats.slice(0, 4).map((t) => t.toFixed(2))} vs ${truth.slice(0, 4).map((t) => t.toFixed(2))}, ${seconds.toFixed(1)} s`,
    );
    expect(f).toBeGreaterThan(0.9);
    expect(Math.abs((result.bpm ?? 0) - BPM) / BPM).toBeLessThan(0.02);
    expect(result.tempoCandidates?.some((c) => Math.abs(c.bpm - BPM * 2) / (BPM * 2) < 0.03)).toBe(true);
    expect(result.downbeats?.length).toBeGreaterThan(5);
    await analyze.dispose();
  }, 120_000);

  test("the logits of the model match the Python reference on the fixture signal", async () => {
    const ort = (await import("onnxruntime-web/wasm")) as unknown as BeatThisOrt & { env: { wasm: { numThreads: number } } };
    ort.env.wasm.numThreads = 1;
    const bytes = new Uint8Array(await (await fetch(modelUrl)).arrayBuffer());
    const session = await ort.InferenceSession.create(bytes);
    const signal = new Float32Array(33075);
    let state = 12345;
    for (let i = 0; i < signal.length; i++) {
      const t = i / 22050;
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      signal[i] =
        0.3 * Math.sin(2 * Math.PI * 220 * t) +
        0.2 * Math.sin(2 * Math.PI * 3150 * t + 0.5) +
        0.5 * Math.exp(-60 * (t % 0.5)) * Math.sin(2 * Math.PI * 1800 * t) +
        0.1 * (state / 4294967296 - 0.5);
    }
    const spect = logMelSpectrogram(signal);
    const { rows, data } = chunkInput(spect, reference.frames, -6);
    const out = await session.run({ spect: new ort.Tensor("float32", data, [1, rows, MEL_BANDS]) as never });
    const beat = Array.from(out.beat.data).slice(6, 6 + reference.frames);
    let worst = 0;
    beat.forEach((v, i) => (worst = Math.max(worst, Math.abs(v - reference.small0Logits.beat[i]))));
    console.info(`beat-this e2e: small0 beat logits vs PyTorch on ${beat.length} frames, max |diff| ${worst.toExponential(2)}`);
    expect(worst).toBeLessThan(0.02);
  }, 60_000);
});
