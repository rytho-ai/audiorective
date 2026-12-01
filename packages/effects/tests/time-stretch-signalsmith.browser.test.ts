import { afterEach, describe, expect, test } from "vitest";
import { TimeStretch, type TimeStretchAnchor } from "../src/TimeStretch";

const sr = 44100;
const processors: TimeStretch[] = [];
async function signalsmith(): Promise<TimeStretch> {
  const instance = await TimeStretch.load();
  processors.push(instance);
  return instance;
}
afterEach(() => {
  for (const instance of processors.splice(0)) instance.dispose();
});

function buffer(channels: Float32Array[]): AudioBuffer {
  const out = new AudioBuffer({ length: channels[0]!.length, numberOfChannels: channels.length, sampleRate: sr });
  channels.forEach((channel, c) => out.copyToChannel(channel as Float32Array<ArrayBuffer>, c));
  return out;
}

/** Segment boundaries in source seconds and each segment's output/input ratio -> anchors and the overall ratio. */
function plan(duration: number, bounds: number[], ratios: number[]) {
  const edges = [0, ...bounds, duration];
  let output = 0;
  const anchors: TimeStretchAnchor[] = [];
  edges.slice(1).forEach((edge, i) => {
    output += Math.round((edge - edges[i]!) * sr * ratios[i]!);
    if (i < bounds.length) anchors.push({ sourceFrame: Math.round(edge * sr), outputFrame: output });
  });
  return { anchors, ratio: output / (duration * sr), outputFrames: output };
}

/** Quiet noise-free silence with a loud 2 ms 3 kHz burst centred on each given second. */
function clicks(duration: number, at: number[]): Float32Array {
  const x = new Float32Array(Math.round(duration * sr));
  const half = Math.round(0.001 * sr);
  for (const t of at)
    for (let i = -half; i < half; i++)
      x[Math.round(t * sr) + i] = 0.9 * (0.5 + 0.5 * Math.cos((Math.PI * i) / half)) * Math.sin((2 * Math.PI * 3000 * i) / sr);
  return x;
}

/** Position (frames) of the 0.5 ms energy peak within +-120 ms of `frame`. */
function peakNear(x: Float32Array, frame: number): number {
  const w = Math.round(0.12 * sr);
  const sm = Math.round(0.0005 * sr);
  const lo = Math.max(0, frame - w);
  const hi = Math.min(x.length - sm - 1, frame + w);
  let acc = 0;
  for (let i = lo; i < lo + sm; i++) acc += Math.abs(x[i]!);
  let best = -1;
  let at = lo;
  for (let i = lo; i < hi; i++) {
    if (acc > best) {
      best = acc;
      at = i + sm / 2;
    }
    acc += Math.abs(x[i + sm]!) - Math.abs(x[i]!);
  }
  return at;
}

function hz(x: Float32Array, from: number, to: number): number {
  let first = -1;
  let last = -1;
  let count = 0;
  for (let i = from + 1; i < to; i++) {
    if (x[i - 1]! <= 0 && x[i]! > 0) {
      const t = i - 1 + -x[i - 1]! / (x[i]! - x[i - 1]!);
      if (first < 0) first = t;
      last = t;
      count++;
    }
  }
  return (count - 1) / ((last - first) / sr);
}

describe("TimeStretch signalsmith engine", () => {
  test("is the default engine and leaves a Rubber Band wasm alone", async () => {
    expect((await signalsmith()).engine).toBe("signalsmith");
    const rubber = await TimeStretch.load({ wasmUrl: URL.createObjectURL(new Blob([new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])])) });
    expect(rubber.engine).toBe("rubberband");
    rubber.dispose();
  });

  test("rejects an engine and wasmUrl that do not go together", async () => {
    await expect(TimeStretch.load({ engine: "rubberband" })).rejects.toThrow(/needs a wasmUrl/);
    await expect(TimeStretch.load({ engine: "signalsmith", wasmUrl: "/x.wasm" })).rejects.toThrow(/belongs to the "rubberband" engine/);
  });

  test("anchors land within 5 ms across 0.55x-1.9x segments", async () => {
    const bounds = [4, 9, 13, 18];
    const { anchors, ratio, outputFrames } = plan(24, bounds, [0.55, 1.9, 0.8, 1.5, 1]);
    const result = await (await signalsmith()).process(buffer([clicks(24, bounds)]), { ratio, anchors });
    expect(result.length).toBe(outputFrames);
    const x = result.getChannelData(0);
    const errors = anchors.map((a) => ((peakNear(x, a.outputFrame) - a.outputFrame) / sr) * 1000);
    console.log("anchor errors (ms)", errors.map((e) => e.toFixed(2)).join(" "));
    for (const e of errors) expect(Math.abs(e)).toBeLessThanOrEqual(5);
  }, 60000);

  test("pitch stays within 5 cents in every segment", async () => {
    const duration = 16;
    const sine = Float32Array.from({ length: duration * sr }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr));
    const { anchors, ratio } = plan(duration, [3, 7, 12], [0.6, 1.5, 0.8, 1.8]);
    const result = await (await signalsmith()).process(buffer([sine]), { ratio, anchors });
    const x = result.getChannelData(0);
    const edges = [0, ...anchors.map((a) => a.outputFrame), result.length];
    const cents = edges.slice(0, -1).map((start, i) => {
      const margin = Math.round((edges[i + 1]! - start) * 0.15);
      return 1200 * Math.log2(hz(x, start + margin, edges[i + 1]! - margin) / 440);
    });
    console.log("segment cents", cents.map((c) => c.toFixed(2)).join(" "));
    for (const c of cents) expect(Math.abs(c)).toBeLessThanOrEqual(5);
  }, 60000);

  test("a uniform ratio gives the exact length, channel count and pitch", async () => {
    const left = Float32Array.from({ length: 4 * sr }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / sr));
    const right = Float32Array.from({ length: 4 * sr }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 660 * i) / sr));
    for (const ratio of [0.75, 1.25]) {
      const input = buffer([left, right]);
      const before = input.getChannelData(0).slice();
      const result = await (await signalsmith()).process(input, { ratio });
      expect(result.length).toBe(Math.round(4 * sr * ratio));
      expect(result.numberOfChannels).toBe(2);
      expect(result.sampleRate).toBe(sr);
      expect(input.getChannelData(0)).toEqual(before);
      const mid = Math.round(result.length / 2);
      const span = Math.round(0.5 * sr);
      const cents = (c: number, target: number) => 1200 * Math.log2(hz(result.getChannelData(c), mid, mid + span) / target);
      expect(Math.abs(cents(0, 440))).toBeLessThanOrEqual(5);
      expect(Math.abs(cents(1, 660))).toBeLessThanOrEqual(5);
    }
  }, 60000);

  test("loop: true returns one cycle of exact length with its content in place", async () => {
    // Four clicks per 0.5 s loop, 62.5 ms from each end of their slot: wrapped, the spacing is 0.125 s everywhere.
    const times = [0.0625, 0.1875, 0.3125, 0.4375];
    const ratio = 1.25;
    const result = await (await signalsmith()).process(buffer([clicks(0.5, times)]), { ratio, loop: true });
    expect(result.length).toBe(Math.round(0.5 * sr * ratio));
    const x = result.getChannelData(0);
    for (const t of times) expect(Math.abs(peakNear(x, Math.round(t * ratio * sr)) - t * ratio * sr) / sr).toBeLessThanOrEqual(0.005);
  }, 60000);

  test("a bad ratio or anchors reject before rendering", async () => {
    const stretch = await signalsmith();
    const input = buffer([clicks(2, [1])]);
    await expect(stretch.process(input, { ratio: 0 })).rejects.toThrow(/ratio/);
    await expect(stretch.process(input, { ratio: 1, anchors: [{ sourceFrame: 0, outputFrame: 400 }] })).rejects.toThrow(/anchors/);
  });

  test("an abort between segments rejects with AbortError and the stretcher stays usable", async () => {
    const bounds = Array.from({ length: 30 }, (_, i) => (i + 1) * 2);
    const { anchors, ratio } = plan(
      62,
      bounds,
      Array.from({ length: 31 }, (_, i) => (i % 2 ? 1.5 : 0.7)),
    );
    const stretch = await signalsmith();
    const input = buffer([clicks(62, bounds)]);
    const controller = new AbortController();
    const pending = stretch.process(input, { ratio, anchors, signal: controller.signal });
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await new Promise((resolve) => setTimeout(resolve, 150));
    controller.abort();
    await rejected;
    const done = await stretch.process(buffer([clicks(2, [1])]), { ratio: 1 });
    expect(done.length).toBe(2 * sr);
  }, 60000);

  test("an already-aborted signal rejects without rendering, and dispose cancels a running job", async () => {
    const stretch = await signalsmith();
    const controller = new AbortController();
    controller.abort();
    await expect(stretch.process(buffer([clicks(2, [1])]), { ratio: 1, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    const pending = stretch.process(buffer([clicks(20, [1])]), { ratio: 1 });
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError", message: "TimeStretch is disposed." });
    await new Promise((resolve) => setTimeout(resolve, 100));
    stretch.dispose();
    await rejected;
    await expect(stretch.process(buffer([clicks(2, [1])]), { ratio: 1 })).rejects.toThrow("TimeStretch is disposed.");
  }, 60000);
});
