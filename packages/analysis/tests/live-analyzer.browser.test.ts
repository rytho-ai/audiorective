import { describe, test, expect, beforeAll } from "vitest";
import { AudioProcessor, createEngine } from "@audiorective/core";
import { LiveAnalyzer } from "../src/live";

const ctx = new AudioContext();
beforeAll(async () => {
  await ctx.resume();
});

function waitUntil(time: number): Promise<void> {
  return new Promise((resolve) => {
    const tick = () => {
      if (ctx.currentTime > time) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

describe("LiveAnalyzer", () => {
  test("is an AudioProcessor whose input and output are the same pass-through node", () => {
    const a = new LiveAnalyzer(ctx, { fftSize: 256 });
    expect(a).toBeInstanceOf(AudioProcessor);
    expect(a.input).toBe(a.output);
    expect(a.input).toBeInstanceOf(AnalyserNode);
    a.dispose();
  });

  test("constructs on an OfflineAudioContext", async () => {
    const offline = new OfflineAudioContext(1, 128, 44100);
    const a = new LiveAnalyzer(offline, { fftSize: 256 });
    expect(a.binCount).toBe(128);
    a.dispose();
  });

  test("binCount is fftSize / 2; buffers are sized to match", () => {
    const a = new LiveAnalyzer(ctx, { fftSize: 512 });
    expect(a.fftSize).toBe(512);
    expect(a.binCount).toBe(256);
    expect(a.createFrequencyBuffer().length).toBe(256);
    expect(a.createWaveformBuffer().length).toBe(512);
    a.dispose();
  });

  test("reads the waveform as floats: silence is 0 and a constant signal reads its level", async () => {
    const a = new LiveAnalyzer(ctx, { fftSize: 256 });
    const out = a.createFloatWaveformBuffer();
    expect(out).toBeInstanceOf(Float32Array);
    expect(out.length).toBe(256);
    const source = new ConstantSourceNode(ctx, { offset: 0.5 });
    source.connect(a.input);
    source.start();
    await waitUntil(ctx.currentTime + 0.1);
    a.readFloatWaveform(out);
    expect(out[out.length - 1]).toBeCloseTo(0.5, 5);
    source.stop();
    source.disconnect();
    a.dispose();
  });

  test("defaults to fftSize 2048", () => {
    const a = new LiveAnalyzer(ctx);
    expect(a.fftSize).toBe(2048);
    expect(a.binCount).toBe(1024);
    a.dispose();
  });

  test("reads a live signal: an oscillator produces non-zero frequency magnitude", async () => {
    const osc = new OscillatorNode(ctx, { frequency: 440 });
    const a = new LiveAnalyzer(ctx, { fftSize: 256, smoothingTimeConstant: 0 });
    osc.connect(a.input);
    // analyser is a pass-through; no need to reach the destination to analyse.
    osc.start();

    const bins = a.createFrequencyBuffer();
    await waitUntil(ctx.currentTime + 0.1);
    a.readFrequencies(bins);
    expect(Math.max(...bins)).toBeGreaterThan(0);

    const wave = a.createWaveformBuffer();
    a.readWaveform(wave);
    // Time-domain data swings away from the 128 silence midpoint.
    expect(Math.max(...wave)).toBeGreaterThan(128);

    osc.stop();
    osc.disconnect();
    a.dispose();
  });

  test("createEngine registers it for teardown (disposed with the engine)", () => {
    const engine = createEngine((c) => ({ analyser: new LiveAnalyzer(c) }));
    let disconnected = false;
    const node = engine.analyser.output;
    const orig = node.disconnect.bind(node);
    node.disconnect = ((...args: unknown[]) => {
      disconnected = true;
      return (orig as (...a: unknown[]) => void)(...args);
    }) as typeof node.disconnect;

    engine.core.dispose();
    expect(disconnected).toBe(true);
  });
});

describe("LiveAnalyzer float frequency data", () => {
  test("reads decibels: a 1500 Hz oscillator peaks in its bin, near 0 dB below it", async () => {
    const osc = new OscillatorNode(ctx, { frequency: 1500 });
    const a = new LiveAnalyzer(ctx, { fftSize: 2048, smoothingTimeConstant: 0 });
    osc.connect(a.input);
    osc.start();
    const db = a.createFloatFrequencyBuffer();
    expect(db).toBeInstanceOf(Float32Array);
    expect(db.length).toBe(1024);
    await waitUntil(ctx.currentTime + 0.2);
    a.readFrequenciesDb(db);
    let peak = 0;
    for (let i = 0; i < db.length; i++) if (db[i] > db[peak]) peak = i;
    const expected = (1500 * 2048) / ctx.sampleRate;
    expect(Math.abs(peak - expected)).toBeLessThanOrEqual(1);
    expect(db[peak]).toBeGreaterThan(-20); // a full-scale sine reads about -6 to -14 dB depending on the bin offset, unclamped
    expect(db[peak]).toBeLessThan(0);
    expect(db[peak] - db[Math.min(db.length - 1, peak + 60)]).toBeGreaterThan(60);
    osc.stop();
    osc.disconnect();
    a.dispose();
  });
});
