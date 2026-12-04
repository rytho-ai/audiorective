import { describe, expect, test } from "vitest";
import type { PCMData } from "@audiorective/core";
import { AnalysisRequestError, catalog, createAnalyzer, defaultAnalyzerId, type OrtModule, type OrtSession } from "../src/index";
import { ddcOnsetsAnalyzer } from "../src/onsets";
import { createDDCOnset, MODEL } from "../src/vendor/openmirlab/ddc-onset/index.js";
import frontendUrl from "./fixtures/ddc-frontend.json?url";

/** The pinned front-end table (tests/fixtures/ddc-frontend.json, the bytes the vendored entry's SHA-256 pins): it is what the entry downloads next to the model. */
const FRONTEND = new Uint8Array(await (await fetch(frontendUrl)).arrayBuffer());

/**
 * An `onnxruntime-web` stand-in: its "network" reads the log-mel features the real front end computed and answers the positive spectral flux of the
 * first window size, thinned to one peak per attack and squashed to [0, 1], so a click or a drum hit becomes a salience peak. `salience` replaces that with a fixed curve.
 */
function fakeOrt(salience?: (frames: number) => Float32Array) {
  const log = { created: 0, runs: [] as { dims: number[] }[], released: 0, active: 0, overlapped: false, events: [] as string[] };
  class FakeTensor {
    constructor(
      readonly type: string,
      readonly data: Float32Array,
      readonly dims: number[],
    ) {}
    dispose() {}
  }
  const flux = (features: Float32Array, frames: number) => {
    const out = new Float32Array(frames);
    for (let t = 1; t < frames; t++) {
      let sum = 0;
      for (let m = 0; m < 80; m++) sum += features[(t * 80 + m) * 3] - features[((t - 1) * 80 + m) * 3];
      out[t] = Math.min(1, Math.max(0, sum / 80 / 6));
    }
    // keep only the strongest frame within 30 ms, so one click is one peak (the picker would report an attack that spans two frames twice)
    return out.map((v, t) => (out.slice(Math.max(0, t - 3), t).every((u) => u < v) && out.slice(t + 1, t + 4).every((u) => u <= v) ? v : 0));
  };
  const ort = {
    Tensor: FakeTensor,
    InferenceSession: {
      async create() {
        log.created++;
        log.events.push("create");
        return {
          inputNames: ["features"],
          outputNames: ["salience"],
          async run(feeds) {
            const input = feeds.features as unknown as { dims: number[]; data: Float32Array };
            if (++log.active > 1) log.overlapped = true;
            await new Promise((resolve) => setTimeout(resolve, 1));
            log.runs.push({ dims: input.dims });
            log.active--;
            const frames = input.dims[0];
            return { salience: new FakeTensor("float32", salience ? salience(frames) : flux(input.data, frames), [frames]) };
          },
          async release() {
            log.released++;
            log.events.push("release");
          },
        } as unknown as OrtSession;
      },
    },
  } as unknown as OrtModule;
  return { ort, log };
}

const MODEL_BYTES = new Uint8Array(1000).fill(7);
const sha256 = async (bytes: Uint8Array) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
const MODEL_SHA = await sha256(MODEL_BYTES);
const served = { modelUrl: "https://models.example/ddc.onnx", modelSha256: MODEL_SHA };

/** A `fetch` that serves the model bytes at the custom URL and the pinned front-end table, and counts what it was asked for. */
function server(overrides: { model?: () => Response; frontend?: () => Response } = {}) {
  const requests: string[] = [];
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requests.push(url);
    if (url.endsWith("frontend.json")) return overrides.frontend?.() ?? new Response(FRONTEND);
    return overrides.model?.() ?? new Response(MODEL_BYTES);
  }) as typeof fetch;
  return { fetcher, requests };
}

const RATE = 44100;
/** Clicks (a 4 ms decaying noise burst) at `times` over `seconds` of silence, at `rate`. */
function clicks(times: readonly number[], seconds: number, rate = RATE, channels = 1): PCMData {
  const samples = new Float32Array(Math.round(seconds * rate));
  let state = 11;
  for (const time of times) {
    const start = Math.round(time * rate);
    for (let i = 0; i < Math.round(0.004 * rate) && start + i < samples.length; i++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      samples[start + i] = (state / 2147483648 - 1) * Math.exp(-i / (0.001 * rate));
    }
  }
  return { sampleRate: rate, channels: Array.from({ length: channels }, () => samples) };
}
const grid = (count: number, step: number, from = 0.5) => Array.from({ length: count }, (_, i) => from + i * step);
const silence = (seconds: number, rate = RATE): PCMData => ({ sampleRate: rate, channels: [new Float32Array(Math.round(seconds * rate))] });

describe("parity with the vendored entry on the same 44 100 Hz PCM", () => {
  const direct = async (ort: OrtModule, audio: PCMData) => {
    const { fetcher } = server();
    const detector = createDDCOnset({ ort, fetch: fetcher, model: { url: served.modelUrl, sha256: MODEL_SHA }, frontend: MODEL.frontend });
    const result = await detector.analyze(audio.channels[0]);
    await detector.dispose();
    return result;
  };

  test.each([
    ["a click train", clicks(grid(12, 0.5), 8)],
    ["a 60 s click pattern", clicks(grid(160, 0.37), 60)],
  ])("%s: identical onsets, salience within float tolerance", async (_name, audio) => {
    const { ort } = fakeOrt();
    const { fetcher } = server();
    const analyzer = ddcOnsetsAnalyzer({ ...served, ort, fetch: fetcher });
    const native = await analyzer.native(audio);
    const reference = await direct(fakeOrt().ort, audio);
    expect(native.onsetFrames).toEqual(reference.onsetFrames);
    expect(native.onsets).toEqual(reference.onsets);
    expect(native.salience.frames).toBe(reference.salience.length);
    expect(native.salience.classes).toBe(1);
    let worst = 0;
    for (let i = 0; i < reference.salience.length; i++) worst = Math.max(worst, Math.abs(native.salience.data[i] - reference.salience[i]));
    expect(worst).toBeLessThanOrEqual(1e-6);
    expect(native).toMatchObject({ fps: 100, threshold: 0.2 });
    expect(native.onsets.length).toBeGreaterThan(5);
  });

  test("the fake network puts the onsets on the clicks", async () => {
    const times = grid(10, 0.6);
    const analyzer = ddcOnsetsAnalyzer({ ...served, ort: fakeOrt().ort, fetch: server().fetcher });
    const { times: found } = await analyzer(clicks(times, 8));
    expect(found).toHaveLength(times.length);
    found.forEach((time, i) => expect(Math.abs(time - times[i])).toBeLessThanOrEqual(0.03));
  });
});

describe("audio preparation and the socket view", () => {
  test("feeds mono at 44 100 Hz: stereo at 48 000 Hz reads like the mono signal resampled", async () => {
    const { ort, log } = fakeOrt();
    const analyzer = ddcOnsetsAnalyzer({ ...served, ort, fetch: server().fetcher });
    const times = grid(6, 0.7);
    const mono = await analyzer(clicks(times, 5, 48000, 1));
    const stereo = await analyzer(clicks(times, 5, 48000, 2));
    expect(stereo).toEqual(mono);
    await analyzer(clicks(times, 5, 22050, 1));
    const samples = Math.round(5 * RATE);
    for (const run of log.runs) expect(Math.abs(run.dims[0] - Math.ceil((samples + 512) / 441))).toBeLessThanOrEqual(1);
    expect(log.runs.map((run) => run.dims.slice(1))).toEqual([
      [80, 3],
      [80, 3],
      [80, 3],
    ]);
    // a channel that is silent halves the level but not the clicks' positions
    const half: PCMData = { sampleRate: 48000, channels: [clicks(times, 5, 48000).channels[0], new Float32Array(5 * 48000)] };
    expect((await analyzer(half)).times).toHaveLength(times.length);
  });

  test("the socket view drops onsets past the end of the audio; native() keeps them", async () => {
    // 1.0 s is 44 100 samples: frames 0..101 (ceil((44100 + 512) / 441)); frames 0..100 lie within [0, 1.0], frame 101 is the padded tail at 1.01 s.
    const curve = (frames: number) => {
      const out = new Float32Array(frames);
      out[30] = 0.9;
      out[100] = 0.6;
      out[101] = 0.9; // a tie-free neighbour of 100: 101 is the local maximum
      return out;
    };
    const analyzer = ddcOnsetsAnalyzer({ ...served, ort: fakeOrt(curve).ort, fetch: server().fetcher });
    const { result, native } = await analyzer.analyzeWithNative(silence(1.0));
    expect(native.salience.frames).toBe(102);
    expect(native.onsetFrames).toEqual([30, 101]);
    expect(native.onsets).toEqual([0.3, 1.01]);
    expect(result).toEqual({ times: [0.3] });
    const tail = ddcOnsetsAnalyzer({
      ...served,
      ort: fakeOrt((n) => Float32Array.from({ length: n }, (_, i) => (i === 100 ? 0.9 : 0))).ort,
      fetch: server().fetcher,
    });
    expect((await tail(silence(1.0))).times).toEqual([1]); // exactly at the end is kept
  });

  test("audio with no samples gives no onsets and the model is not asked", async () => {
    const { ort, log } = fakeOrt();
    const analyzer = ddcOnsetsAnalyzer({ ...served, ort, fetch: server().fetcher });
    const empty: PCMData = { sampleRate: RATE, channels: [new Float32Array(0)] };
    expect(await analyzer(empty)).toEqual({ times: [] });
    expect((await analyzer.native(empty)).salience).toEqual({ data: new Float32Array(0), frames: 0, classes: 1 });
    expect(log.runs).toHaveLength(0);
  });

  test("threshold: a higher one picks fewer onsets, a per-analyzer value is the default of every call, out of range throws at creation", async () => {
    const curve = (frames: number) => {
      const out = new Float32Array(frames);
      out[20] = 0.9;
      out[50] = 0.5;
      out[80] = 0.3;
      return out;
    };
    const make = (threshold?: number) => ddcOnsetsAnalyzer({ ...served, ort: fakeOrt(curve).ort, fetch: server().fetcher, threshold });
    expect((await make()(silence(2))).times).toEqual([0.2, 0.5, 0.8]);
    expect((await make(0.4)(silence(2))).times).toEqual([0.2, 0.5]);
    expect((await make(0.95)(silence(2))).times).toEqual([]);
    expect((await make(0.4).native(silence(2))).threshold).toBe(0.4);
    expect(() => make(1.5)).toThrow(RangeError);
    expect(() => make(-0.1)).toThrow(RangeError);
  });
});

describe("model lifecycle", () => {
  test("is lazy, loads once and reuses the session, and loads again after dispose", async () => {
    const { ort, log } = fakeOrt();
    const { fetcher, requests } = server();
    const analyzer = ddcOnsetsAnalyzer({ ...served, ort, fetch: fetcher });
    expect(requests).toEqual([]); // creating downloads nothing
    await Promise.all([analyzer(silence(2)), analyzer(silence(2))]);
    expect(requests.filter((url) => url === served.modelUrl)).toHaveLength(1);
    expect(requests.filter((url) => url.endsWith("frontend.json"))).toHaveLength(1);
    expect(log.created).toBe(1);
    await analyzer.dispose();
    expect(log.released).toBe(1);
    await analyzer(silence(2));
    expect(requests.filter((url) => url === served.modelUrl)).toHaveLength(2);
    expect(log.created).toBe(2);
    await analyzer.dispose();
  });

  test("calls and dispose run strictly one after the other", async () => {
    const { ort, log } = fakeOrt();
    const analyzer = ddcOnsetsAnalyzer({ ...served, ort, fetch: server().fetcher });
    await Promise.all([analyzer(silence(2)), analyzer(silence(2)), analyzer.dispose(), analyzer(silence(2))]);
    expect(log.overlapped).toBe(false);
    expect(log.events).toEqual(["create", "release", "create"]);
    expect(log.runs).toHaveLength(3);
  });

  test("a failed download rejects with AnalysisRequestError and the next call tries again", async () => {
    const { ort, log } = fakeOrt();
    let attempt = 0;
    const { fetcher } = server({ model: () => (attempt++ === 0 ? new Response("no", { status: 404 }) : new Response(MODEL_BYTES)) });
    const analyzer = ddcOnsetsAnalyzer({ ...served, ort, fetch: fetcher });
    const error = await analyzer(silence(2)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AnalysisRequestError);
    expect(error).toMatchObject({ kind: "onsets", status: 404, message: "DDC model server answered HTTP 404." });
    expect(log.created).toBe(0);
    await expect(analyzer(silence(2))).resolves.toEqual({ times: [] });
    const offline = ddcOnsetsAnalyzer({ ...served, ort, fetch: (async () => Promise.reject(new TypeError("offline"))) as typeof fetch });
    await expect(offline(silence(2))).rejects.toThrow("DDC model request failed: offline");
  });

  test("corrupted bytes are refused before a session is created, for the model and for the front-end table", async () => {
    const { ort, log } = fakeOrt();
    const wrongModel = ddcOnsetsAnalyzer({ ...served, modelSha256: "f".repeat(64), ort, fetch: server().fetcher });
    const error = await wrongModel(silence(2)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AnalysisRequestError);
    expect(error).toMatchObject({ kind: "onsets" });
    expect((error as Error).message).toMatch(/SHA256 mismatch/);
    const flipped = FRONTEND.slice();
    flipped[100] ^= 1;
    const wrongTable = ddcOnsetsAnalyzer({ ...served, ort, fetch: server({ frontend: () => new Response(flipped) }).fetcher });
    await expect(wrongTable(silence(2))).rejects.toThrow(/SHA256 mismatch/);
    expect(log.created).toBe(0);
  });

  test("an abort before the call or during the download rejects with the reason and creates no session", async () => {
    const { ort, log } = fakeOrt();
    const analyzer = ddcOnsetsAnalyzer({ ...served, ort, fetch: server().fetcher });
    const before = new AbortController();
    before.abort(new DOMException("stop", "AbortError"));
    await expect(analyzer(silence(2), { signal: before.signal })).rejects.toMatchObject({ name: "AbortError" });
    const during = new AbortController();
    const slow = ddcOnsetsAnalyzer({
      ...served,
      ort,
      fetch: ((_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }),
        )) as typeof fetch,
    });
    const pending = slow(silence(2), { signal: during.signal });
    during.abort(new Error("gave up"));
    await expect(pending).rejects.toThrow("gave up");
    expect(log.created).toBe(0);
    expect(log.runs).toHaveLength(0);
  });

  test("onProgress reports the model download once, then the front end and the inference", async () => {
    const analyzer = ddcOnsetsAnalyzer({ ...served, ort: fakeOrt().ort, fetch: server().fetcher });
    const first: string[] = [];
    await analyzer(silence(2), { onProgress: (_fraction, stage) => first.push(String(stage)) });
    expect(new Set(first)).toEqual(new Set(["model", "frontend", "inference"]));
    const own: { stage?: string; fraction: number }[] = [];
    await analyzer(silence(2), { onProgress: (fraction, stage) => own.push({ stage, fraction }) });
    expect(own.map((p) => p.stage)).not.toContain("model");
    expect(own.at(-1)).toEqual({ stage: "inference", fraction: 1 });
  });

  test("a custom modelUrl needs modelSha256; the default is the pinned Hugging Face model and front-end table", async () => {
    const { ort } = fakeOrt();
    expect(() => ddcOnsetsAnalyzer({ modelUrl: "https://models.example/ddc.onnx", ort })).toThrow(/modelSha256/);
    const { fetcher, requests } = server();
    await ddcOnsetsAnalyzer({ ort, fetch: fetcher })(silence(2)).catch(() => undefined); // the fake's model bytes do not match the pinned checksum: refused after the requests, which is what this checks
    expect(requests.sort()).toEqual([
      `https://huggingface.co/openmirlab/ddc-onset-onnx/resolve/${MODEL.revision}/ddc.onnx`,
      `https://huggingface.co/openmirlab/ddc-onset-onnx/resolve/${MODEL.revision}/frontend.json`,
    ]);
  });
});

describe("catalog and createAnalyzer", () => {
  test("onsets/ddc is the default of /onsets and createAnalyzer builds it", async () => {
    expect(defaultAnalyzerId("onsets")).toBe("onsets/ddc");
    const [info] = catalog("onsets");
    expect(info).toMatchObject({
      id: "onsets/ddc",
      kind: "onsets",
      license: "MIT",
      commercialUse: true,
      sampleRate: 44100,
      downloadBytes: 1_296_035 + 290_398,
    });
    const { ort } = fakeOrt();
    const built = await createAnalyzer("onsets/ddc", { ...served, ort, fetch: server().fetcher });
    expect(built.info).toEqual(info);
    expect((await built(clicks(grid(5, 0.6), 4))).times).toHaveLength(5);
    await expect(createAnalyzer(defaultAnalyzerId("onsets"), { ort, threshold: 2 })).rejects.toBeInstanceOf(RangeError);
  });
});
